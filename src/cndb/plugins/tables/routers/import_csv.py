"""通用文件导入建表路由 — 工作区级别端点.

支持格式：CSV / TSV / JSON / XLSX（根据文件扩展名或内容自动识别）.

提供四个端点：
- POST /{workspace_id}/import-file/analyze    — 纯分析（multipart 上传文件，不写数据库）
- POST /{workspace_id}/import-file            — 分析 + 建表 + 导入数据（multipart）
- POST /{workspace_id}/import-csv/analyze     — 旧端点兼容（JSON body 传 csv_text）
- POST /{workspace_id}/import-csv             — 旧端点兼容（JSON body 传 csv_text）
"""

from __future__ import annotations

import json as _json
from typing import Annotated, Any, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from cndb.api.deps import get_current_user
from cndb.core.database import get_db
from cndb.plugins.accounts.models import User
from cndb.plugins.tables.services.core.access import check_workspace_permission
from cndb.plugins.tables.services.transfer import (
    analyze_csv_columns,
    analyze_file_columns_with_detection,
    create_table_from_csv,
    create_table_from_file_with_detection,
    detect_from_rows,
    parse_file_to_rows_with_detection,
)
from cndb.plugins.workspaces.models import Workspace, WorkspaceRole

# 新通用路由 prefix —— 主入口
router = APIRouter(prefix="/{workspace_id}", tags=["import-file"])

# 旧路由 prefix 别名 —— 为向后兼容保留，在 tables 插件注册时挂载为 import-csv
compat_router = APIRouter(prefix="/{workspace_id}", tags=["import-csv"])


def _check_workspace_permission(
    workspace_id: int,
    user: User,
    db: Session,
    min_role: WorkspaceRole,
) -> Workspace:
    """委托 services 层共享实现（历史签名保留，调用点无需改动）."""
    return check_workspace_permission(db, workspace_id, user, min_role)


def _guess_table_name(filename: str) -> str:
    """从文件名推断表名：去扩展名 + 保留主名."""
    from pathlib import Path

    name = Path(filename).stem
    return name or "导入数据表"


# ── 通用 multipart 端点（新） ─────────────────────


@router.post("/import-file/analyze")
async def import_file_analyze(
    workspace_id: int,
    file: Annotated[UploadFile, File(..., description="上传的数据文件（csv/tsv/json/xlsx）")],
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    header_row: Annotated[int | None, Form(description="表头行号（1 基）；留空则自动识别")] = None,
) -> dict[str, Any]:
    """上传文件 + 分析列类型（不写库）.

    格式自动识别：优先用文件名扩展名，退化到内容特征.

    额外返回 sample_rows（前 50 行）供前端渲染"典型数据 + 实时转换预览".
    性能：文件只解析一次，列分析与样本预览共用同一份行数据；
    样本仅截取前 50 行（样本只需体现部分典型值），不做第二次全量解析。
    """
    _check_workspace_permission(workspace_id, current_user, db, WorkspaceRole.VIEWER)

    filename = file.filename or ""
    try:
        content = await file.read()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"读取文件失败: {exc}") from exc

    if not content:
        raise HTTPException(status_code=400, detail="文件为空")

    # 先快速判断是否拒绝的格式（旧版 .xls — openpyxl 无法解析 BIFF 格式）
    if filename.lower().endswith(".xls"):
        raise HTTPException(status_code=400, detail="不支持旧版 .xls 格式，请在 Excel 中另存为 .xlsx")

    # 解析一次：列分析（全量，保证 total_rows / 空值率精确）与样本预览共用
    # 全量解析为重 CPU 操作，放线程池避免阻塞事件循环
    try:
        rows, file_cols, actual_fmt, header_detection = await run_in_threadpool(
            parse_file_to_rows_with_detection,
            content,
            filename=filename,
            header_row=header_row,
        )
    except ValueError as exc:
        # 文件结构守卫（XLSX 空列名/重复列名、JSON 非数组、无法识别格式等）→ 400
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    try:
        # 把已解析出的表头列名一并传入：只有表头（0 数据行）时列定义就来自它
        columns, total_rows, _, _detection = await run_in_threadpool(
            analyze_file_columns_with_detection,
            rows=rows,
            file_columns=file_cols,
            format=actual_fmt,
        )
    except ValueError as exc:
        # CSV 结构守卫（空列名/重复列名/行值溢出）等客户端输入缺陷 → 400
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    valid_cols = [c for c in columns if c["name"].strip()]
    if not valid_cols:
        raise HTTPException(status_code=400, detail="文件没有有效列名")

    # 行号列（序号）识别：视图本身就有合成序号列，重复导入会并排出现两列
    # （判定单入口：transfer/row_index_column.py，需求 0263）
    row_index_columns = detect_from_rows(rows, headers=[c["name"] for c in valid_cols])

    # 样本截断：仅取前 50 行作为"典型数据 + 实时转换预览"
    SAMPLE_ROWS_LIMIT = 50
    sample_rows_preview: list[dict[str, Any]] = rows[:SAMPLE_ROWS_LIMIT]

    return {
        "columns": columns,
        "total_rows": total_rows,
        "format": actual_fmt,
        "filename": filename,
        "sample_rows": sample_rows_preview,
        "header_detection": header_detection.to_dict() if header_detection else None,
        "header_row": header_detection.row if header_detection else None,
        # 需要「导入时默认跳过」的列（行号列；名称 + 值序列双命中）—— 前端默认勾掉，可一键改回
        "skip_columns": [c.name for c in row_index_columns if c.default_skip],
        "row_index_columns": [c.to_dict() for c in row_index_columns],
    }


@router.post("/import-file")
async def import_file_create_table(
    workspace_id: int,
    file: Annotated[UploadFile, File(..., description="上传的数据文件（csv/tsv/json/xlsx）")],
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    table_name: Optional[str] = Form(default=None, description="新建表名 — 留空则用文件名"),
    column_overrides: Optional[str] = Form(
        default=None,
        description="前端回传的字段类型覆盖映射（JSON 字符串），"
        '格式 {"列名": {"field_type": "select", "options": [...]}}',
    ),
    header_row: Optional[int] = Form(default=None, description="表头行号（1 基）；留空则自动识别"),
    skip_columns: Optional[str] = Form(
        default=None,
        description='不导入的源列名（JSON 数组，如 ["序号"]）；由 analyze 的 skip_columns 回传',
    ),
) -> dict[str, Any]:
    """上传文件 + 自动建表 + 导入数据（通用入口）."""
    _check_workspace_permission(workspace_id, current_user, db, WorkspaceRole.EDITOR)

    filename = file.filename or ""
    try:
        content = await file.read()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"读取文件失败: {exc}") from exc

    if not content:
        raise HTTPException(status_code=400, detail="文件为空")

    # 判断是否拒绝的格式（旧版 .xls）
    if filename.lower().endswith(".xls"):
        raise HTTPException(status_code=400, detail="不支持旧版 .xls 格式，请在 Excel 中另存为 .xlsx")

    name = table_name or _guess_table_name(filename)
    if not name.strip():
        raise HTTPException(status_code=400, detail="表名不能为空")

    # 解析 column_overrides（可选）
    overrides: dict[str, dict[str, Any]] | None = None
    if column_overrides:
        try:
            parsed = _json.loads(column_overrides)
            if isinstance(parsed, dict):
                overrides = {k: v for k, v in parsed.items() if isinstance(v, dict)}
        except _json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail=f"column_overrides JSON 格式错误: {exc}") from exc

    # 解析 skip_columns（可选）—— 行号列默认不导入，前端可一键改回
    skipped: list[str] | None = None
    if skip_columns:
        try:
            parsed_skip = _json.loads(skip_columns)
        except _json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail=f"skip_columns JSON 格式错误: {exc}") from exc
        if not isinstance(parsed_skip, list):
            raise HTTPException(status_code=400, detail="skip_columns 必须是 JSON 数组")
        skipped = [str(x) for x in parsed_skip if str(x).strip()]

    try:
        engine = db.get_bind()
        # 解析 + DDL + 全量入库为重 CPU/IO 操作，放线程池避免阻塞事件循环
        dt, ids, columns, header_detection = await run_in_threadpool(
            create_table_from_file_with_detection,
            engine,
            db,
            workspace_id,
            name.strip(),
            content,
            filename=filename,
            owner_id=current_user.id,
            column_overrides=overrides,
            header_row=header_row,
            skip_columns=skipped,
        )
    except ValueError as exc:
        # CSV 结构守卫等客户端输入缺陷 → 400（区别于服务端故障的 500）
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"建表或导入失败: {exc}") from exc

    return {
        "table_id": dt.id,
        "table_name": dt.name,
        "imported_rows": len(ids),
        "field_count": len(dt.fields),
        "format": dt.name,  # 后端暂未持久化 format，占位
        "columns": columns,
        "header_detection": header_detection.to_dict() if header_detection else None,
        "header_row": header_detection.row if header_detection else None,
    }


# ── 旧 JSON body 端点（兼容保留） ──────────────────


class AnalyzeRequest(BaseModel):
    csv_text: str = Field(..., description="CSV 文本内容（含表头）")


class ImportRequest(BaseModel):
    table_name: str = Field(..., description="新建表的名称")
    csv_text: str = Field(..., description="CSV 文本内容（含表头）")
    skip_first_row: bool = Field(default=False, description="是否跳过第一行（作为数据）")


@compat_router.post("/import-csv/analyze")
def analyze_csv(
    workspace_id: int,
    payload: AnalyzeRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """纯分析 CSV 列类型，不写数据库（旧端点）."""
    _check_workspace_permission(workspace_id, current_user, db, WorkspaceRole.VIEWER)

    csv_text = payload.csv_text.strip()
    if not csv_text:
        raise HTTPException(status_code=400, detail="CSV 内容为空")

    # 跳过首行选项（旧兼容参数）
    text = csv_text
    skip_first = getattr(payload, "skip_first_row", False)
    if skip_first:
        lines = csv_text.splitlines(True)
        if len(lines) > 1:
            text = "".join(lines[1:])

    try:
        columns, total_rows = analyze_csv_columns(text)
    except ValueError as exc:
        # CSV 结构守卫（空列名/重复列名/行值溢出）→ 400
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    valid_cols = [c for c in columns if c["name"].strip()]
    if not valid_cols:
        raise HTTPException(status_code=400, detail="CSV 没有有效列名")

    return {"columns": columns, "total_rows": total_rows}


@compat_router.post("/import-csv")
def import_csv_create_table(
    workspace_id: int,
    payload: ImportRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """分析 CSV + 自动建表 + 导入数据（旧端点）."""
    _check_workspace_permission(workspace_id, current_user, db, WorkspaceRole.EDITOR)

    csv_text = payload.csv_text.strip()
    if not csv_text:
        raise HTTPException(status_code=400, detail="CSV 内容为空")

    try:
        columns, _total = analyze_csv_columns(csv_text)
    except ValueError as exc:
        # CSV 结构守卫 → 400
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    valid_cols = [c for c in columns if c["name"].strip()]
    if not valid_cols:
        raise HTTPException(status_code=400, detail="CSV 没有有效列名")

    try:
        engine = db.get_bind()
        dt, ids = create_table_from_csv(
            engine, db, workspace_id, payload.table_name, csv_text, owner_id=current_user.id
        )
    except ValueError as exc:
        # CSV 结构守卫等客户端输入缺陷 → 400（区别于服务端故障的 500）
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"建表或导入失败: {exc}") from exc

    return {
        "table_id": dt.id,
        "table_name": dt.name,
        "imported_rows": len(ids),
        "field_count": len(dt.fields),
    }


# 为了 re-export 给旧路由注册
__all__ = ["compat_router", "router"]
