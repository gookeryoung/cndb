"""行号列（序号列）识别 —— 导入数据表时避免与视图合成序号列重复.

**问题**：表格视图最左侧固定渲染一个合成「序号」列（`__row_index__`，按当前
分页 offset 续号，见 ``frontend/src/pages/grid/cells/buildColumns.tsx``）。很多
Excel/CSV 文件自带一列「序号」，导入后两者并排出现：既重复，又互相矛盾
（合成列随分页 / 筛选变化，文件里的序号是外部口径）。

**本模块的做法**：判定必须 **名称 + 值序列** 双条件，宁少跳不误杀：

* 名称命中 :data:`ROW_INDEX_NAMES` 白名单且值是「从 1 起、步长 1、无重复的
  整数序列」（≥ :data:`MIN_SEQUENCE_ROWS` 行、非空率 ≥ :data:`MIN_FILL_RATIO`）
  → ``reason="name+sequence"``，调用方默认跳过该列；
* 只有名称命中、值不连续（如 ``A01/A02``、业务编号）→ 不标记；
* 只有值恰好 1..N、名称未命中 → ``reason="sequence"`` 且 ``confidence`` 封顶
  :data:`NAME_MISSING_CONFIDENCE`，调用方只提示、不默认跳过。

**单一入口**：:func:`detect_row_index_columns`。新建表导入
（``routers/import_csv.py``）与已有表导入（``importing.importer``）都必须复用它，
避免两套判定口径漂移（同 ADR 0018 对 ``detect_header_row`` 的约束）。

**名称白名单的唯一真相源是本模块的** :data:`ROW_INDEX_NAMES`；前端
``frontend/src/pages/grid/cells/rowIndexColumn.ts`` 的副本必须逐项一致，
由 ``tests/test_import_row_index_column.py`` 解析两侧源码断言，任一侧改动未同步即红。
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

#: 行号列名称白名单（唯一真相源；前端副本见 rowIndexColumn.ts）
ROW_INDEX_NAMES: tuple[str, ...] = (
    "序号",
    "行号",
    "序",
    "编号",
    "no.",
    "no",
    "number",
    "#",
)

#: 参与判定扫描的最大数据行数（只看文件头部，避免大文件全量物化）
SCAN_ROWS = 200
#: 判定为连续序号所需的最小数据行数
MIN_SEQUENCE_ROWS = 3
#: 判定为连续序号所需的最小非空率
MIN_FILL_RATIO = 0.9
#: 名称未命中、仅值序列像序号时的置信度上限（只提示，不默认跳过）
NAME_MISSING_CONFIDENCE = 0.6
#: 名称 + 序列双命中时的置信度
STRONG_CONFIDENCE = 0.9


@dataclass(frozen=True)
class RowIndexColumn:
    """单个疑似行号列."""

    name: str
    """源列名（文件表头）."""
    reason: str
    """命中理由：``name+sequence`` / ``sequence``."""
    confidence: float
    """置信度（0~1）."""
    sample_count: int = 0
    """参与判定的数据行数."""

    @property
    def default_skip(self) -> bool:
        """是否建议导入时默认跳过（只有双条件命中才建议跳过）."""
        return self.reason == "name+sequence"

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "reason": self.reason,
            "confidence": round(self.confidence, 4),
            "sample_count": self.sample_count,
            "default_skip": self.default_skip,
        }


@dataclass(frozen=True)
class _SequenceVerdict:
    """某列的值序列判定结果."""

    is_sequence: bool
    sample_count: int = 0
    non_null: int = 0


def normalize_name(name: Any) -> str:
    """列名归一：去空白 / 全角空格 / 末尾冒号，转小写."""
    text = str(name or "")
    for ch in (" ", "\u3000", "\t"):
        text = text.replace(ch, "")
    return text.rstrip(":：").strip().lower()


def is_row_index_name(name: Any) -> bool:
    """列名是否命中行号列白名单（只做名称判定，不看值）."""
    return normalize_name(name) in ROW_INDEX_NAMES


def _as_int(value: Any) -> int | None:
    """把单元格转成整数；`1`、`1.0`、`"1"`、`" 1 "` 都算，其余返回 None."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value) if value.is_integer() else None
    text = str(value).strip()
    if not text:
        return None
    try:
        num = float(text)
    except ValueError:
        return None
    return int(num) if num.is_integer() else None


def _judge_sequence(values: Sequence[Any]) -> _SequenceVerdict:
    """判定值序列是否为「从 1 起、步长 1、无重复」的连续整数."""
    sample = list(values)[:SCAN_ROWS]
    if not sample:
        return _SequenceVerdict(is_sequence=False)
    non_null = [v for v in sample if v is not None and str(v).strip() != ""]
    if len(non_null) < MIN_SEQUENCE_ROWS:
        return _SequenceVerdict(is_sequence=False, sample_count=len(sample), non_null=len(non_null))
    if len(non_null) / len(sample) < MIN_FILL_RATIO:
        return _SequenceVerdict(is_sequence=False, sample_count=len(sample), non_null=len(non_null))
    ints: list[int] = []
    for v in non_null:
        iv = _as_int(v)
        if iv is None:
            return _SequenceVerdict(is_sequence=False, sample_count=len(sample), non_null=len(non_null))
        ints.append(iv)
    expected = list(range(ints[0], ints[0] + len(ints)))
    if ints != expected:
        return _SequenceVerdict(is_sequence=False, sample_count=len(sample), non_null=len(non_null))
    return _SequenceVerdict(is_sequence=True, sample_count=len(sample), non_null=len(non_null))


def detect_row_index_columns(
    headers: Sequence[str],
    rows: Sequence[Mapping[str, Any]],
    *,
    unknown_headers: Sequence[str] = (),
) -> list[RowIndexColumn]:
    """识别文件里的行号列（序号列）.

    Args:
        headers: 文件表头列名（顺序即列顺序）。
        rows: 已解析的数据行（dict：列名 → 值）；只读前 :data:`SCAN_ROWS` 行。
        unknown_headers: 名称不在 ``headers`` 里、但实际出现在数据行里的列名
            （已有表导入的 ``file_columns`` 与表头可能不一致时补充）。

    Returns:
        命中的列（按 ``headers`` 顺序）；无命中返回空列表。调用方按
        :attr:`RowIndexColumn.default_skip` 决定是否默认跳过。
    """
    names: list[str] = []
    for name in list(headers) + list(unknown_headers):
        text = str(name or "")
        if text and text not in names:
            names.append(text)
    if not names or not rows:
        return []

    found: list[RowIndexColumn] = []
    for name in names:
        values = [row.get(name) for row in list(rows)[:SCAN_ROWS]]
        verdict = _judge_sequence(values)
        if not verdict.is_sequence:
            continue
        named = is_row_index_name(name)
        found.append(
            RowIndexColumn(
                name=name,
                reason="name+sequence" if named else "sequence",
                confidence=STRONG_CONFIDENCE if named else NAME_MISSING_CONFIDENCE,
                sample_count=verdict.sample_count,
            )
        )
    return found


def detect_from_rows(
    rows: Sequence[Mapping[str, Any]],
    *,
    headers: Sequence[str] = (),
) -> list[RowIndexColumn]:
    """:func:`detect_row_index_columns` 的便利包装：列名按首行键顺序 + 补充表头."""
    if not rows:
        return list(detect_row_index_columns(headers, rows))
    seen: list[str] = []
    for row in rows[:SCAN_ROWS]:
        for key in row:
            if key not in seen:
                seen.append(key)
    return detect_row_index_columns(list(headers), rows, unknown_headers=seen)


__all__ = [
    "NAME_MISSING_CONFIDENCE",
    "ROW_INDEX_NAMES",
    "RowIndexColumn",
    "detect_from_rows",
    "detect_row_index_columns",
    "is_row_index_name",
    "normalize_name",
]
