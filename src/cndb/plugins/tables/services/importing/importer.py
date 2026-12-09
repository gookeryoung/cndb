"""导入流水线编排器 —— Parser → RowValidator → DiffReporter → bulk_create.

Importer 是"文件导入追加到已有表"的统一入口。它串联：
1. 解析：把 CSV / JSON / XLSX 原始内容转为 ``list[dict[str, Any]]``
2. 校验：RowValidator 逐行校验，不中断
3. 报告：DiffReporter 汇总 valid/warning/error
4. 匹配（V2）：若指定 match_keys，调 records.find_rows_by_key 做 upsert 分类
5. 规划（V2）：若 unknown_cols_strategy="add_text_field"，推断未知列类型
6. 落库：过滤出 valid（可选加 warning）行 → 按分类调 bulk_update_rows + bulk_create

与 :mod:`transfer` 的关系：Importer 是上层编排，transfer 做底层解析；
transfer 的三个 ``import_rows_from_*`` 保留作为旧流程直连接口，不被 Importer 替代。

支持字段映射与缺口填充：
- field_mapping: ``{源列名: 目标字段名}`` —— 把文件/API 的列对齐到目标表字段
- gap_filling:   目标侧缺失字段的填充策略 — "empty" / "default" / "value" / "error"
"""

from __future__ import annotations

import contextlib
import csv
import datetime as _dt
import io
import json
import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, cast

from sqlalchemy.orm import Session

from cndb.plugins.tables.models import DataField, DataTable
from cndb.plugins.tables.services.core import records as rec
from cndb.plugins.tables.services.core.ddl import add_column
from cndb.plugins.tables.services.core.links import (
    is_link_field,
    link_table_exists,
    load_links,
    resolve_link_tokens,
)
from cndb.plugins.tables.services.importing.cleaning import apply_cleaning_actions, generate_cleaning_suggestions
from cndb.plugins.tables.services.importing.column_profiler import profile_columns
from cndb.plugins.tables.services.importing.diff_reporter import DiffReporter
from cndb.plugins.tables.services.importing.field_mapping import GapFilling
from cndb.plugins.tables.services.importing.match_key_advisor import recommend_match_keys
from cndb.plugins.tables.services.importing.row_validator import Issue, RowValidator, ValidationResult
from cndb.plugins.tables.services.transfer import (
    _coerce_long_numeric_to_text,
    _dedupe_samples,
    decode_bytes_auto,
    sniff_csv_delimiter,
)
from cndb.plugins.tables.services.transfer.header_detect import HEADER_SCAN_ROWS, HeaderDetection
from cndb.plugins.tables.services.transfer.row_index_column import detect_from_rows
from cndb.plugins.tables.services.transfer.spreadsheet import _resolve_header_detection

logger = logging.getLogger(__name__)

_Format = str


# ── 结果数据结构 ───────────────────────────────────


@dataclass
class ImportAnalysisResult:
    """analyze() 阶段返回."""

    report: dict[str, Any]
    results: list[ValidationResult]
    file_columns: list[str]
    # V2: upsert 相关
    upsert_result: dict[str, Any] | None = None
    planned_columns: list[dict[str, Any]] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "report": self.report,
            "total": len(self.results),
            "file_columns": self.file_columns,
            "upsert_result": self.upsert_result,
            "planned_columns": self.planned_columns,
        }


@dataclass
class ImportExecuteResult:
    """execute() 阶段返回."""

    imported_ids: list[int]
    report: dict[str, Any]
    failed_results: list[ValidationResult] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "imported_ids": self.imported_ids,
            "imported_rows": len(self.imported_ids),
            "report": self.report,
            "failed_count": len(self.failed_results),
        }


# ── Importer ──────────────────────────────────────


def _looks_like_image_metadata(value: Any) -> bool:
    """判断是否为导入解析出的图片元数据（image / attachment 字段的值形态）."""
    items = value if isinstance(value, list) else [value]
    for item in items:
        if isinstance(item, dict) and ("file_key" in item or ("filename" in item and "size" in item)):
            return True
    return False


def _infer_column_type_with_non_scalar(scalar_type: str, samples: list[Any]) -> str:
    """在文本推断结果之上修正"非标量值"的列类型.

    - 图片元数据（WPS DISPIMG 解析结果）→ ``image``：该类型不占物理列、值存关联表，
      与手工建的图片字段行为一致；
    - 其它 list/dict → ``json``（序列化落 Text 列）。

    两者都不能落到 text：text 物理列无法绑定 list（SQLite 直接报错）。
    """
    if not samples:
        return scalar_type
    if any(_looks_like_image_metadata(s) for s in samples):
        return "image"
    return "json"


class Importer:
    """统一导入流水线（V2 支持 upsert + 未知列自动新增）.

    Args:
        engine: SQLAlchemy Engine（bulk_create / bulk_update_rows 用）.
        db: SQLAlchemy Session（link 字段写入关联表时需要传 + ORM 持久化 DataField）.
        table: 目标数据表.
        field_mapping: 可选的源列 → 目标字段映射 — 透传给 RowValidator.
        gap_filling: 目标侧缺失字段填充策略 — 透传给 RowValidator.
        fill_values: gap_filling="value" 时的固定值 — 透传给 RowValidator.
        partial: 部分列模式 — 透传给 RowValidator；数据源多 job 分列写同一行时启用.
    """

    # 预览截断上限
    PREVIEW_LIMIT = 200
    SAMPLE_FIELD_LIMIT = 5

    def __init__(
        self,
        engine: Any,
        db: Session,
        table: DataTable,
        *,
        field_mapping: dict[str, str | None] | None = None,
        gap_filling: GapFilling = "empty",
        fill_values: dict[str, Any] | None = None,
        partial: bool = False,
        user: Any = None,
    ) -> None:
        self.engine = engine
        self.db = db
        self.table = table
        # 触发导入的用户（用于行级过滤统一口径：所有者/超管豁免）；后台任务无用户则 None
        self.user = user
        self.field_mapping = field_mapping
        self.gap_filling = gap_filling
        self.fill_values = fill_values
        self.partial = partial

    # ── 公共 API ────────────────────────────────

    def analyze(
        self,
        content: bytes | str,
        format: _Format | None = None,
        *,
        rows: list[dict[str, Any]] | None = None,
        match_keys: list[str] | None = None,
        unknown_cols_strategy: str = "drop",
        header_row: int | None = None,
        light: bool = False,
        preview: bool = True,
    ) -> ImportAnalysisResult:
        """仅做解析 + 校验 + 报告 + upsert 匹配 + 字段规划，不写库.

        传入已解析的 ``rows`` 可跳过解析阶段（比如前端直接传 JSON 对象数组）。
        ``header_row`` 为用户指定的表头行号（1 基）；为空时自动识别表头所在行，
        识别结果（行号 + 概率 + 候选）写入 ``report["header_detection"]``。

        ``light=True`` 为数据同步等大吞吐链路（ADR 0035 D2）跳过「报告类」计算：
        列画像、参考列推荐、清洗建议，以及第二次报告组装；校验、upsert 匹配、
        未知列规划与一次报告构建保持不变（报告键集合与默认模式一致，值为空）。

        ``preview=False``（ADR 0037 / 原 0040 D5）跳过同步链路从不消费的预览构建：旧行回查、
        字段级 diff、new/update 预览条目；upsert 分类、计数与写入行不变，且 update
        行会附带校验产出的 ``normalized`` 供落库复用。人工导入保持默认 True。
        """
        detection: HeaderDetection | None = None
        if rows is None:
            if format is None:
                raise ValueError("必须提供 format 或 rows")
            rows, file_columns, detection = self._parse(content, format, header_row=header_row)
        else:
            file_columns = self._collect_columns(rows)

        # 导入前预填充 select/multiselect options（让 RowValidator 校验能通过）
        if rows:
            try:
                from cndb.plugins.tables.services.fields.field_ops import prefill_select_options_from_rows

                prefill_select_options_from_rows(self.db, self.table, rows)
            except Exception:
                logger.debug("导入前预填充 select options 失败，跳过", exc_info=True)

        rv = RowValidator(
            self.table,
            field_mapping=self.field_mapping,
            gap_filling=self.gap_filling,
            fill_values=self.fill_values,
            partial=self.partial,
            link_resolver=self._resolve_link_tokens,
        )
        results = rv.validate_all(rows)

        # analyze 阶段始终规划未知列（让前端总能预览），strategy 仅在 execute 阶段生效
        _ = unknown_cols_strategy

        # ── V2: upsert 匹配 ─────────────────────
        upsert_result: dict[str, Any] | None = None
        if match_keys:
            upsert_result = self._build_upsert_result(results, match_keys, preview=preview)

        if light:
            # 轻量模式：只组装一次报告，未知列规划后原位补写（不再二次聚合）
            report = DiffReporter.build(
                results,
                self.table.active_fields(),
                file_columns,
                upsert_result=upsert_result,
            )
            planned_columns = self._plan_unknown_columns(rows, report.get("skipped_columns", []))
            report["planned_columns"] = planned_columns
            # 键集合与默认模式一致（值留空），免得下游按 key 取值时 KeyError
            report["cleaning_suggestions"] = cast(list[dict[str, Any]], [])
            report["header_detection"] = detection.to_dict() if detection is not None else None
            report["header_row"] = detection.row if detection is not None else None
            report["row_index_columns"] = [c.to_dict() for c in detect_from_rows(rows, headers=file_columns)]
            return ImportAnalysisResult(
                report=report,
                results=results,
                file_columns=file_columns,
                upsert_result=upsert_result,
                planned_columns=planned_columns,
            )

        # ── V2: 未知列规划（始终返回，让前端总能预览到有哪些新字段） ─────
        default_report = DiffReporter.build(results, self.table.active_fields(), file_columns)
        skipped = default_report.get("skipped_columns", [])
        planned_columns = self._plan_unknown_columns(rows, skipped)

        # ── Task 2: 列级数据质量画像 ────────────────
        column_profiles, data_quality_summary = profile_columns(rows, file_columns)

        # ── V5: 参考列智能推荐（失败降级为空列表，不阻塞 analyze 主链） ──
        match_key_recommendations: list[dict[str, Any]] = []
        try:
            match_key_recommendations = recommend_match_keys(
                self.engine,
                self.table,
                rows,
                file_columns,
                column_profiles,
                field_mapping=self.field_mapping,
            )
        except Exception as exc:  # 推荐属增强信息，任何失败都不得阻塞导入
            logger.warning("参考列推荐计算失败，已降级跳过: %s", exc)

        # 最终报告（带 upsert + planned_columns + 数据画像 + 参考列推荐）
        report = DiffReporter.build(
            results,
            self.table.active_fields(),
            file_columns,
            upsert_result=upsert_result,
            planned_columns=planned_columns,
            column_profiles=column_profiles,
            data_quality_summary=data_quality_summary,
            match_key_recommendations=match_key_recommendations,
        )

        # ── Task 4: 清洗建议生成 ─────────────────────
        report["cleaning_suggestions"] = generate_cleaning_suggestions(column_profiles, data_quality_summary)

        # ── 表头行识别结果（前端提示 + 允许改选后重算） ──
        report["header_detection"] = detection.to_dict() if detection is not None else None
        report["header_row"] = detection.row if detection is not None else None

        # ── 行号列（序号）识别结果（前端据此把该列预置为「丢弃」） ──
        report["row_index_columns"] = [c.to_dict() for c in detect_from_rows(rows, headers=file_columns)]

        return ImportAnalysisResult(
            report=report,
            results=results,
            file_columns=file_columns,
            upsert_result=upsert_result,
            planned_columns=planned_columns,
        )

    def execute(
        self,
        content: bytes | str | None = None,
        format: _Format | None = None,
        *,
        analysis: ImportAnalysisResult | None = None,
        rows: list[dict[str, Any]] | None = None,
        skip_errors: bool = True,
        import_warnings: bool = True,
        match_keys: list[str] | None = None,
        unknown_cols_strategy: str = "drop",
        dropped_columns: list[str] | None = None,
        cleaning_actions: list[dict[str, Any]] | None = None,
        progress_cb: Callable[[int, str], None] | None = None,
        header_row: int | None = None,
        sync_options: bool = True,
        preview: bool = True,
    ) -> ImportExecuteResult:
        """完整流水线：解析 → （可选）清洗 → 校验 → 报告 → upsert → 落库.

        三种入口优先级：analysis > content+format > rows.
        cleaning_actions 若非空，会在 RowValidator 之前应用到原始 rows 上，
        清洗结果写入 report.cleaning_applied.

        ``progress_cb(percent, stage)``：子步骤进度回调（写任务进度 + 日志）。
        没有它时执行阶段只能显示一个 5%，任何子步骤卡住都看不出卡在哪里
        —— 线上"卡 5% 且无报错"难排查正是这么来的。

        ``sync_options=False`` 跳过末尾的全表选项同步（ADR 0035 D2，数据同步
        大吞吐链路用）：批内 prefill 已把本批新选项写回 config，全表 distinct
        对逐批落表是重复计算；人工导入保持默认 True。

        ``preview=False``（ADR 0037 / 原 0040 D5）透传给 ``analyze``：跳过同步链路不消费的
        预览构建，人工导入保持默认 True。
        """

        def _report(percent: int, stage: str) -> None:
            if progress_cb is None:
                return
            try:
                progress_cb(percent, stage)
            except Exception:
                logger.debug("进度回调失败", exc_info=True)

        _report(15, "解析文件")

        _report(25, "校验数据")
        if analysis is not None:
            # 若需清洗，必须回退到原始 rows 重新跑 analyze
            if cleaning_actions:
                orig_rows = self._resolve_original_rows(content, format, rows, analysis, header_row=header_row)
                cleaned_rows, applied = apply_cleaning_actions(
                    orig_rows, analysis.report.get("column_profiles", []), cleaning_actions
                )
                analysis = self.analyze(
                    content or "",
                    format,
                    rows=cleaned_rows,
                    match_keys=match_keys,
                    unknown_cols_strategy=unknown_cols_strategy,
                    preview=preview,
                )
                analysis.report["cleaning_applied"] = applied
            results = analysis.results
            report = analysis.report
            upsert_result = analysis.upsert_result
            planned_columns = analysis.planned_columns
        else:
            # 先 parse 原始 rows，可能做清洗
            if rows is None:
                if format is None:
                    raise ValueError("必须提供 format 或 rows")
                rows, _orig_cols, _detection = self._parse(content or "", format, header_row=header_row)
            if cleaning_actions:
                # 需要列画像来做 IQR / fill_null，先快速跑一次 analyze 拿 profiles
                tmp = self.analyze(content or "", format, rows=rows)
                rows, applied = apply_cleaning_actions(rows, tmp.report.get("column_profiles", []), cleaning_actions)
                analysis = self.analyze(
                    content or "",
                    format,
                    rows=rows,
                    match_keys=match_keys,
                    unknown_cols_strategy=unknown_cols_strategy,
                    preview=preview,
                )
                analysis.report["cleaning_applied"] = applied
            else:
                analysis = self.analyze(
                    content or "",
                    format,
                    rows=rows,
                    match_keys=match_keys,
                    unknown_cols_strategy=unknown_cols_strategy,
                    preview=preview,
                )
            results = analysis.results
            report = analysis.report
            upsert_result = analysis.upsert_result
            planned_columns = analysis.planned_columns

        # ── V2: 字段自动新增（在 upsert / create 之前）──
        if unknown_cols_strategy == "add_text_field" and planned_columns:
            # 用户勾选丢弃的那些字段从 planned 里排除
            _dropped_set = set(dropped_columns or [])
            effective = [p for p in planned_columns if p["name"] not in _dropped_set]
            if effective:
                self._auto_add_fields(effective)

        _report(45, "准备写入")
        # ── 过滤要落库的行 ────────────────────────
        to_import: list[dict[str, Any]] = []
        failed: list[ValidationResult] = []
        for r in results:
            if r.status == "error":
                if skip_errors:
                    failed.append(r)
                    continue
                to_import.append(r.values)
            elif r.status == "warning":
                if import_warnings:
                    to_import.append(r.values)
                else:
                    failed.append(r)
            else:  # valid
                to_import.append(r.values)

        if not to_import:
            return ImportExecuteResult(imported_ids=[], report=report, failed_results=failed)

        # ── V2: upsert 分流 ───────────────────────
        _report(60, "写入数据")
        new_ids: list[int] = []
        updated_count = 0
        # 逐行校验失败被跳过的行数（partial 链路：单行源数据不合法不应让整批落空）
        invalid_skipped = 0

        if upsert_result is not None and (
            upsert_result.get("update_rows") or upsert_result.get("multi_key_conflicts", 0) > 0
        ):
            update_list = upsert_result.get("update_rows", [])
            new_list = upsert_result.get("new_rows", [])

            # new_list 里每项直接是 values dict（不带包装），update_list 每项是 {"row_id", "values"}
            # 用 id() 集合做 O(1) 过滤（new_list/update_list 里的 dict 与 to_import 里的是同一对象）
            to_import_ids = {id(v) for v in to_import}
            valid_update: list[dict[str, Any]] = []
            valid_new_vals: list[dict[str, Any]] = []
            if update_list:
                valid_update = [item for item in update_list if id(item["values"]) in to_import_ids]
                updated_count = rec.bulk_update_rows(
                    self.engine,
                    self.table,
                    valid_update,
                    db=self.db,
                    user=self.user,
                    reuse_normalized=not preview,
                    skip_invalid=self.partial,
                )
                # 更新路径的「跳过」可能还包含行级权限过滤，无法与校验失败区分，只留日志不计入报告
            if new_list:
                valid_new_vals = [v for v in new_list if id(v) in to_import_ids]
            # skip_errors=False 场景下，error 行也进 to_import 但 upsert 里没匹配到 → 一并创建
            matched_ids = {id(item["values"]) for item in valid_update} | {id(v) for v in valid_new_vals}
            unmatched_vals = [v for v in to_import if id(v) not in matched_ids]
            all_new = valid_new_vals + unmatched_vals
            all_new = self._drop_missing_required(all_new, failed)
            if all_new:
                new_ids = rec.bulk_create(self.engine, self.table, all_new, db=self.db, skip_invalid=self.partial)
                invalid_skipped += max(0, len(all_new) - len(new_ids))
        else:
            # 纯追加路径（兼容旧流程）
            all_new = self._drop_missing_required(to_import, failed)
            if all_new:
                new_ids = rec.bulk_create(self.engine, self.table, all_new, db=self.db, skip_invalid=self.partial)
                invalid_skipped += max(0, len(all_new) - len(new_ids))

        # 更新 report：补充实际行数
        report = dict(report)
        report["actually_created"] = len(new_ids)
        report["actually_updated"] = updated_count
        report["actually_imported"] = len(new_ids) + updated_count
        if invalid_skipped:
            # 计入 error_count：WriteOutcome.skipped / 任务报告据此展示「跳过多少行」
            report["error_count"] = int(report.get("error_count", 0) or 0) + invalid_skipped
            report["invalid_skipped"] = invalid_skipped
            logger.warning("批量落表跳过 %d 行校验失败数据: table=%s", invalid_skipped, self.table.name)

        # 导入完成后自动补全 select/multiselect options（覆盖新旧字段 + 存量数据）
        if sync_options:
            _report(85, "同步字段选项")
            try:
                from cndb.plugins.tables.services.fields.field_ops import sync_select_options_from_table

                sync_select_options_from_table(self.db, self.table)
            except Exception:
                logger.debug("导入后同步 select options 失败，跳过", exc_info=True)

        return ImportExecuteResult(
            imported_ids=new_ids,
            report=report,
            failed_results=failed,
        )

    def _drop_missing_required(
        self,
        rows: list[dict[str, Any]],
        failed: list[ValidationResult],
    ) -> list[dict[str, Any]]:
        """partial 模式下剔除缺必填列的新行（更新行不受必填约束）.

        默认导入语义下 RowValidator 已把缺必填列的行标 error；partial 模式为
        数据源多 job 分列写同一行豁免了必填校验，新行必须在这里补回检查，
        否则 ``bulk_create`` 会抛 ValueError 让整个 job 失败。
        """
        if not self.partial or not rows:
            return rows
        from cndb.plugins.tables.field_types import default_registry

        required: list[str] = []
        for f in self.table.active_fields():
            if f.trashed or not f.required or is_link_field(f):
                continue
            ftype = default_registry.get(f.field_type)
            if ftype is None or not ftype.has_physical_column:
                continue
            if f.default_value is not None:
                continue  # 有默认值 → records 落库时会自动补齐
            required.append(f.name)
        if not required:
            return rows

        kept: list[dict[str, Any]] = []
        for values in rows:
            missing = [name for name in required if name not in values]
            if not missing:
                kept.append(values)
                continue
            failed.append(
                ValidationResult(
                    row_number=0,
                    values=values,
                    status="error",
                    issues=[
                        Issue(field=name, level="error", message="必填字段缺失（部分列模式的新行）") for name in missing
                    ],
                )
            )
        return kept

    # ── V2: upsert 匹配 ──────────────────────

    def _build_upsert_result(
        self,
        results: list[ValidationResult],
        match_keys: list[str],
        *,
        preview: bool = True,
    ) -> dict[str, Any]:
        """对 valid + warning 行做 upsert 匹配，产出 new/update 分类 + 预览 + 字段级 diff.

        Returns:
            {
                "new_count": int,
                "update_count": int,             # 命中已有行的总数（含无变化行）
                "update_changed_count": int,     # 有实际字段变化的行数
                "update_no_change_count": int,   # 命中但字段值完全一致的行数
                "multi_key_conflicts": int,
                "new_preview": [...],
                "update_preview": [...],  # 每项含 field_diffs（仅变化的字段）
                "new_rows": [...],
                "update_rows": [...],
            }
        """
        # 收集待匹配行（valid + warning），同时记录原 results 顺序
        to_match: list[tuple[ValidationResult, dict[str, Any]]] = []
        for r in results:
            if r.status in ("valid", "warning"):
                to_match.append((r, r.values))

        if not to_match:
            return {
                "new_count": 0,
                "update_count": 0,
                "update_changed_count": 0,
                "update_no_change_count": 0,
                "multi_key_conflicts": 0,
                "new_preview": [],
                "update_preview": [],
                "new_rows": [],
                "update_rows": [],
            }

        # ── V5: 归一化视图 —— 复用 RowValidator/field_types 的类型转换结果做匹配与 diff，
        # 让文件侧字符串与库内 date/datetime/数字等反序列化类型可比；落库仍用原始 values ──
        field_pairs: list[tuple[str, str | None]] = [(f.name, f.db_column_name) for f in self.table.active_fields()]
        match_views = [self._normalized_view(r, v, field_pairs) for r, v in to_match]

        exact_map, conflict_map = rec.find_rows_by_key(
            self.engine,
            self.table,
            match_keys,
            match_views,
        )

        # ── 批量查出旧行全部业务字段（供字段级 diff；preview=False 时跳过） ──
        existing_row_ids = list({int(rid) for rid in exact_map.values()})
        old_rows_by_id: dict[int, dict[str, Any]] = {}
        if preview and existing_row_ids:
            old_rows_by_id = self._fetch_old_rows_by_ids(existing_row_ids)

        # 更新路径：先查库拿到 reference columns 做 preview
        # exact_map 的 key 是 tuple，和文件行里 match_keys 的值一一对应
        new_preview: list[dict[str, Any]] = []
        update_preview: list[dict[str, Any]] = []
        new_rows: list[dict[str, Any]] = []
        update_rows: list[dict[str, Any]] = []
        update_changed_count = 0
        update_no_change_count = 0
        multi_key_conflicts = len(conflict_map)

        key_cols_set = set(match_keys)

        for (r, values), view in zip(to_match, match_views, strict=True):
            key_tup = tuple(view.get(c) for c in match_keys)
            existing_row_id = exact_map.get(key_tup)
            match_key_values = {c: view.get(c) for c in match_keys}
            field_sample = self._sample_fields(view, key_cols_set)

            if existing_row_id is not None:
                # 落库仍用原始 values；preview=False 时带上校验产出的归一值（复用以省二次校验）
                update_item: dict[str, Any] = {"row_id": existing_row_id, "values": values}
                if not preview:
                    update_item["normalized"] = r.normalized
                update_rows.append(update_item)
                if preview:
                    # 对全部命中行算 diff（供无变化统计），预览条目同样携带
                    old_values = old_rows_by_id.get(int(existing_row_id), cast(dict[str, Any], {}))
                    field_diffs = self._build_field_diffs(old_values, view, key_cols_set)
                    if field_diffs:
                        update_changed_count += 1
                    else:
                        update_no_change_count += 1
                    if len(update_preview) < self.PREVIEW_LIMIT:
                        update_preview.append(
                            {
                                "row_number": r.row_number,
                                "match_key_values": match_key_values,
                                "existing_row_id": existing_row_id,
                                "field_sample": field_sample,
                                "field_diffs": field_diffs,
                            }
                        )
            else:
                new_rows.append(values)
                if preview and len(new_preview) < self.PREVIEW_LIMIT:
                    new_preview.append(
                        {
                            "row_number": r.row_number,
                            "match_key_values": match_key_values,
                            "field_sample": field_sample,
                        }
                    )

        return {
            "new_count": len(new_rows),
            "update_count": len(update_rows),
            "update_changed_count": update_changed_count,
            "update_no_change_count": update_no_change_count,
            "multi_key_conflicts": multi_key_conflicts,
            "new_preview": new_preview,
            "update_preview": update_preview,
            "new_rows": new_rows,
            "update_rows": update_rows,
        }

    def _fetch_old_rows_by_ids(self, row_ids: list[int]) -> dict[int, dict[str, Any]]:
        """按 row_id 批量查询旧行全部业务字段值，返回 {row_id: {field_name: value}}."""
        if not row_ids:
            return {}

        from sqlalchemy import select

        sa_table = rec._get_sa_table(self.engine, self.table)
        # 构造 field_name → db_column_name 映射
        col_map: dict[str, str] = {}
        for f in self.table.active_fields():
            if f.db_column_name:
                col_map[f.name] = f.db_column_name

        # 只查 db_column_name 对应的列
        db_cols = [sa_table.c[c] for c in col_map.values() if c in sa_table.c]
        db_col_names = [c.name for c in db_cols]

        with self.engine.connect() as conn:
            stmt = select(sa_table.c.id, *db_cols).where(sa_table.c.id.in_(row_ids))
            rows = conn.execute(stmt).mappings().all()

        result: dict[int, dict[str, Any]] = {}
        # 反转映射：db_column_name → field_name
        db_to_field = {db: fname for fname, db in col_map.items()}
        for row in rows:
            rid = int(row["id"])
            old_vals: dict[str, Any] = {}
            for db_col in db_col_names:
                fname = db_to_field.get(db_col)
                if fname is not None:
                    old_vals[fname] = row[db_col]
            result[rid] = old_vals

        # 关联字段无物理列（值存独立关联表），上面的物理列查询取不到 →
        # 单独从关联表读取，否则旧值恒为 None，未变化的关联行会被误判为"有变更"
        for lf in self.table.active_fields():
            if not is_link_field(lf) or not link_table_exists(self.engine, lf.link_table_name):
                continue
            mapping = load_links(self.engine, lf, row_ids)
            for rid, old_vals in result.items():
                old_vals[lf.name] = mapping.get(rid, [])
        return result

    @staticmethod
    def _normalized_view(
        result: ValidationResult,
        values: dict[str, Any],
        field_pairs: list[tuple[str, str | None]],
    ) -> dict[str, Any]:
        """构造"归一化优先"的行视图.

        ``r.normalized`` 以 db_column_name 为键，这里翻回字段名并覆盖原始值；
        未被归一化的键（如未知列、校验未过的字段）回退原始值。
        """
        view = dict(values)
        for name, dbc in field_pairs:
            if dbc and dbc in result.normalized:
                view[name] = result.normalized[dbc]
        return view

    @staticmethod
    def _build_field_diffs(
        old_values: dict[str, Any],
        new_values: dict[str, Any],
        key_cols: set[str],
    ) -> dict[str, dict[str, Any]]:
        """逐字段比较 old vs new，仅返回有差异的业务字段（不含 match_keys）.

        Returns:
            {field_name: {"old": ..., "new": ..., "changed": bool}}  — 仅包含 changed=True 的字段.
        """
        diffs: dict[str, dict[str, Any]] = {}
        # 遍历 new 里的所有业务字段（文件侧为准），排除 key 列
        for fname, new_val in new_values.items():
            if fname in key_cols:
                continue
            old_val = old_values.get(fname)
            if not Importer._values_equal(old_val, new_val):
                diffs[fname] = {"old": old_val, "new": new_val, "changed": True}
        return diffs

    @staticmethod
    def _values_equal(a: Any, b: Any) -> bool:
        """比较两个值是否相等，处理 None / 空串 / 数字类型差异."""
        # 先处理 None 分支
        if a is None and b is None:
            return True
        if a is None or b is None:
            return False
        # 字符串 vs 数字：尝试宽松比较
        if isinstance(a, (int, float)) and isinstance(b, str):
            try:
                return a == type(a)(b)
            except (ValueError, TypeError):
                return str(a).strip() == b.strip()
        if isinstance(b, (int, float)) and isinstance(a, str):
            try:
                return b == type(b)(a)
            except (ValueError, TypeError):
                return str(b).strip() == a.strip()
        # 字符串去空白比较
        if isinstance(a, str) and isinstance(b, str):
            return a.strip() == b.strip()
        # V5: 日期归一比较 —— date/datetime 对象 vs ISO 字符串、date vs datetime
        if isinstance(a, _dt.date) or isinstance(b, _dt.date):
            pa = Importer._coerce_date_value(a)
            pb = Importer._coerce_date_value(b)
            if isinstance(pa, _dt.datetime) and isinstance(pb, _dt.datetime):
                return pa == pb
            if isinstance(pa, _dt.date) and isinstance(pb, _dt.date):
                # datetime 与 date 混合（datetime 分支已在上面处理）：统一转 date 比较
                da = pa.date() if isinstance(pa, _dt.datetime) else pa
                db_ = pb.date() if isinstance(pb, _dt.datetime) else pb
                return da == db_
            # 一侧是日期对象、另一侧解析不出日期 → 不相等
            return False
        # 多值集合（如关联字段）按无序比较 —— 同一集合顺序不同不应判为变更
        # （Attachment/Image 以其 JSON 字符串形态参与比较，不会走到这里）
        if isinstance(a, list) and isinstance(b, list):
            return sorted(map(repr, a)) == sorted(map(repr, b))
        return a == b

    @staticmethod
    def _coerce_date_value(v: Any) -> Any:
        """把值归一为可比较的日期形态：日期对象原样返回，字符串按 ISO/常见格式解析，失败返回 None."""
        if isinstance(v, _dt.datetime):
            return v
        if isinstance(v, _dt.date):
            return v
        if isinstance(v, str):
            s = v.strip()
            if not s:
                return None
            with contextlib.suppress(ValueError):
                return _dt.datetime.fromisoformat(s)
            for fmt in ("%Y/%m/%d %H:%M:%S", "%Y/%m/%d %H:%M", "%Y/%m/%d"):
                with contextlib.suppress(ValueError):
                    return _dt.datetime.strptime(s, fmt)
            return None
        return None

    # ── V2: 未知列规划 ───────────────────────

    def _plan_unknown_columns(
        self,
        rows: list[dict[str, Any]],
        skipped_columns: list[str],
    ) -> list[dict[str, Any]]:
        """对 skipped_columns 里每列收集样本值 + 推断类型.

        Returns:
            [{name, field_type, options, sample_values}]（sample_values 按首次出现去重）
        """
        if not skipped_columns:
            return []
        column_samples: dict[str, list[str]] = {c: [] for c in skipped_columns}
        # 非标量样本（图片元数据 list / 嵌套 dict）：这类值不能按文本推断，
        # 否则会建出 text 物理列、写入时绑 list 直接报
        # "Error binding parameter N: type 'list' is not supported"（线上"已有表更新"即此故障）。
        non_scalar_samples: dict[str, list[Any]] = {c: [] for c in skipped_columns}
        for row in rows:
            for col in skipped_columns:
                val = row.get(col)
                if val is None:
                    continue
                if isinstance(val, (list, dict)) and len(non_scalar_samples[col]) < 50:
                    non_scalar_samples[col].append(val)
                s = str(val).strip()
                if s and len(column_samples[col]) < 50:
                    column_samples[col].append(s)

        plan: list[dict[str, Any]] = []
        for col in skipped_columns:
            scalar_type, options = DiffReporter.infer_new_column_type(column_samples[col])
            field_type = _infer_column_type_with_non_scalar(scalar_type, non_scalar_samples[col])
            entry: dict[str, Any] = {
                "name": col,
                "field_type": field_type,
                "sample_values": _dedupe_samples(column_samples[col]),
            }
            if options:
                entry["options"] = options
            plan.append(entry)
        return plan

    # ── V2: 字段自动新增（execute 前） ────────

    def _auto_add_fields(self, planned_columns: list[dict[str, Any]]) -> None:
        """根据 planned_columns 自动创建 DataField + DDL 物理列.

        事务策略：先持久化 DataField（拿到 db_column_name），再 DDL 加列.
        DDL 失败 → 回滚已 add 的 DataField；同名已存在则跳过（幂等）.

        软删除字段的坑：``(table_id, name)`` 唯一约束**不区分 trashed**，软删除记录
        仍占着名字。只按"未删除字段"判重会直接 INSERT 撞约束抛 IntegrityError，
        整个导入在 execute 阶段失败（线上表现为"确认后进度卡住"）。
        因此这里先给同名软删除字段让位改名，原名字即可复用
        （与 ``routers/fields.py`` 的 create_field 兜底同一策略）。
        """
        if not planned_columns:
            return

        existing_names = {f.name for f in self.table.fields if not f.trashed}

        # ── 第零阶段：软删除同名字段先让位（必须早于同名字段的 INSERT 落盘） ──
        from cndb.plugins.tables.services.fields.field_import import rename_trashed_field_aside

        trashed_by_name = {f.name: f for f in self.table.fields if f.trashed}
        renamed = False
        for plan in planned_columns:
            name = str(plan.get("name") or "")
            if not name or name in existing_names:
                continue
            dup = trashed_by_name.pop(name, None)
            if dup is None:
                continue
            dup.name = rename_trashed_field_aside(self.db, dup)
            renamed = True
        if renamed:
            # 改名先落盘：同事务内若先 INSERT 同名字段仍会撞唯一约束
            self.db.flush()

        fields_to_create: list[DataField] = []

        # ── 第一阶段：构造所有 DataField 对象（ORM add 但不 commit） ──
        from cndb.plugins.tables.services.transfer import _options_strings_to_dicts

        for plan in planned_columns:
            name = plan["name"]
            if name in existing_names:
                continue  # 同名跳过
            field_type = plan.get("field_type", "text")
            options = plan.get("options") or []
            cfg: dict[str, Any] = {}
            if field_type in ("select", "multiselect") and options:
                cfg["options"] = _options_strings_to_dicts(options)
            # float 字段自动推断 decimals（NumberFieldConfig 默认 0 会导致 round(5.5, 0)=6）
            if field_type in ("float", "number"):
                max_dec = 0
                for s in plan.get("sample_values", [])[:50]:
                    try:
                        text = str(s)
                        if "." in text:
                            dec = len(text.split(".", 1)[1])
                            max_dec = max(max_dec, dec)
                    except (TypeError, ValueError):
                        continue
                cfg["decimals"] = min(max_dec, 10) if max_dec > 0 else 2

            f = DataField(
                table_id=self.table.id,
                name=name,
                field_type=field_type,
                config=cfg,
                order=max((f2.order for f2 in self.table.fields if not f2.trashed), default=-1)
                + 1
                + len(fields_to_create),
            )
            f.ensure_db_name()  # 生成 db_column_name（不依赖 ORM commit）
            self.db.add(f)
            fields_to_create.append(f)

        if not fields_to_create:
            return

        # ── 第二阶段：全部 DDL 先成功，再 ORM commit（避免孤儿 DataField） ──
        from cndb.plugins.tables.services.core.ddl import drop_column

        ddl_ok: list[DataField] = []  # 记录 DDL 成功的字段，失败时逆向清理
        try:
            for f in fields_to_create:
                add_column(self.engine, self.table, f)
                ddl_ok.append(f)
        except Exception:
            # 逆向清理已成功的 DDL 列
            for f in reversed(ddl_ok):
                with contextlib.suppress(Exception):
                    drop_column(self.engine, self.table, f)
            # ORM rollback（此时 DataField 尚未 commit，rollback 有效）
            with contextlib.suppress(Exception):
                self.db.rollback()
            raise

        # 全部 DDL 成功 → 持久化 DataField 元数据
        self.db.commit()
        self.db.refresh(self.table)

    # ── 工具：link 业务键解析 ───────────────

    def _resolve_link_tokens(self, field: DataField, tokens: list[str]) -> list[int]:
        """RowValidator 回调：把 link 列的业务文本按匹配字段解析为目标行 id.

        link 字段配置了 display_field_id / match_field_id 时，导出文件里的业务文本
        经此解析回灌为目标行 id；未匹配到的文本抛 ValueError，由行级校验转为 error.
        """
        return resolve_link_tokens(self.engine, self.db, field, tokens)

    # ── 工具：预览样本字段 ────────────────────

    def _sample_fields(self, values: dict[str, Any], key_cols: set[str]) -> dict[str, Any]:
        """取前 5 个非 key、非空的字段做预览."""
        sample: dict[str, Any] = {}
        count = 0
        for k, v in values.items():
            if k in key_cols:
                continue
            if v is None or v == "":
                continue
            sample[k] = v if not isinstance(v, str) or len(v) <= 60 else v[:57] + "..."
            count += 1
            if count >= self.SAMPLE_FIELD_LIMIT:
                break
        return sample

    # ── 内部：解析 ──────────────────────────────

    def _parse(
        self,
        content: bytes | str,
        format: _Format,
        *,
        header_row: int | None = None,
    ) -> tuple[list[dict[str, Any]], list[str], HeaderDetection | None]:
        """把文件内容转为 (行列表, 文件列名, 表头识别结果)."""
        if format in ("csv", "tsv", "delimited"):
            return self._parse_csv(content, delimiter=None, header_row=header_row)
        if format == "json":
            rows, file_columns = self._parse_json(content)
            return rows, file_columns, None
        if format == "xlsx":
            return self._parse_xlsx_with_images(content, header_row=header_row)
        raise ValueError(f"不支持的格式: {format}")

    @staticmethod
    def _parse_csv(
        content: bytes | str,
        *,
        delimiter: str | None = None,
        header_row: int | None = None,
    ) -> tuple[list[dict[str, Any]], list[str], HeaderDetection | None]:
        """解析分隔符文本，自动 sniff 分隔符（逗号/分号/pipe/tab）并识别表头行."""
        if isinstance(content, bytes):
            text, _enc, _conf = decode_bytes_auto(content)
        else:
            text = content
        delim = delimiter or sniff_csv_delimiter(text)
        reader = csv.reader(io.StringIO(text), delimiter=delim)
        buffered: list[list[str]] = []
        for record in reader:
            if not any((field or "").strip() for field in record):
                continue
            buffered.append(record)
            if len(buffered) >= HEADER_SCAN_ROWS:
                break
        if not buffered:
            return [], [], None

        index, detection = _resolve_header_detection(buffered, header_row)
        file_columns = list(buffered[index])
        rows: list[dict[str, Any]] = []

        def _append(record: list[str]) -> None:
            # DictReader 语义：短行缺列补 None，超出表头的列丢弃
            rows.append({key: (record[i] if i < len(record) else None) for i, key in enumerate(file_columns)})

        for record in buffered[index + 1 :]:
            _append(record)
        for record in reader:
            if not any((field or "").strip() for field in record):
                continue
            _append(record)
        return rows, file_columns, detection

    @staticmethod
    def _parse_json(content: bytes | str) -> tuple[list[dict[str, Any]], list[str]]:
        if isinstance(content, bytes):
            text, _enc, _conf = decode_bytes_auto(content)
        else:
            text = content
        data = json.loads(text)
        if not isinstance(data, list):
            raise ValueError("JSON 必须是对象数组")
        file_columns: list[str] = []
        seen: set[str] = set()
        for item in data:
            if isinstance(item, dict):
                for k in item:
                    if k not in seen:
                        seen.add(k)
                        file_columns.append(k)
        return [r for r in data if isinstance(r, dict)], file_columns

    @staticmethod
    def _parse_xlsx(
        content: bytes | str,
        *,
        header_row: int | None = None,
    ) -> tuple[list[dict[str, Any]], list[str], HeaderDetection | None]:
        from cndb.plugins.tables.services.transfer import _check_xlsx_row_overflow, _validate_xlsx_header
        from cndb.plugins.tables.services.transfer.xlsx_rows import read_xlsx_rows

        raw = content if isinstance(content, bytes) else content.encode()
        # 有界流式读取：WPS 导出的文件常声明到 1048576 行（仅样式），
        # 旧写法 list(iter_rows()) 会把百万空行物化 → 进度卡 5% 且无报错（甚至 OOM）。
        stream = read_xlsx_rows(raw)
        buffered: list[tuple[int, tuple[Any, ...]]] = []
        for item in stream:
            buffered.append(item)
            if len(buffered) >= HEADER_SCAN_ROWS:
                break
        if not buffered:
            return [], [], None

        index, detection = _resolve_header_detection([list(values) for _sheet_row, values in buffered], header_row)
        file_columns = [str(c) if c is not None else "" for c in buffered[index][1]]
        # 表头空列名/重复列名明确报错（与 transfer XLSX 守卫同语义）
        _validate_xlsx_header(file_columns)
        rows: list[dict[str, Any]] = []

        def _append(sheet_row: int, values: tuple[Any, ...]) -> None:
            nonlocal file_columns
            # 与旧实现一致：更宽的数据行会让表头出现"缺失列" → 空列名守卫报错
            if len(values) > len(file_columns):
                file_columns = [*file_columns, *([""] * (len(values) - len(file_columns)))]
                _validate_xlsx_header(file_columns)
            _check_xlsx_row_overflow(values, sheet_row, len(file_columns))
            # 长数字保护：对每个单元格值做精度保护转换
            rows.append({k: _coerce_long_numeric_to_text(v) for k, v in zip(file_columns, values, strict=False)})

        for sheet_row, values in buffered[index + 1 :]:
            _append(sheet_row, values)
        for sheet_row, values in stream:
            _append(sheet_row, values)
        return rows, file_columns, detection

    def _parse_xlsx_with_images(
        self,
        content: bytes | str,
        *,
        header_row: int | None = None,
    ) -> tuple[list[dict[str, Any]], list[str], HeaderDetection | None]:
        """解析 XLSX 并把 WPS 单元格图片落盘到目标表所属工作区.

        Importer 的 execute(analysis=...) 复用 analyze 阶段解析出的行值，
        因此图片必须在解析阶段（analyze）就落盘拿到真实 file_key。
        """
        from cndb.plugins.tables.services.transfer.wps_images import (
            make_displimg_resolver,
            make_workspace_image_saver,
            match_displimg_formula,
        )

        raw = content if isinstance(content, bytes) else content.encode()
        resolve_image = make_displimg_resolver(raw, make_workspace_image_saver(self.table.workspace_id))
        rows, file_columns, detection = self._parse_xlsx(raw, header_row=header_row)
        if not rows:
            return rows, file_columns, detection
        for row in rows:
            for key, val in list(row.items()):
                displimg_id = match_displimg_formula(val)
                if displimg_id is not None:
                    row[key] = resolve_image(displimg_id)
        return rows, file_columns, detection

    @staticmethod
    def _collect_columns(rows: list[dict[str, Any]]) -> list[str]:
        seen: list[str] = []
        for r in rows:
            for k in r:
                if k not in seen:
                    seen.append(k)
        return seen

    def _resolve_original_rows(
        self,
        content: bytes | str | None,
        fmt: _Format | None,
        rows: list[dict[str, Any]] | None,
        analysis: ImportAnalysisResult,
        *,
        header_row: int | None = None,
    ) -> list[dict[str, Any]]:
        """在 execute 清洗分支里拿到"原始未解析前"的 rows.

        优先级：直接传的 rows > content + format 重新解析 > 从 analysis.results 反推.
        最后一个兜底是 analysis.results 里每个 ValidationResult.values，
        这些值经过 RowValidator 可能被类型转换过，但总比空好。
        """
        if rows is not None:
            return rows
        if content is not None and fmt is not None:
            return self._parse(content, fmt, header_row=header_row)[0]
        # 兜底：从 analysis.results 反推
        return [r.values for r in analysis.results]


def guess_format_from_content(content: bytes | str) -> _Format:
    """从内容推断格式（按内容特征而非文件名）."""
    if isinstance(content, bytes):
        text, enc, _conf = decode_bytes_auto(content)
        # 如果兜底编码是 latin-1，说明原始字节无法被任何文本编码解码，
        # 很可能是二进制（xlsx / 图片等），返回 xlsx 让调用方尝试 openpyxl 解析
        if enc == "latin-1":
            return "xlsx"
    else:
        text = content
    stripped = text.strip()
    if stripped.startswith("{") or stripped.startswith("["):
        try:
            json.loads(stripped[:2048])
            return "json"
        except Exception:
            logger.debug("JSON 格式探测失败，继续其他格式判断", exc_info=True)
    # 快速检查：是否包含制表符 — 若是优先判为 tsv
    first_line = stripped.splitlines()[0] if stripped.splitlines() else ""
    if "\t" in first_line and "," not in first_line and ";" not in first_line:
        return "tsv"
    if "," in first_line or ";" in first_line or "|" in first_line:
        return "csv"
    return "csv"  # 默认兜底


__all__ = [
    "ImportAnalysisResult",
    "ImportExecuteResult",
    "Importer",
    "guess_format_from_content",
]
