"""工作区整体导入的服务层实现.

- ``_coerce_row_value_types``：按反射列类型归一备份 JSON 中的字符串值
- ``import_backup_into_workspace``：把备份载荷落库为新工作区（表 / 字段 / 行 / 视图）

从 routers/workspaces.py 抽出（后者 270 行、与 HTTP 层无关，供两个导入端点复用）。
"""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from cndb.plugins.accounts.models import User
from cndb.plugins.workspaces.schemas import WorkspaceImportResponse

logger = logging.getLogger(__name__)


def _restored_template_ref(raw: Any) -> str | None:
    """备份里的排版模板绑定：只保留 ``builtin:<key>``.

    id 型 ref 指向备份来源工作区的模板行，导入到新工作区后必然悬空 → 清空；
    builtin 是代码常量，可原样保留。旧备份缺该键 / 值非法 → None（ADR 0177 C8）。
    """
    text = str(raw or "").strip()
    if text.startswith("builtin:") and len(text) > len("builtin:"):
        return text
    return None


# ── 工作区整体导入导出 ──────────────────────────────


def _parse_iso_datetime(value: Any) -> Any:
    """把归档里的 ISO 时间串还原为 datetime（失败保留原值，交由列类型兜底）."""
    if not isinstance(value, str):
        return value
    try:
        return datetime.fromisoformat(value)
    except ValueError:  # pragma: no cover - 归档被外部篡改
        return value


def _coerce_row_value_types(sa_table: Any, row_values: list[dict[str, Any]]) -> None:
    """按反射列类型归一备份 JSON 中的字符串值（就地修改）.

    备份 JSON 导出时 date/datetime 被序列化为 ISO 字符串，而 SQLAlchemy 的
    Date/DateTime 列不接受字符串输入（SQLite 下抛 TypeError 导致整表行
    导入失败），插入前需反序列化还原。
    """
    import datetime

    from sqlalchemy import Date, DateTime

    date_cols = {name: col for name, col in sa_table.columns.items() if isinstance(col.type, (Date, DateTime))}
    if not date_cols:
        return
    for values in row_values:
        for name, col in date_cols.items():
            v = values.get(name)
            if v is None or not isinstance(v, str):
                continue
            try:
                if isinstance(col.type, DateTime):
                    if "T" not in v and " " not in v:
                        v = f"{v}T00:00:00"
                    values[name] = datetime.datetime.fromisoformat(v)
                else:
                    values[name] = datetime.date.fromisoformat(v[:10])
            except ValueError:
                pass  # 非法格式保留原值，交由数据库报出真实错误


def _load_table_rows(tbl_data: dict[str, Any], files_dir: Path | None) -> list[dict[str, Any]]:
    """取表行数据：v16 起按表 NDJSON 分块外置（``rows_file``），≤v15 仍为内联 ``rows``.

    分块缺失 / 损坏按 400 拒绝，不静默丢行（归档是外部输入）。
    """
    inline = tbl_data.get("rows")
    if inline is not None:
        return list(inline)
    rows_file = tbl_data.get("rows_file")
    if not rows_file:
        return []
    if files_dir is None:
        raise HTTPException(status_code=400, detail=f"归档缺少表数据分块: {rows_file}")
    from cndb.plugins.workspaces.services.workspace_backup import read_rows_chunk

    try:
        return read_rows_chunk(Path(files_dir) / str(rows_file))
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"归档缺少表数据分块: {rows_file}") from exc
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail=f"归档内表数据分块损坏: {rows_file}") from exc


def import_backup_into_workspace(
    workspace_id: int,
    json_data: dict[str, Any],
    current_user: User,
    db: Session,
    files_dir: Path | None = None,
) -> WorkspaceImportResponse:
    """把备份 JSON 中的表/行/视图导入到指定工作区（内部 helper，不做权限校验）.

    ``files_dir``：v9 归档解出的 ``payload/`` 目录（含 ``files/``）；纯 JSON 导入传 None。
    """
    import logging

    from cndb.plugins.tables.models import (
        DataField,
        DataTable,
        DataView,
        RowAction,
        RowPermission,
        RowSubject,
        TableGroup,
        TableMember,
        TablePermission,
        ViewVisibility,
        ensure_default_view,
        scope_key_for,
    )
    from cndb.plugins.tables.services.core.ddl import create_table as ddl_create

    # 版本校验：缺失视为旧版 v1 文件；未知版本拒绝，避免静默错读新格式
    version = json_data.get("version", "1")
    if version not in (
        "1",
        "2",
        "3",
        "4",
        "5",
        "6",
        "7",
        "8",
        "9",
        "10",
        "11",
        "12",
        "13",
        "14",
        "15",
        "16",
        "17",
    ):
        raise HTTPException(
            status_code=400,
            detail=(
                f"不支持的导出文件版本: {version}"
                "（当前支持: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17）。"
                "请升级程序后再导入。"
            ),
        )

    imported_tables = 0
    imported_rows = 0
    imported_views = 0
    imported_documents = 0
    imported_sync_jobs = 0
    imported_charts = 0
    imported_templates = 0
    imported_content_templates = 0
    imported_pipelines = 0
    imported_designs = 0
    errors: list[str] = []

    # v4 跨表引用重映射的收集器（v1-v3 备份无 id 信息，保持原样跳过重映射）：
    # - table_id_map / field_id_map：备份内旧表/字段 id → 新工作区的表/字段 id
    # - pending_field_refs：含跨表 id 的字段（link/lookup），待全部表创建后统一重写 config
    # - row_id_maps：表 id → {行索引 → 新物理行 id}，用于回填 link 关联行
    # - pending_link_rows：待回填的 link 关联行 (字段, 所属表, 行索引对)
    table_id_map: dict[int, int] = {}
    # 旧分组 id → 新分组 id（表按该映射回填 group_id；旧版备份无分组键时为空）
    group_id_map: dict[int, int] = {}
    field_id_map: dict[int, int] = {}
    pending_field_refs: list[tuple[DataField, dict[str, Any]]] = []
    row_id_maps: dict[int, dict[int, int]] = {}
    pending_link_rows: list[tuple[DataField, DataTable, list[list[int]]]] = []
    # v9（ADR 0075）：旧行 id → 新行 id（按表），供附件归属（file_owners.row_id）回填
    old_row_id_map: dict[tuple[int, int], int] = {}

    # 循环前先提交任何待处理事务，确保连接以干净状态进入逐表循环。
    # 原因：SQLite 的隐式事务（由 flush() 开启）会持有 RESERVED 锁，
    # 阻止任何连接（包括 engine 新创建的）执行需要 EXCLUSIVE 锁的 DDL。
    # 参考：tables.py 正常建表流程也是先 commit 再 ddl_create。
    if db.in_transaction():
        db.commit()

    try:
        # 先建分组（表需要引用新分组 id）；同名分组复用，不重复建
        for group_data in json_data.get("table_groups", []) or []:
            group_name = str(group_data.get("name", "")).strip()
            if not group_name:
                continue
            group = (
                db.query(TableGroup)
                .filter(TableGroup.workspace_id == workspace_id, TableGroup.name == group_name)
                .first()
            )
            if group is None:
                group = TableGroup(
                    workspace_id=workspace_id,
                    name=group_name[:80],
                    order=int(group_data.get("order") or 0),
                    is_ungrouped=bool(group_data.get("is_ungrouped")),
                )
                db.add(group)
                db.flush()
            old_group_id = group_data.get("id")
            if isinstance(old_group_id, int):
                group_id_map[old_group_id] = group.id

        for tbl_data in json_data.get("tables", []):
            table_name = tbl_data.get("name", "").strip()
            if not table_name:
                continue
            # 同名表跳过
            existing = (
                db.query(DataTable)
                .filter(
                    DataTable.workspace_id == workspace_id,
                    DataTable.name == table_name,
                    DataTable.trashed_at.is_(None),
                )
                .first()
            )
            if existing:
                continue

            old_group_id = tbl_data.get("group_id")
            table = DataTable(
                workspace_id=workspace_id,
                owner_id=current_user.id,
                name=table_name,
                description=tbl_data.get("description", ""),
                group_id=group_id_map.get(old_group_id) if isinstance(old_group_id, int) else None,
            )
            table.ensure_db_name()
            db.add(table)
            db.flush()
            # v4：备份内旧表 id → 新表 id（同名跳过的表不进映射，引用它的字段保持原 config）
            old_table_id = tbl_data.get("id")
            if isinstance(old_table_id, int):
                table_id_map[old_table_id] = table.id

            # 创建 DataField
            fields_data = tbl_data.get("fields", [])
            fields_order = []
            for fd in fields_data:
                field = DataField(
                    table_id=table.id,
                    name=fd.get("name", ""),
                    field_type=fd.get("field_type", "text"),
                    config=fd.get("config", {}) or {},
                    required=fd.get("required", False),
                    is_unique=fd.get("is_unique", False),
                    default_value=fd.get("default_value"),
                    hidden=fd.get("hidden", False),
                    order=fd.get("order", 0),
                    # 业务元数据（ADR 0188 C10）：旧包无这些键时全部为 None（「未填写」）。
                    # owner_id **不随备份迁移**：用户 id 是实例本地值，跨实例还原后会指向
                    # 不相干的账号（或外键悬空）——责任人是「这个工作区这个字段」的归属，
                    # 由导入方重新指派；文本类元数据（口径 / 单位 / 敏感级 / 标准来源 / 示例）
                    # 与实例无关，原样往返。
                    business_meaning=fd.get("business_meaning"),
                    unit=fd.get("unit"),
                    sensitivity=fd.get("sensitivity"),
                    standard_ref=fd.get("standard_ref"),
                    example_value=fd.get("example_value"),
                )
                field.ensure_db_name()
                db.add(field)
                fields_order.append(field)
                if fd.get("field_type") in ("link", "lookup"):
                    pending_field_refs.append((field, fd))

            db.flush()
            # v4：flush 拿到字段 id 后记录 旧字段 id → 新字段 id；跨表字段延后统一重写 config
            for fd, field in zip(fields_data, fields_order, strict=False):
                old_field_id = fd.get("id")
                if isinstance(old_field_id, int):
                    field_id_map[old_field_id] = field.id

            # ★ 关键：在执行 DDL 前先提交 flush 出的 DataTable / DataField 元数据。
            # SQLite flush() 隐式开启的事务会持有 RESERVED 锁，
            # 必须释放才能让 DDL 获取 EXCLUSIVE 锁（CREATE TABLE 需要）。
            # —— 逐表 commit 而非循环外统一 commit，使导入具备部分成功能力：
            # 单表失败不影响已成功表；整体失败时上层（create_workspace_from_backup）
            # 会回滚整个工作区级联清理。
            db.commit()

            # DDL 创建物理表（create_table 自动从 table.fields 拿字段）
            try:
                ddl_create(db.get_bind(), table)
            except Exception as exc:
                db.rollback()
                raise HTTPException(status_code=400, detail=f"创建表 {table_name} 失败: {exc}") from exc

            # 自动生成默认视图「全部」（若导入的 views 里已存在同名则跳过，
            # 避免与 uniq_table_view_name 约束冲突）
            views_data = tbl_data.get("views", [])
            if not any(vd.get("name") == "全部" for vd in views_data):
                ensure_default_view(db, table, owner_id=current_user.id, commit=False)

            # 插入数据行（用 raw INSERT 避免依赖 transfer.py 的复杂逻辑）
            rows_data = _load_table_rows(tbl_data, files_dir)
            if rows_data and not fields_order:
                msg = f"表 {table_name} 无字段定义，{len(rows_data)} 行数据无法导入，已跳过"
                errors.append(msg)
                logging.getLogger(__name__).warning("%s", msg)
            elif rows_data and fields_order:
                try:
                    from sqlalchemy import MetaData, insert, select
                    from sqlalchemy import Table as SATable

                    metadata = MetaData()
                    sa_table = SATable(table.db_table_name, metadata, autoload_with=db.bind)
                    row_values = []
                    row_orig_idx: list[int] = []
                    # v9：旧行 id（__row_id），与 row_values 顺序对齐，供附件归属回填
                    old_row_ids: list[int | None] = []
                    for idx, raw in enumerate(rows_data):
                        values = {}
                        for f in fields_order:
                            # link 等字段无主表物理列（值存关联表），跳过避免整表 INSERT 失败
                            if f.db_column_name not in sa_table.columns:
                                continue
                            # v3+ 行键为业务字段名；回退物理列名以兼容旧版 v1/v2 备份
                            if f.name in raw:
                                values[f.db_column_name] = raw[f.name]
                            elif f.db_column_name in raw:
                                values[f.db_column_name] = raw[f.db_column_name]
                        # ADR 0139 C10：还原回收站状态（旧包无 __trashed 时按活动行）。
                        # 每行都显式给出这两列，保证批量 INSERT 的键集合一致
                        # （混合键会退化成"以首行键为准"并静默丢掉软删状态）。
                        if values and "_trashed" in sa_table.columns:
                            values["_trashed"] = bool(raw.get("__trashed"))
                        if values and "_trashed_at" in sa_table.columns:
                            trashed_at = raw.get("__trashed_at")
                            values["_trashed_at"] = _parse_iso_datetime(trashed_at) if trashed_at else None
                        raw_rid = raw.get("__row_id")
                        if values:
                            row_values.append(values)
                            row_orig_idx.append(idx)
                            old_row_ids.append(raw_rid if isinstance(raw_rid, int) else None)
                    if row_values:
                        _coerce_row_value_types(sa_table, row_values)
                        db.execute(insert(sa_table), row_values)
                        imported_rows += len(row_values)
                        # v4：记录 行索引 → 新物理行 id（自增 id 单调递增，按 id 排序即插入序），
                        # 供 link 关联行回填定位
                        if isinstance(old_table_id, int):
                            new_ids = [r[0] for r in db.execute(select(sa_table.c.id).order_by(sa_table.c.id)).all()]
                            row_id_maps[table.id] = dict(zip(row_orig_idx, new_ids, strict=False))
                            # v9：旧行 id → 新行 id（仅 __row_id 齐全时可用），供附件归属回填
                            for old_rid, new_rid in zip(old_row_ids, new_ids, strict=False):
                                if old_rid is not None:
                                    old_row_id_map[(old_table_id, old_rid)] = new_rid
                    if len(row_values) < len(rows_data):
                        # 行键无法匹配（如旧版备份的随机物理列名）时不许静默丢数据
                        dropped = len(rows_data) - len(row_values)
                        msg = (
                            f"表 {table_name} 有 {dropped}/{len(rows_data)} 行数据"
                            "无法匹配到字段（旧版备份的物理列名不可映射），已跳过"
                        )
                        errors.append(msg)
                        logging.getLogger(__name__).warning("%s", msg)
                except Exception as exc:
                    msg = f"表 {table_name} 数据行导入失败，已跳过 {len(rows_data)} 行: {exc}"
                    errors.append(msg)
                    logging.getLogger(__name__).warning("%s", msg)

            # 创建视图（is_default 兼容 v1 旧键名 default）
            for vd in views_data:
                imported_owner_id = vd.get("owner_id")
                raw_scope = vd.get("scope_key")
                if str(vd.get("visibility") or "") in tuple(ViewVisibility):
                    # 新版备份：**原样还原**档位与命名空间，保证导出 / 导入往返无损
                    # （含 D3 孤儿视图这类"私有档 + 无 owner"的退化态，不做修正）
                    imported_visibility = ViewVisibility(str(vd["visibility"]))
                    imported_scope_key = (
                        int(raw_scope)
                        if raw_scope is not None
                        else scope_key_for(imported_visibility, imported_owner_id)
                    )
                else:
                    # 旧版备份无 visibility 键：按旧二元语义推断 —— 无 owner = 表内公开视图。
                    # 不可默认成 private：owner_id 为空会变成"孤儿私有视图"（对所有人不可见，ADR 0003 §7-2）
                    imported_visibility = ViewVisibility.TABLE if imported_owner_id is None else ViewVisibility.PRIVATE
                    imported_scope_key = scope_key_for(imported_visibility, imported_owner_id)
                view = DataView(
                    table_id=table.id,
                    owner_id=imported_owner_id,
                    name=vd.get("name", ""),
                    view_type=vd.get("view_type", "grid"),
                    filter_type=vd.get("filter_type", "AND"),
                    filters=vd.get("filters", []) or [],
                    sortings=vd.get("sortings", []) or [],
                    field_options=vd.get("field_options", {}) or {},
                    view_options=vd.get("view_options", {}) or {},
                    field_order=vd.get("field_order"),
                    is_default=bool(vd.get("is_default", vd.get("default", False)))
                    and imported_visibility == ViewVisibility.TABLE,
                    visibility=imported_visibility,
                    scope_key=imported_scope_key,
                )
                db.add(view)
                imported_views += 1

            # v4：收集 link 关联行（行索引对），待全部表建完后统一回填
            for ld in tbl_data.get("links", []):
                pairs = ld.get("pairs", [])
                link_field = next((f for f in fields_order if f.name == ld.get("field")), None)
                if link_field and link_field.field_type == "link" and pairs:
                    pending_link_rows.append((link_field, table, pairs))

            # 表级权限配置还原（hidden_fields/row_filters 按字段名表达，字段名已随表保真）
            perm_data = tbl_data.get("permission")
            if isinstance(perm_data, dict):
                db.add(
                    TablePermission(
                        table_id=table.id,
                        read_role=perm_data.get("read_role", "") or "",
                        edit_records_role=perm_data.get("edit_records_role", "") or "",
                        edit_views_role=perm_data.get("edit_views_role", "") or "",
                        edit_schema_role=perm_data.get("edit_schema_role", "") or "",
                        manage_data_role=perm_data.get("manage_data_role", "") or "",
                        hidden_fields=perm_data.get("hidden_fields", {}) or {},
                        row_filters=perm_data.get("row_filters", []) or [],
                        row_filter_type=perm_data.get("row_filter_type", "AND") or "AND",
                    )
                )

            # 行级权限规则还原（ADR 0004 §7-9）：旧版备份无该键 → 按「无规则」还原；
            # subject_id 为 user id 字符串或 read/write 常量，原样保留（孤儿规则自动失效，§7-10）
            for rd in tbl_data.get("row_permissions", []) or []:
                if not isinstance(rd, dict):
                    continue
                subject_type = str(rd.get("subject_type") or "")
                action = str(rd.get("action") or "")
                if subject_type not in tuple(RowSubject) or action not in tuple(RowAction):
                    continue
                db.add(
                    RowPermission(
                        table_id=table.id,
                        subject_type=subject_type,
                        subject_id=str(rd.get("subject_id") or ""),
                        action=action,
                        filters=rd.get("filters", []) or [],
                        filter_type=rd.get("filter_type", "AND") or "AND",
                        granted_by_id=current_user.id,
                    )
                )

            # v9（ADR 0075）：表级成员授权还原（user_id 不随备份导出，统一归当前用户）
            for md in tbl_data.get("members", []) or []:
                if not isinstance(md, dict):
                    continue
                exists = (
                    db.query(TableMember)
                    .filter(TableMember.table_id == table.id, TableMember.user_id == current_user.id)
                    .first()
                )
                if exists is None:
                    db.add(TableMember(table_id=table.id, user_id=current_user.id, role=str(md.get("role") or "read")))

            # 每个表的视图/行数据独立提交，避免再次持锁影响后续 DDL
            db.commit()
            imported_tables += 1

        # ── v4 第二阶段：跨表引用重映射 + link 关联行回填 ──
        for field, fd in pending_field_refs:
            cfg = dict(field.config or {})
            changed = False
            if fd.get("field_type") == "link":
                old = cfg.get("target_table_id")
                if isinstance(old, int) and old in table_id_map:
                    cfg["target_table_id"] = table_id_map[old]
                    changed = True
            else:  # lookup: source_table_id / source_field_id / via_link_field_id
                for key in ("source_table_id", "source_field_id", "via_link_field_id"):
                    old = cfg.get(key)
                    mapping = table_id_map if key == "source_table_id" else field_id_map
                    if isinstance(old, int) and old in mapping:
                        cfg[key] = mapping[old]
                        changed = True
                # 恢复后按重映射到的源字段回填缓存类型（旧备份无该键，或源类型已变）
                new_src_id = cfg.get("source_field_id")
                new_src = db.get(DataField, new_src_id) if isinstance(new_src_id, int) else None
                if new_src is not None and cfg.get("source_field_type") != new_src.field_type:
                    cfg["source_field_type"] = new_src.field_type
                    changed = True
            if changed:
                field.config = cfg
                db.add(field)
        if pending_field_refs:
            db.commit()

        for link_field, table, pairs in pending_link_rows:
            try:
                # config 已在上一阶段重映射，target_table_id 即新工作区表 id
                target_table_id = (link_field.config or {}).get("target_table_id")
                row_map = row_id_maps.get(table.id, {})
                target_map = row_id_maps.get(target_table_id) if isinstance(target_table_id, int) else None
                target_map = target_map or {}
                link_values = [
                    {"row_id": row_map[ri], "target_row_id": target_map[ti]}
                    for ri, ti in pairs
                    if ri in row_map and ti in target_map
                ]
                if not link_values:
                    continue
                from sqlalchemy import MetaData
                from sqlalchemy import Table as SATable
                from sqlalchemy import insert as sa_insert

                lt = SATable(link_field.link_table_name, MetaData(), autoload_with=db.bind)
                db.execute(sa_insert(lt), link_values)
                db.commit()
            except Exception as exc:
                db.rollback()
                msg = f"表 {table.name} 字段 {link_field.name} 的关联数据回填失败: {exc}"
                errors.append(msg)
                logging.getLogger(__name__).warning("%s", msg)

        # ── 文档标签 + 文档树还原（仅最新正文，不含历史版本） ──
        doc_imported, doc_errors, doc_id_map = _import_documents(workspace_id, json_data, current_user, db)
        imported_documents += doc_imported
        errors.extend(doc_errors)

        # ── v5：外部数据同步任务（旧备份无该键时按空处理） ──
        job_imported, job_errors = _import_sync_jobs(workspace_id, json_data, current_user, db)
        imported_sync_jobs += job_imported
        errors.extend(job_errors)

        # ── v8（ADR 0048）：文档图表实例（旧备份无该键时按空处理） ──
        chart_imported, chart_errors = _import_charts(workspace_id, json_data, current_user, db)
        imported_charts += chart_imported
        errors.extend(chart_errors)

        # ── v17（ADR 0152）：文档导出模板（旧备份无该键时按「无自定义模板」处理） ──
        template_imported, template_errors = _import_export_templates(workspace_id, json_data, current_user, db)
        imported_templates += template_imported
        errors.extend(template_errors)

        # ── 需求 0169：文档内容模板（旧备份无该键时按空导入） ──
        content_template_imported, content_template_errors = _import_content_templates(
            workspace_id, json_data, current_user, db
        )
        imported_content_templates += content_template_imported
        errors.extend(content_template_errors)

        # ── v10（ADR 0076）：流水线定义（运行 / 发现物属流水，不进备份） ──
        pipeline_imported, pipeline_errors = _import_pipelines(workspace_id, json_data, current_user, db)
        imported_pipelines += pipeline_imported
        errors.extend(pipeline_errors)

        # ── v11（ADR 0079）：结构设计（原文 + 版本原文；旧备份无该键按空处理） ──
        design_imported, design_errors = _import_designs(workspace_id, json_data, current_user, db)
        imported_designs += design_imported
        errors.extend(design_errors)

        # ── v9（ADR 0075）：版本历史/草稿/置顶/分享/议题/修改申请/会话密钥/游标/附件 ──
        v9_errors = _import_v9_extras(
            workspace_id,
            json_data,
            current_user,
            db,
            doc_id_map=doc_id_map,
            table_id_map=table_id_map,
            old_row_id_map=old_row_id_map,
            files_dir=files_dir,
        )
        errors.extend(v9_errors)

        # v7（ADR 0019）：大模型连接是个人配置，不随工作区备份导出；
        # 旧 v6 备份里可能残留的 ``llm_config`` 键按未知键忽略。
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"导入失败: {exc}") from exc

    return WorkspaceImportResponse(
        imported_tables=imported_tables,
        imported_rows=imported_rows,
        imported_views=imported_views,
        imported_documents=imported_documents,
        imported_sync_jobs=imported_sync_jobs,
        imported_charts=imported_charts,
        imported_templates=imported_templates,
        imported_content_templates=imported_content_templates,
        imported_pipelines=imported_pipelines,
        imported_designs=imported_designs,
        errors=errors,
    )


def _import_documents(
    workspace_id: int,
    json_data: dict[str, Any],
    current_user: User,
    db: Session,
) -> tuple[int, list[str], dict[int, int]]:
    """还原备份中的文档标签与文档树（仅最新正文），返回 (成功文档数, 错误明细, 旧文档 id → 新 id 映射).

    - 标签按 ``(workspace_id, name)`` 幂等创建，备份内旧标签 id 映射到新 id；
    - 文档经 ``create_document`` 落库：自动生成 slug、解析元数据、按分级存储策略
      存正文并同步 FTS；
    - 父子层级分两遍还原：先建全部节点（``parent_id=None``），再按
      ``旧 parent_id → 新文档 id`` 回填，避免"子先于父"的排序问题。
    """
    from cndb.plugins.documents.models import Document, Tag
    from cndb.plugins.documents.services.content import create_document

    errors: list[str] = []

    # 1) 标签：按名称幂等，记录 旧标签 id → 新标签 id
    tag_id_map: dict[int, int] = {}
    tag_pairs: list[tuple[int, Tag]] = []
    for td in json_data.get("document_tags", []) or []:
        name = (td.get("name") or "").strip()
        if not name:
            continue
        tag = db.query(Tag).filter(Tag.workspace_id == workspace_id, Tag.name == name).first()
        if tag is None:
            tag = Tag(
                workspace_id=workspace_id,
                name=name,
                color=td.get("color") or "#1890FF",
                description=td.get("description", "") or "",
            )
            db.add(tag)
        old_tag_id = td.get("id")
        if isinstance(old_tag_id, int):
            tag_pairs.append((old_tag_id, tag))
    db.flush()
    for old_tag_id, tag in tag_pairs:
        tag_id_map[old_tag_id] = tag.id

    # 2) 文档：第一遍建节点（暂不挂父节点）
    docs_data = json_data.get("documents", []) or []
    doc_id_map: dict[int, int] = {}
    imported = 0
    for dd in docs_data:
        title = (dd.get("title") or "").strip()
        try:
            mapped_tags = [tag_id_map[t] for t in (dd.get("tag_ids") or []) if t in tag_id_map]
            asset_key = dd.get("asset_file_key")
            doc = create_document(
                db,
                workspace_id,
                current_user,
                title=title,
                content="" if (dd.get("is_folder") or asset_key) else (dd.get("content") or ""),
                is_folder=bool(dd.get("is_folder", False)),
                parent_id=None,
                status=dd.get("status") or "draft",
                tag_ids=mapped_tags or None,
                sort_order=int(dd.get("sort_order") or 0),
                # v9（ADR 0075）：原件族文档随备份还原（file_key 指向归档内 uploads 条目）
                content_type=dd.get("content_type") or "markdown",
                asset_file_key=asset_key,
                asset_mime=dd.get("asset_mime") or "",
                content_size=int(dd.get("content_size") or 0) if asset_key else None,
                # ADR 0177 C8：id 型绑定跨工作区必悬空，只还原 builtin
                export_template_ref=_restored_template_ref(dd.get("export_template_ref")),
            )
            # v9：软删除元数据还原（回收站文档随备份携带）
            if dd.get("is_deleted"):
                import datetime as _dt

                doc.is_deleted = True
                raw_deleted_at = dd.get("deleted_at")
                if raw_deleted_at:
                    try:
                        doc.deleted_at = _dt.datetime.fromisoformat(raw_deleted_at)
                    except ValueError:
                        doc.deleted_at = _dt.datetime.now(_dt.UTC)
                doc.deleted_by_id = current_user.id
                db.add(doc)
                db.commit()
            old_doc_id = dd.get("id")
            if isinstance(old_doc_id, int):
                doc_id_map[old_doc_id] = doc.id
            imported += 1
        except Exception as exc:
            db.rollback()
            msg = f"文档 {title or '(无标题)'} 导入失败: {exc}"
            errors.append(msg)
            logging.getLogger(__name__).warning("%s", msg)

    # 3) 文档：第二遍还原父子层级（父子均成功导入时才建立链接）
    changed = False
    for dd in docs_data:
        old_doc_id = dd.get("id")
        old_parent_id = dd.get("parent_id")
        if not isinstance(old_doc_id, int) or old_doc_id not in doc_id_map or old_parent_id is None:
            continue
        new_doc_id = doc_id_map[old_doc_id]
        new_parent_id = doc_id_map.get(old_parent_id)
        if new_parent_id is None or new_parent_id == new_doc_id:
            continue
        doc = db.get(Document, new_doc_id)
        if doc is not None and doc.parent_id != new_parent_id:
            doc.parent_id = new_parent_id
            db.add(doc)
            changed = True
    if changed:
        db.commit()

    return imported, errors, doc_id_map


def _import_sync_jobs(
    workspace_id: int,
    json_data: dict[str, Any],
    current_user: User,
    db: Session,
) -> tuple[int, list[str]]:
    """还原外部数据同步任务（v5 起），返回 (成功数, 错误明细).

    - 同名任务已存在则跳过（与表/文档的幂等口径一致）；
    - 备份里的 ``table_name`` 按同名表映射为新表 id，找不到则任务不绑定表；
    - 游标 / 调度配置在导入时校验，非法配置跳过并记错误（不阻断整体导入）。
    """
    from cndb.plugins.datasource.models import DatasourceSession, DatasourceSyncJob
    from cndb.plugins.datasource.services.cursor import CursorConfig
    from cndb.plugins.datasource.services.schedule import ScheduleConfig
    from cndb.plugins.tables.models import DataTable

    items = json_data.get("sync_jobs") or []
    if not items:
        return 0, []

    errors: list[str] = []
    table_ids = {
        row[0]: row[1]
        for row in db.query(DataTable.name, DataTable.id)
        .filter(DataTable.workspace_id == workspace_id, DataTable.trashed_at.is_(None))
        .all()
    }
    session_ids = {
        row[0]: row[1]
        for row in db.query(DatasourceSession.name, DatasourceSession.id)
        .filter(DatasourceSession.workspace_id == workspace_id)
        .all()
    }
    imported = 0
    for item in items:
        name = (item.get("name") or "").strip()
        if not name:
            continue
        exists = (
            db.query(DatasourceSyncJob)
            .filter(DatasourceSyncJob.workspace_id == workspace_id, DatasourceSyncJob.name == name)
            .first()
        )
        if exists is not None:
            continue
        try:
            CursorConfig.from_dict(item.get("cursor"))
            ScheduleConfig.from_dict(item.get("schedule"))
        except Exception as exc:
            errors.append(f"同步任务 {name} 跳过（配置非法）: {exc}")
            continue
        table_name = item.get("table_name")
        job = DatasourceSyncJob(
            workspace_id=workspace_id,
            created_by=current_user.id,
            name=name,
            direction=item.get("direction") or "pull",
            provider=item.get("provider") or "http_json",
            table_id=table_ids.get(table_name) if table_name else None,
            request_spec=item.get("request_spec") or {},
            push_spec=item.get("push_spec") or {},
            parser=item.get("parser") or "json",
            entrant_param=item.get("entrant_param"),
            entrant_keys=item.get("entrant_keys") or [],
            match_keys=item.get("match_keys") or [],
            field_mapping=item.get("field_mapping") or {},
            cursor=item.get("cursor") or {},
            schedule=item.get("schedule") or {},
            enabled=bool(item.get("enabled", True)),
            # 会话按同名绑定（密钥不导出）；找不到同名会话时解绑，任务仍可运行（可能缺鉴权）
            session_id=session_ids.get(item.get("session_name") or ""),
            rate_limit_ms=int(item.get("rate_limit_ms") or 0),
        )
        db.add(job)
        imported += 1
    if imported:
        db.commit()
    return imported, errors


def _import_v9_extras(
    workspace_id: int,
    json_data: dict[str, Any],
    current_user: User,
    db: Session,
    *,
    doc_id_map: dict[int, int],
    table_id_map: dict[int, int],
    old_row_id_map: dict[tuple[int, int], int],
    files_dir: Path | None,
) -> list[str]:
    """还原 v9（ADR 0075）新增的备份数据，返回错误明细（不阻断整体导入）.

    覆盖：文档版本历史、草稿、置顶、分享、议题+评论、修改申请、数据源会话
    （含密钥）、附件文件与归属记录。旧版备份无对应键时按空处理。
    """
    import datetime as _dt

    from cndb.plugins.datasource.models import DatasourceSession
    from cndb.plugins.documents.models import (
        DocumentChangeRequest,
        DocumentDraft,
        DocumentIssue,
        DocumentIssueComment,
        DocumentPin,
        DocumentShare,
        DocumentVersion,
    )
    from cndb.plugins.documents.services.content import external_version_path, latest_version, store_content_bytes
    from cndb.plugins.files.models import FileOwner
    from cndb.plugins.files.services import resolve_workspace_file, sha256_of_file

    errors: list[str] = []

    def _new_doc_id(old: Any) -> int | None:
        return doc_id_map.get(old) if isinstance(old, int) else None

    def _restore_version_content(doc_id: int, vn: int, entry: dict[str, Any]) -> tuple[str, str]:
        """按分级存储策略还原版本内容，返回 (DB content 字段值, 明文正文)."""
        import gzip

        content = entry.get("content") or ""
        content_file = entry.get("content_file")
        if content_file and files_dir is not None:
            src = files_dir / content_file
            if src.is_file():
                raw = src.read_bytes()
                dest = external_version_path(doc_id, vn)
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(raw)
                try:
                    plain = gzip.decompress(raw).decode("utf-8")
                except (OSError, EOFError, ValueError):
                    plain = ""
                return "", plain
            errors.append(f"文档 {doc_id} v{vn} 外存内容文件缺失: {content_file}")
        size = int(entry.get("content_size") or len(content.encode("utf-8")))
        from cndb.plugins.documents.models import Document

        doc = db.get(Document, doc_id)
        if doc is None:
            return content, content
        stored_value = store_content_bytes(doc, vn, content, size)
        return stored_value, content

    # ── 1) 文档版本历史 ──
    for entry in json_data.get("document_versions", []) or []:
        if not isinstance(entry, dict):
            continue
        doc_id = _new_doc_id(entry.get("document_id"))
        if doc_id is None:
            continue
        vn = int(entry.get("version_number") or 1)
        try:
            existing = (
                db.query(DocumentVersion)
                .filter(DocumentVersion.document_id == doc_id, DocumentVersion.version_number == vn)
                .first()
            )
            stored, plain = _restore_version_content(doc_id, vn, entry)
            if existing is not None:
                existing.content = stored
                existing.content_size = int(entry.get("content_size") or 0)
                existing.content_hash = entry.get("content_hash")
                existing.change_summary = entry.get("change_summary") or ""
                existing.change_type = entry.get("change_type") or "manual"
                db.add(existing)
            else:
                db.add(
                    DocumentVersion(
                        document_id=doc_id,
                        version_number=vn,
                        content=stored,
                        content_size=int(entry.get("content_size") or 0),
                        content_hash=entry.get("content_hash"),
                        change_summary=entry.get("change_summary") or "",
                        change_type=entry.get("change_type") or "manual",
                        created_by_id=current_user.id,
                    )
                )
            # 最新版本刷新 FTS 与 doc.content_path（外存冗余标记）
            latest = latest_version(db, doc_id)
            if latest is not None and latest.version_number == vn:
                from cndb.plugins.documents.models import Document

                doc = db.get(Document, doc_id)
                if doc is not None:
                    from cndb.plugins.documents.services.content import sync_fts

                    sync_fts(db, doc, plain)
                    if stored == "" and int(entry.get("content_size") or 0) > 0:
                        doc.content_path = str(external_version_path(doc_id, vn))
                        db.add(doc)
            db.commit()
        except Exception as exc:
            db.rollback()
            errors.append(f"文档 {doc_id} 版本 v{vn} 还原失败: {exc}")

    # ── 2) 草稿（唯一约束 doc+user：与现有草稿冲突时跳过） ──
    for entry in json_data.get("drafts", []) or []:
        if not isinstance(entry, dict):
            continue
        doc_id = _new_doc_id(entry.get("document_id"))
        if doc_id is None:
            continue
        exists = (
            db.query(DocumentDraft)
            .filter(DocumentDraft.document_id == doc_id, DocumentDraft.user_id == current_user.id)
            .first()
        )
        if exists is not None:
            continue
        db.add(
            DocumentDraft(
                document_id=doc_id,
                user_id=current_user.id,
                content=entry.get("content") or "",
                content_size=int(entry.get("content_size") or 0),
                content_hash=entry.get("content_hash") or "",
                base_version_number=int(entry.get("base_version_number") or 0),
            )
        )
    db.commit()

    # ── 3) 置顶（个人语义：归当前用户） ──
    for dd in json_data.get("documents", []) or []:
        if not isinstance(dd, dict) or not dd.get("pinned"):
            continue
        doc_id = _new_doc_id(dd.get("id"))
        if doc_id is None:
            continue
        exists = (
            db.query(DocumentPin)
            .filter(DocumentPin.document_id == doc_id, DocumentPin.user_id == current_user.id)
            .first()
        )
        if exists is None:
            db.add(DocumentPin(document_id=doc_id, user_id=current_user.id))
    db.commit()

    # ── 4) 分享链接（token 冲突时重新生成） ──
    import secrets as _secrets

    for dd in json_data.get("documents", []) or []:
        if not isinstance(dd, dict):
            continue
        doc_id = _new_doc_id(dd.get("id"))
        if doc_id is None:
            continue
        for sd in dd.get("shares", []) or []:
            if not isinstance(sd, dict):
                continue
            token = str(sd.get("token") or "")
            if db.query(DocumentShare).filter(DocumentShare.token == token).first() is not None:
                token = _secrets.token_urlsafe(24)
            try:
                expires_raw = sd.get("expires_at")
                db.add(
                    DocumentShare(
                        document_id=doc_id,
                        token=token,
                        permission=str(sd.get("permission") or "viewer"),
                        password_hash=sd.get("password_hash"),
                        expires_at=_dt.datetime.fromisoformat(expires_raw) if expires_raw else None,
                        view_count=int(sd.get("view_count") or 0),
                        is_active=bool(sd.get("is_active", True)),
                        created_by_id=current_user.id,
                    )
                )
                db.commit()
            except Exception as exc:
                db.rollback()
                errors.append(f"文档 {doc_id} 分享链接还原失败: {exc}")

    # ── 5) 议题 + 评论（事件流水按 D6 排除） ──
    for dd in json_data.get("documents", []) or []:
        if not isinstance(dd, dict):
            continue
        doc_id = _new_doc_id(dd.get("id"))
        if doc_id is None:
            continue
        for issue_d in dd.get("issue", []) or []:
            if not isinstance(issue_d, dict):
                continue
            try:
                issue = DocumentIssue(
                    workspace_id=workspace_id,
                    document_id=doc_id,
                    title=str(issue_d.get("title") or "未命名问题"),
                    description=issue_d.get("description") or "",
                    category=issue_d.get("category") or "other",
                    status=issue_d.get("status") or "open",
                    created_by_id=current_user.id,
                )
                db.add(issue)
                db.flush()
                for c in issue_d.get("comments", []) or []:
                    db.add(
                        DocumentIssueComment(
                            issue_id=issue.id, content=str(c.get("content") or ""), created_by_id=current_user.id
                        )
                    )
                db.commit()
            except Exception as exc:
                db.rollback()
                errors.append(f"文档 {doc_id} 议题还原失败: {exc}")

    # ── 6) 修改申请 ──
    for entry in json_data.get("doc_change_requests", []) or []:
        if not isinstance(entry, dict):
            continue
        doc_id = _new_doc_id(entry.get("document_id"))
        if doc_id is None:
            continue
        try:
            db.add(
                DocumentChangeRequest(
                    document_id=doc_id,
                    workspace_id=workspace_id,
                    title=entry.get("title") or "",
                    description=entry.get("description") or "",
                    proposed_content=entry.get("proposed_content") or "",
                    proposed_size=int(entry.get("proposed_size") or 0),
                    change_summary=entry.get("change_summary") or "",
                    base_version_number=int(entry.get("base_version_number") or 0),
                    status=entry.get("status") or "open",
                    stale=bool(entry.get("stale", False)),
                    review_comment=entry.get("review_comment") or "",
                    submitted_by_id=current_user.id,
                )
            )
            db.commit()
        except Exception as exc:
            db.rollback()
            errors.append(f"文档 {doc_id} 修改申请还原失败: {exc}")

    # ── 7) 数据源会话（按名称幂等 upsert；secrets=null 表示无密钥） ──
    for sd in json_data.get("datasource_sessions", []) or []:
        if not isinstance(sd, dict):
            continue
        name = (sd.get("name") or "").strip()
        if not name:
            continue
        try:
            session = (
                db.query(DatasourceSession)
                .filter(DatasourceSession.workspace_id == workspace_id, DatasourceSession.name == name)
                .first()
            )
            if session is None:
                session = DatasourceSession(workspace_id=workspace_id, created_by=current_user.id, name=name)
                db.add(session)
            session.headers = sd.get("headers") or {}
            session.secrets = sd.get("secrets") or {}
            db.commit()
        except Exception as exc:
            db.rollback()
            errors.append(f"数据源会话 {name} 还原失败: {exc}")

    # ── 8) 附件：文件落盘 + 归属记录（table/row id 重映射） ──
    for fo in json_data.get("file_owners", []) or []:
        if not isinstance(fo, dict):
            continue
        file_key = str(fo.get("file_key") or "")
        if not file_key or "/" in file_key or ".." in file_key:
            continue
        try:
            if files_dir is not None:
                src = files_dir / "files" / "uploads" / file_key
                if src.is_file():
                    dest = resolve_workspace_file(workspace_id, file_key)
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(src.read_bytes())
                else:
                    errors.append(f"附件 {file_key} 在归档中缺失，已保留归属记录但文件不存在")
            old_table_id = fo.get("table_id")
            new_table_id = table_id_map.get(old_table_id) if isinstance(old_table_id, int) else None
            old_row_id = fo.get("row_id")
            new_row_id = (
                old_row_id_map.get((int(old_table_id), old_row_id))
                if isinstance(old_table_id, int) and isinstance(old_row_id, int)
                else None
            )
            if new_table_id is None and new_row_id is not None:
                new_row_id = None
            owner = db.query(FileOwner).filter(FileOwner.file_key == file_key).first()
            if owner is None:
                owner = FileOwner(file_key=file_key, workspace_id=workspace_id)
                db.add(owner)
            owner.workspace_id = workspace_id
            owner.table_id = new_table_id
            owner.row_id = new_row_id
            owner.uploaded_by_id = current_user.id
            # 内容指纹（ADR 0201 C10）：旧包无此键 → 保持 NULL，由 cndb files rehash 补算。
            # 有值时校验落盘字节与备份记录一致，不一致只记 warning 不阻断（比"大小相符"强）。
            backup_hash = fo.get("content_hash")
            backup_algo = str(fo.get("content_hash_algo") or "sha256")
            if isinstance(backup_hash, str) and backup_hash:
                stored = resolve_workspace_file(workspace_id, file_key)
                if stored.is_file():
                    try:
                        actual = sha256_of_file(stored)
                    except OSError:  # pragma: no cover - 读失败就当无法校验
                        actual = None
                    if actual is not None and actual != backup_hash:
                        errors.append(
                            f"附件 {file_key} 内容指纹与备份不一致（备份 {backup_hash[:12]}…，实际 {actual[:12]}…）"
                        )
                owner.content_hash = backup_hash
                owner.content_hash_algo = backup_algo
            db.commit()
        except Exception as exc:
            db.rollback()
            errors.append(f"附件 {file_key} 还原失败: {exc}")

    return errors


def _import_charts(
    workspace_id: int,
    json_data: dict[str, Any],
    current_user: User,
    db: Session,
) -> tuple[int, list[str]]:
    """还原文档图表实例（v8 起，ADR 0048），返回 (成功数, 错误明细).

    - 模板已下线 / config 严格校验不过的实例跳过并记错误（不阻断整体导入）；
    - 正文中 ``{{chart:旧id}}`` 引用不重写（与 ``{{table:id}}`` 同口径，
      内容是自由文本；往返语义为「实例存在且可渲染」）。
    """
    from cndb.core.errors import BadRequestError
    from cndb.plugins.documents.models import DocumentChart
    from cndb.plugins.documents.services.charts import require_valid_config

    items = json_data.get("charts") or []
    if not items:
        return 0, []

    errors: list[str] = []
    imported = 0
    for item in items:
        if not isinstance(item, dict):
            continue
        title = (item.get("title") or "").strip()
        template_key = (item.get("template_key") or "").strip()
        try:
            normalized = require_valid_config(template_key, item.get("config") or {})
        except BadRequestError as exc:
            errors.append(f"图表 {title or '(无标题)'} 跳过（模板下线或配置非法）: {exc}")
            continue
        db.add(
            DocumentChart(
                workspace_id=workspace_id,
                title=title or "未命名图表",
                template_key=template_key,
                config=normalized,
                created_by_id=current_user.id,
                updated_by_id=current_user.id,
            )
        )
        imported += 1
    if imported:
        db.commit()
    return imported, errors


def _import_export_templates(
    workspace_id: int,
    json_data: dict[str, Any],
    current_user: User,
    db: Session,
) -> tuple[int, list[str]]:
    """还原文档导出模板（v17 起，ADR 0152），返回 (成功数, 错误明细).

    - 旧备份没有 ``templates`` 键 → 0 条（导出仍走内置 standard，视觉不变）；
    - 单条配置非法 / 名称重复 → 跳过并记错误，不阻断整体导入；
    - 异常包出现多条 ``is_default`` 时只保留首条（D9「默认唯一」）。
    """
    from cndb.plugins.documents.models import ExportTemplate
    from cndb.plugins.documents.services.export.templates import config_to_dict, validate_config

    items = json_data.get("templates") or []
    if not items:
        return 0, []

    errors: list[str] = []
    imported = 0
    seen_names: set[str] = set()
    default_taken = False
    for item in items:
        if not isinstance(item, dict):
            continue
        name = (item.get("name") or "").strip()
        if not name:
            errors.append("导出模板跳过（名称为空）")
            continue
        if name in seen_names:
            errors.append(f"导出模板 {name} 跳过（同工作区重复名称）")
            continue
        try:
            config = validate_config(item.get("config") or {})
        except ValueError as exc:
            errors.append(f"导出模板 {name} 跳过（配置非法）: {exc}")
            continue
        seen_names.add(name)
        is_default = bool(item.get("is_default")) and not default_taken
        default_taken = default_taken or is_default
        db.add(
            ExportTemplate(
                workspace_id=workspace_id,
                name=name,
                description=(item.get("description") or "")[:200],
                config=config_to_dict(config),
                is_default=is_default,
                created_by_id=current_user.id,
            )
        )
        imported += 1
    if imported:
        try:
            db.commit()
        except Exception as exc:  # pragma: no cover - 唯一约束兜底
            db.rollback()
            errors.append(f"导出模板导入失败: {exc}")
            return 0, errors
    return imported, errors


def _import_content_templates(
    workspace_id: int,
    json_data: dict[str, Any],
    current_user: User,
    db: Session,
) -> tuple[int, list[str]]:
    """还原文档内容模板（需求 0169），返回 (成功数, 错误明细).

    - 旧备份没有 ``content_templates`` 键 → 0 条；
    - 单条名称为空 / 重复 → 跳过并记错误，不阻断整体导入；
    - 表名唯一约束由 ``(workspace_id, name)`` 保证，导入端先去重再批量提交。
    """
    from cndb.plugins.documents.models import ContentTemplate

    items = json_data.get("content_templates") or []
    if not items:
        return 0, []

    errors: list[str] = []
    imported = 0
    seen_names: set[str] = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()
        if not name:
            errors.append("内容模板跳过（名称为空）")
            continue
        if name in seen_names:
            errors.append(f"内容模板 {name} 跳过（同工作区重复名称）")
            continue
        seen_names.add(name)
        db.add(
            ContentTemplate(
                workspace_id=workspace_id,
                name=name[:80],
                content_markdown=str(item.get("content_markdown") or ""),
                description=str(item.get("description") or "")[:200],
                icon=str(item.get("icon") or "")[:32],
                sort_order=int(item.get("sort_order") or 0),
                export_template_ref=_restored_template_ref(item.get("export_template_ref")),
                created_by_id=current_user.id,
            )
        )
        imported += 1
    if imported:
        try:
            db.commit()
        except Exception as exc:  # pragma: no cover - 唯一约束兜底
            db.rollback()
            errors.append(f"内容模板导入失败: {exc}")
            return 0, errors
    return imported, errors


def _import_pipelines(
    workspace_id: int,
    json_data: dict[str, Any],
    current_user: User,
    db: Session,
) -> tuple[int, list[str]]:
    """还原流水线定义（v10 起，ADR 0076 D12），返回 (成功数, 错误明细).

    - 同名定义已存在则跳过（与表 / 文档 / 同步任务的幂等口径一致），其版本也不导入；
    - 不导入 ``compiled`` 快照，按 ``content`` 重新编译：历史快照可能与当前
      注册表版本不兼容，重编译能在导入期暴露 DSL 问题；
    - v13 起重建 ``versions[]``（ADR 0114 C11）；旧备份无 ``versions`` 时
      只还原当前定义；
    - 单条定义非法跳过并记错误，不阻断整体导入。
    """
    from cndb.plugins.pipeline.models import (
        CHANGE_TYPE_MANUAL,
        CHANGE_TYPE_VALUES,
        PipelineWorkflow,
        PipelineWorkflowVersion,
    )
    from cndb.plugins.pipeline.services.dsl.parse import compile_workflow
    from cndb.plugins.pipeline.services.errors import DslError

    items = json_data.get("pipelines") or []
    if not items:
        return 0, []

    errors: list[str] = []
    imported = 0
    for item in items:
        if not isinstance(item, dict):
            continue
        name = (item.get("name") or "").strip()
        content = str(item.get("content") or "")
        try:
            ir = compile_workflow(content, fallback_name=name)
        except DslError as exc:
            errors.append(f"流水线 {name or '(未命名)'} 跳过（DSL 非法）: {exc.detail}")
            continue
        exists = (
            db.query(PipelineWorkflow)
            .filter(PipelineWorkflow.workspace_id == workspace_id, PipelineWorkflow.name == ir.name)
            .first()
        )
        if exists is not None:
            continue
        workflow = PipelineWorkflow(
            workspace_id=workspace_id,
            name=ir.name,
            content=content,
            compiled=ir.to_dict(),
            enabled=bool(item.get("enabled", True)),
            created_by_id=current_user.id,
        )
        db.add(workflow)
        db.flush()
        seen_numbers: set[int] = set()
        for version in item.get("versions") or []:
            if not isinstance(version, dict):
                continue
            raw_number = version.get("version_number")
            if raw_number is None:
                continue
            try:
                version_number = int(raw_number)
            except (TypeError, ValueError):
                continue
            if version_number < 1 or version_number in seen_numbers:
                continue
            seen_numbers.add(version_number)
            change_type = str(version.get("change_type") or CHANGE_TYPE_MANUAL)
            if change_type not in CHANGE_TYPE_VALUES:
                change_type = CHANGE_TYPE_MANUAL
            db.add(
                PipelineWorkflowVersion(
                    workspace_id=workspace_id,
                    workflow_id=workflow.id,
                    version_number=version_number,
                    change_type=change_type,
                    content=str(version.get("content") or ""),
                    comment=str(version.get("comment") or "")[:200],
                    created_by_id=current_user.id,
                )
            )
        imported += 1
    if imported:
        db.commit()
    return imported, errors


def _import_designs(
    workspace_id: int,
    json_data: dict[str, Any],
    current_user: User,
    db: Session,
) -> tuple[int, list[str]]:
    """还原设计文件库（v14，ADR 0079 D9 / 0086 D11 / 0118 D9），返回 (成功数, 错误明细).

    - 两阶段注入（与种子同口径）：先建全部文件行（kind / file_key / folder），
      再按工作区身份编译 ``use`` 引用——装配依赖的零件行先于编译存在；
    - 备份携带的 ``library_refs[]`` 先写工作区级 ``design_library_vendor``
      （幂等 upsert），库解析优先级为「当前环境同自然键且哈希一致的模块版本
      → vendor 快照 → 缺失诊断」（ADR 0118 §9）；
    - 同名设计已存在则跳过（与表 / 文档 / 流水线的幂等口径一致）；
    - 不导入 ``compiled`` 快照，按 ``content`` + resolver 重新编译（唯一入口）；
    - 版本行按备份携带的 ``version_number`` / ``content`` / ``comment`` /
      ``dependencies`` 重建，逐版按快照闭包编译；单条非法跳过并记错误，
      不阻断整体导入。
    """
    from cndb.plugins.design.models import DesignDesign, DesignDesignVersion, DesignLibraryVendor
    from cndb.plugins.design.services.dsl.compile import compile_design
    from cndb.plugins.design.services.dsl.nodes import FileSource, LibrarySource
    from cndb.plugins.design.services.files import build_library_resolver, direct_library_refs
    from cndb.plugins.design.services.keys import generate_file_key

    # ── 阶段零：内置模块快照写 vendor（幂等 upsert；v13 及更旧备份无此段，行为不变）──
    vendor_map: dict[tuple[str, int], DesignLibraryVendor] = {}
    expected_hash: dict[tuple[str, int], str] = {}
    for ref in json_data.get("library_refs") or []:
        if not isinstance(ref, dict):
            continue
        module_key = str(ref.get("module_key") or "").strip()
        content_hash = str(ref.get("content_hash") or "")
        try:
            version_number = int(ref.get("version_number") or 0)
        except (TypeError, ValueError):
            continue
        if not module_key or version_number <= 0 or not content_hash:
            continue
        expected_hash[(module_key, version_number)] = content_hash
        vendor = (
            db.query(DesignLibraryVendor)
            .filter(
                DesignLibraryVendor.workspace_id == workspace_id,
                DesignLibraryVendor.module_key == module_key,
                DesignLibraryVendor.version_number == version_number,
                DesignLibraryVendor.content_hash == content_hash,
            )
            .first()
        )
        if vendor is None:
            vendor = DesignLibraryVendor(
                workspace_id=workspace_id,
                module_key=module_key,
                version_number=version_number,
                content_hash=content_hash,
                bundle_hash=str(ref.get("bundle_hash") or ""),
                content=str(ref.get("content") or ""),
                files=list(ref.get("files") or []),
                params=list(ref.get("params") or []),
            )
            db.add(vendor)
            db.flush()
        vendor_map[(module_key, version_number)] = vendor

    # 库解析优先级（ADR 0118 §9）：环境模块（哈希一致）→ vendor 快照 → 缺失诊断。
    # granted_keys 放行全部备份引用：恢复语义等同「既有引用」，不受可见性 / 归档拦截。
    env_library = (
        build_library_resolver(db, workspace_id, granted_keys=frozenset(expected_hash)) if expected_hash else None
    )

    def _library_resolve(module_key: str, version_number: int) -> LibrarySource | None:
        want_hash = expected_hash.get((module_key, version_number))
        if env_library is not None:
            source = env_library(module_key, version_number)
            if source is not None and source.content_hash == want_hash:
                return source
        vendor = vendor_map.get((module_key, version_number))
        if vendor is None or vendor.content_hash != want_hash:
            return None
        files = tuple(
            FileSource(
                file_id=0,
                file_key=str(f.get("file_key") or ""),
                kind=str(f.get("kind") or "part"),
                content=str(f.get("content") or ""),
                version_number=version_number,
                content_hash=str(f.get("content_hash") or ""),
                source="library",
                module_version_id=0,
            )
            for f in (vendor.files or [])
            if isinstance(f, dict)
        )
        return LibrarySource(
            module_id=0,
            module_version_id=0,
            module_key=module_key,
            version_number=version_number,
            content=vendor.content,
            content_hash=vendor.content_hash,
            bundle_hash=vendor.bundle_hash,
            files=files,
            params=tuple(p for p in (vendor.params or []) if isinstance(p, dict)),
        )

    items = [item for item in (json_data.get("designs") or []) if isinstance(item, dict)]
    if not items:
        return 0, []

    errors: list[str] = []
    imported = 0

    # ── 阶段一：建文件行（拿 id 与 file_key），暂不编译 ──
    created: dict[str, dict[str, Any]] = {}  # file_key → {design, content, versions}
    for item in items:
        title = (item.get("title") or "").strip()
        content = str(item.get("content") or "")
        if not title:
            continue
        exists = (
            db.query(DesignDesign)
            .filter(DesignDesign.workspace_id == workspace_id, DesignDesign.title == title)
            .first()
        )
        if exists is not None:
            continue
        design = DesignDesign(
            workspace_id=workspace_id,
            title=title,
            kind=str(item.get("kind") or "assembly"),
            folder=str(item.get("folder") or ""),
            file_key=generate_file_key(db, workspace_id, title, preferred=str(item.get("file_key") or "")),
            content=content,
            description=str(item.get("description") or ""),
            is_deleted=bool(item.get("is_deleted", False)),
            created_by_id=current_user.id,
            updated_by_id=current_user.id,
        )
        db.add(design)
        db.flush()
        created[design.file_key] = {"design": design, "content": content, "versions": item.get("versions") or []}
        imported += 1

    def _resolve(key: str) -> FileSource | None:
        entry = created.get(key)
        if entry is None:
            return None
        design = entry["design"]
        numbers = [int(v.get("version_number") or 0) for v in entry["versions"] if isinstance(v, dict)]
        return FileSource(
            file_id=design.id,
            file_key=design.file_key,
            kind=design.kind,
            content=entry["content"],
            version_number=max(numbers) if numbers else 1,
            content_hash=hashlib.sha256(entry["content"].encode("utf-8")).hexdigest(),
        )

    def _resolve_pinned(pinned: dict[str, int]) -> Callable[[str], FileSource | None]:
        def resolve(key: str) -> FileSource | None:
            entry = created.get(key)
            if entry is None:
                return None
            want = pinned.get(key)
            match = next(
                (v for v in entry["versions"] if isinstance(v, dict) and int(v.get("version_number") or 0) == want),
                None,
            )
            content = str(match.get("content") or "") if match is not None else entry["content"]
            design = entry["design"]
            return FileSource(
                file_id=design.id,
                file_key=design.file_key,
                kind=design.kind,
                content=content,
                version_number=want or 1,
                content_hash=hashlib.sha256(content.encode("utf-8")).hexdigest(),
            )

        return resolve

    # ── 阶段二：按文件身份编译落 compiled / 依赖闭包 / 版本行 ──
    for entry in list(created.values()):
        design: DesignDesign = entry["design"]
        versions = entry["versions"]
        result = compile_design(
            design.content,
            file_kind=design.kind,
            file_id=design.id,
            resolver=_resolve,
            library_resolver=_library_resolve if expected_hash else None,
        )
        if not result.ok:
            # 阶段一为解析引用预建的行回滚删除（旧口径：非法 DSL 零残留、计失败）
            db.delete(design)
            created_key = next((k for k, v in created.items() if v["design"] is design), None)
            if created_key is not None:
                del created[created_key]
            imported -= 1
            errors.append(f"设计 {design.title} 跳过（DSL 非法）: " + "；".join(d.message for d in result.diagnostics))
            continue
        deps = [
            {
                "source": d.source,
                "file_key": d.file_key,
                "version_number": d.version_number,
                "content_hash": d.content_hash,
                **(
                    {"module_id": d.module_id, "module_version_id": d.module_version_id, "bundle_hash": d.bundle_hash}
                    if d.source == "library"
                    else {"file_id": d.file_id}
                ),
            }
            for d in result.dependencies
        ]
        design.compiled = result.ir or {}
        design.dependencies = deps
        restored_versions = 0
        for v in versions:
            if not isinstance(v, dict):
                continue
            snapshot = {
                str(dep["file_key"]): int(dep["version_number"])
                for dep in (v.get("dependencies") or [])
                if isinstance(dep, dict) and dep.get("file_key") and dep.get("source") != "library"
            }
            version_result = compile_design(
                str(v.get("content") or ""),
                file_kind=design.kind,
                file_id=design.id,
                resolver=_resolve_pinned(snapshot) if snapshot else _resolve,
                library_resolver=_library_resolve if expected_hash else None,
            )
            if not version_result.ok or version_result.ir is None:
                errors.append(f"设计 {design.title} 的 v{v.get('version_number')} 版本跳过（DSL 非法）")
                continue
            version_deps = [
                {
                    "source": d.source,
                    "file_key": d.file_key,
                    "version_number": d.version_number,
                    "content_hash": d.content_hash,
                    **(
                        {
                            "module_id": d.module_id,
                            "module_version_id": d.module_version_id,
                            "bundle_hash": d.bundle_hash,
                        }
                        if d.source == "library"
                        else {"file_id": d.file_id}
                    ),
                }
                for d in version_result.dependencies
            ]
            db.add(
                DesignDesignVersion(
                    design_id=design.id,
                    workspace_id=workspace_id,
                    version_number=int(v.get("version_number") or 0),
                    change_type=str(v.get("change_type") or "manual"),
                    content=str(v.get("content") or ""),
                    compiled=version_result.ir,
                    dependencies=version_deps,
                    comment=str(v.get("comment") or ""),
                    created_by_id=current_user.id,
                )
            )
            restored_versions += 1
        if restored_versions == 0:
            # 备份未携带版本（或全部非法）：按当前原文补 v1，保证「创建即 v1」口径
            db.add(
                DesignDesignVersion(
                    design_id=design.id,
                    workspace_id=workspace_id,
                    version_number=1,
                    content=design.content,
                    compiled=result.ir,
                    dependencies=deps,
                    comment="",
                    created_by_id=current_user.id,
                )
            )
        # 直接引用索引（导入后删除阻断立即可用；lib: 引用能解析到模块行时落 design_libraryref）
        from cndb.plugins.design.services.files import direct_use_keys, sync_refs

        sync_refs(db, design, direct_use_keys(design.content), direct_library_refs(design.content))
    if imported:
        db.commit()
    return imported, errors


__all__ = [
    "_coerce_row_value_types",
    "_import_charts",
    "_import_designs",
    "_import_pipelines",
    "_import_sync_jobs",
    "import_backup_into_workspace",
]
