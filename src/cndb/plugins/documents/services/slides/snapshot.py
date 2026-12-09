"""演示文稿导出时的数据冻结（ADR 0254 C9 / H121）—— 数据面**必须守住**的地方.

导出不是「把 deck JSON 抄一遍」：``tableRef`` / ``chartRef`` 在导出瞬间要按
**导出者**的权限取数并冻结成静态快照，否则会出现最恶劣的一类泄漏——创建者能把
自己看得到、而分享对象看不到的表 / 图表，塞进一个可自由转发的 PPTX 里。

三条硬口径：

1. **按导出者取数**（H59 / H64 同源）：解析器由 ``make_table_resolver(db, wid, user)``
   构造，``user`` 必须是**发起导出的那个人**；禁止回退创建者权限。
2. **fail-closed**：无权 / 已删 / 已失效 → 落占位说明 + 记 ``degraded``，
   **绝不**降级成「空表」「零行」这类看起来正常的产物（那比报错更危险）。
3. **冻结后无活引用**：产物里只有行快照与 PNG 字节，不存在指向表的活链接。

本模块只做**数据获取与替换**，不做排版（几何仍由前端 LayoutTree 决定，H119）。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from cndb.plugins.documents.services.export.table_refs import (
    ResolvedTable,
    TableRefSpec,
    TableResolver,
)

if TYPE_CHECKING:
    pass

#: 单表最多冻结多少行（超出截断并在快照里标注，避免产物爆体积）
MAX_SNAPSHOT_ROWS = 60
#: 单表最多冻结多少列
MAX_SNAPSHOT_COLS = 12


@dataclass
class TableSnapshot:
    """冻结后的表格快照：只有表头 + 行数据，没有任何活引用."""

    table_id: int
    caption: str
    header: list[str]
    rows: list[list[str]]
    truncated: bool = False
    error: str | None = None


@dataclass
class ChartSnapshot:
    """冻结后的图表截图：直接是 PNG 字节（导出端只负责贴图）."""

    png: bytes | None = None
    title: str = ""
    error: str | None = None


@dataclass
class FrozenPayloads:
    """一次导出的冻结结果：``blockId → 快照``，以及累计的降级原因."""

    tables: dict[str, TableSnapshot] = field(default_factory=dict)
    charts: dict[str, ChartSnapshot] = field(default_factory=dict)
    degraded: list[str] = field(default_factory=list)

    def has_any(self) -> bool:
        return bool(self.tables or self.charts)


def _cell_text(value: object) -> str:
    """单元格值 → 纯文本（导出端不解释类型，只保证可读）."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "是" if value else "否"
    if isinstance(value, (int, float)):
        # 避免 1.0 这类浮点尾巴影响观感
        return f"{value:g}" if isinstance(value, float) else str(value)
    if isinstance(value, (list, tuple)):
        return "、".join(_cell_text(item) for item in value)
    if isinstance(value, dict):
        return str(value.get("label") or value.get("name") or value.get("value") or "")
    return str(value)


def _snapshot_of(resolved: ResolvedTable, table_id: int) -> TableSnapshot:
    """``ResolvedTable`` → 冻结快照（截断到上限并标注）."""
    if resolved.error:
        # fail-closed：错误原样带出，调用方据此写 degraded（H121）
        return TableSnapshot(
            table_id=table_id,
            caption=resolved.table_name or "数据表",
            header=[],
            rows=[],
            error=resolved.error,
        )
    header = [_cell_text(col) for col in (resolved.header or [])][:MAX_SNAPSHOT_COLS]
    raw_rows = resolved.rows or []
    truncated = bool(resolved.truncated) or len(raw_rows) > MAX_SNAPSHOT_ROWS
    rows = [[_cell_text(cell) for cell in (row or [])][:MAX_SNAPSHOT_COLS] for row in raw_rows[:MAX_SNAPSHOT_ROWS]]
    return TableSnapshot(
        table_id=table_id,
        caption=resolved.caption or resolved.table_name or "数据表",
        header=header,
        rows=rows,
        truncated=truncated,
    )


def _chart_png(chart: Any) -> bytes | None:
    """图表定义 → PNG（复用既有 ``charts`` 渲染通道与光栅端，不新写绘制）."""
    from cndb.plugins.documents.services import charts
    from cndb.plugins.documents.services.charts.inline import InlineChartBlock
    from cndb.plugins.documents.services.charts.raster import to_png

    if not isinstance(chart, dict):
        return None
    block = InlineChartBlock(
        source="",
        template_key=str(chart.get("template") or chart.get("template_key") or ""),
        title=str(chart.get("title") or ""),
        config=chart.get("config") if isinstance(chart.get("config"), dict) else {},
    )
    try:
        document = charts.render_chart(block.template_key, block.config)
    except Exception:
        # 模板下线 / 配置非法：调用方按 fail-closed 落占位（I6：降级必报）
        return None
    try:
        return to_png(document, scale=2)
    except Exception:
        return None


def freeze_payloads(
    layout_tree: dict[str, Any],
    tables: TableResolver | None,
    *,
    workspace_id: int,
    user_id: int,
) -> FrozenPayloads:
    """按 ``layout_tree`` 里的引用块冻结数据（C9 / H121）.

    ``tables`` 必须是**导出者**权限构造的解析器（``make_table_resolver(db, wid, user)``）；
    传 ``None`` 表示调用方没有数据面上下文，此时所有 ``tableRef`` 一律 fail-closed。
    ``workspace_id`` / ``user_id`` 只用于降级原因里的可追溯信息，不参与取数。
    """
    del workspace_id, user_id  # 仅用于日志可追溯；取数权限已由 tables 解析器固化
    frozen = FrozenPayloads()
    if not isinstance(layout_tree, dict):
        return frozen

    for page in layout_tree.get("slides") or []:
        if not isinstance(page, dict):
            continue
        for element in page.get("elements") or []:
            if not isinstance(element, dict):
                continue
            kind = element.get("kind")
            block_id = str(element.get("blockId") or "")
            payload = element.get("payload")
            if not block_id or not isinstance(payload, dict):
                continue

            if kind == "table":
                table_id = payload.get("tableId")
                if not isinstance(table_id, int):
                    frozen.degraded.append("slides:table-invalid-ref")
                    frozen.tables[block_id] = TableSnapshot(
                        table_id=0,
                        caption="数据表",
                        header=[],
                        rows=[],
                        error="引用缺少表 id",
                    )
                    continue
                if tables is None:
                    frozen.degraded.append("slides:table-no-context")
                    frozen.tables[block_id] = TableSnapshot(
                        table_id=table_id,
                        caption="数据表",
                        header=[],
                        rows=[],
                        error="导出上下文缺少数据解析器",
                    )
                    continue
                resolved = tables(TableRefSpec(table_id=table_id))
                snapshot = _snapshot_of(resolved, table_id)
                if snapshot.error:
                    # 无权 / 已删 / 已失效：一律 fail-closed 并记原因（H121）
                    frozen.degraded.append(f"slides:table-unavailable:{table_id}")
                frozen.tables[block_id] = snapshot

            elif kind == "chart":
                png = _chart_png(payload.get("chart"))
                title = ""
                if isinstance(payload.get("chart"), dict):
                    title = str(payload["chart"].get("title") or "")
                if png is None:
                    frozen.degraded.append("slides:chart-unavailable")
                    frozen.charts[block_id] = ChartSnapshot(title=title, error="图表无法渲染")
                else:
                    frozen.charts[block_id] = ChartSnapshot(png=png, title=title)

    return frozen


def apply_snapshots(
    layout_tree: dict[str, Any],
    frozen: FrozenPayloads,
) -> dict[str, Any]:
    """把冻结结果写回 LayoutTree 的 ``payload``（产物内从此没有活引用）.

    只改 ``payload``，**不动 frame / 字号 / 颜色**（几何是前端权威，H119）。
    """
    if not frozen.has_any():
        return layout_tree
    import copy

    tree = copy.deepcopy(layout_tree)
    for page in tree.get("slides") or []:
        if not isinstance(page, dict):
            continue
        for element in page.get("elements") or []:
            if not isinstance(element, dict):
                continue
            block_id = str(element.get("blockId") or "")
            table = frozen.tables.get(block_id)
            if table is not None:
                element["payload"] = {
                    "caption": table.caption,
                    "header": table.header,
                    "rows": table.rows,
                    "truncated": table.truncated,
                    "error": table.error,
                }
            chart = frozen.charts.get(block_id)
            if chart is not None:
                element["payload"] = {
                    "title": chart.title,
                    # 字节不进 JSON：导出端（pptx / pdf）按 blockId 再取一次
                    "hasImage": chart.png is not None,
                    "error": chart.error,
                }
    return tree


__all__ = [
    "MAX_SNAPSHOT_COLS",
    "MAX_SNAPSHOT_ROWS",
    "ChartSnapshot",
    "FrozenPayloads",
    "TableSnapshot",
    "apply_snapshots",
    "freeze_payloads",
]
