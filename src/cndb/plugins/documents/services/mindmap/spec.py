"""思维导图多类别画法：判定入口与常量（ADR 0256 P0 / I2 / I4）.

本模块是「类别指令行 → 画法」的**唯一** Python 入口，与前端
``components/Document/mindmapLayout.ts`` 逐条对应：

- 常量表逐值相同（字号宽度表、间距、上限）；
- 容错口径相同：取第一条合法指令行，未知 id 视为不存在，未知 ``dir`` 回落 ``lr``，
  非 ``logic`` 类别的 ``dir`` 丢弃；
- 未知 / 畸形取值**静默回落** ``mindmap``，不报错、不改正文（I2）。

布局算法在 :mod:`layout`，两侧由同一批 golden fixtures 对拍（容差 0）。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

# ── 类别与方向 ──────────────────────────────────────────

KIND_MINDMAP = "mindmap"
KIND_BALANCED = "balanced"
KIND_LOGIC = "logic"
KIND_ORGCHART = "orgchart"
KIND_TREE = "tree"
KIND_BRACE = "brace"
KIND_FISHBONE = "fishbone"

KINDS: tuple[str, ...] = (
    KIND_MINDMAP,
    KIND_BALANCED,
    KIND_LOGIC,
    KIND_ORGCHART,
    KIND_TREE,
    KIND_BRACE,
    KIND_FISHBONE,
)

DIRECTIONS: tuple[str, ...] = ("lr", "td", "rl", "bu")
DEFAULT_LOGIC_DIR = "lr"

#: 类别 → 中文名（与 TS `MINDMAP_KIND_LABELS` 同值）
KIND_LABELS: dict[str, str] = {
    KIND_MINDMAP: "思维导图",
    KIND_BALANCED: "平衡图",
    KIND_LOGIC: "逻辑图",
    KIND_ORGCHART: "组织结构图",
    KIND_TREE: "树状图",
    KIND_BRACE: "括号图",
    KIND_FISHBONE: "鱼骨图",
}

# ── 几何常量（与 TS 同值；改名必须同步两侧） ──────────────

FULL_WIDTH_PX = 13
HALF_WIDTH_PX = 7
NODE_MIN_W = 96
NODE_MAX_W = 240
NODE_PADDING_X = 24
NODE_BASE_H = 20
NODE_LINE_H = 18
LINE_MAX_FULL_WIDTH = 12
LINE_MAX = 2
SIBLING_GAP = 24
LAYER_GAP = 64
ROOT_GAP = 72
BALANCED_GROUP_GAP = 48
FISHBONE_RIB = 120
FISHBONE_ANGLE_DEG = 60
FISHBONE_CHILD_GAP = 20
FISHBONE_MAX_RIBS = 6
LIMIT_NODES = 300
LIMIT_DEPTH = 6

#: 单行像素上限（12 个全角）
LINE_LIMIT_PX = LINE_MAX_FULL_WIDTH * FULL_WIDTH_PX

_DIRECTIVE_RE = re.compile(r"^\s*%%\s*cndb:type=([\w-]+)(?:\s+dir=([\w-]+))?\s*$")


@dataclass(frozen=True)
class MindmapStyle:
    """解析后的画法：``dir`` 只在 ``logic`` 下有值."""

    kind: str = KIND_MINDMAP
    dir: str | None = None


def round_half_up(value: float) -> int:
    """取整口径（I4）：``floor(x + 0.5)``.

    与 TS ``roundHalfUp`` 逐值一致。**禁止**用内置 ``round()``：它按银行家舍入，
    对 ``.5`` 的处理与 JS / 本口径都不同，会让两侧对拍出现 1px 漂移。
    """

    return int(value + 0.5) if value >= 0 else -int(-value + 0.5)


def resolve_mindmap_style(code: str | None) -> MindmapStyle:
    """围栏正文 → 画法（I2 唯一入口）."""

    if not code:
        return MindmapStyle()
    for line in code.split("\n"):
        match = _DIRECTIVE_RE.match(line)
        if not match:
            continue
        kind = match.group(1).lower()
        if kind not in KINDS:
            # 未知 id：不是合法指令行，继续找（不报错）
            continue
        if kind != KIND_LOGIC:
            return MindmapStyle(kind=kind, dir=None)
        direction = (match.group(2) or "").lower()
        return MindmapStyle(kind=kind, dir=direction if direction in DIRECTIONS else DEFAULT_LOGIC_DIR)
    return MindmapStyle()


def char_width(ch: str) -> int:
    """单字符宽度：全角 13 / 半角 7（与 TS ``charWidth`` 逐值一致）."""

    code = ord(ch[0]) if ch else 0
    if (
        0x1100 <= code <= 0x115F
        or 0x2E80 <= code <= 0xA4CF
        or 0xAC00 <= code <= 0xD7A3
        or 0xF900 <= code <= 0xFAFF
        or 0xFE30 <= code <= 0xFE6F
        or 0xFF00 <= code <= 0xFF60
        or 0xFFE0 <= code <= 0xFFE6
        or 0x1F300 <= code <= 0x1F64F
        or 0x1F900 <= code <= 0x1F9FF
    ):
        return FULL_WIDTH_PX
    return HALF_WIDTH_PX


def text_width(text: str) -> int:
    """字符串像素宽度（逐字符累加）."""

    return sum(char_width(ch) for ch in text)


def wrap_text(text: str) -> list[str]:
    """按宽度切行，最多 ``LINE_MAX`` 行，超出以「…」截断（与 TS ``wrapText`` 同口径）."""

    lines: list[str] = []
    current = ""
    width = 0
    for ch in text:
        w = char_width(ch)
        if width + w > LINE_LIMIT_PX and current:
            lines.append(current)
            current = ""
            width = 0
        current += ch
        width += w
    lines.append(current)
    if len(lines) <= LINE_MAX:
        return lines
    kept = lines[:LINE_MAX]
    last = kept[LINE_MAX - 1]
    while last and text_width(last) + char_width("…") > LINE_LIMIT_PX:
        last = last[:-1]
    kept[LINE_MAX - 1] = last + "…"
    return kept


def measure_node(text: str) -> tuple[int, int, list[str]]:
    """节点盒子 ``(w, h, lines)``：w 夹取 ``[96, 240]``，h = 20 + 18 × 行数."""

    lines = wrap_text(text)
    widest = max((text_width(line) for line in lines), default=0)
    width = min(NODE_MAX_W, max(NODE_MIN_W, widest + NODE_PADDING_X))
    height = NODE_BASE_H + NODE_LINE_H * len(lines)
    return width, height, lines


@dataclass
class MindNode:
    """布局输入节点：只保留画法需要的字段（文本与子节点）."""

    id: str
    text: str = ""
    children: list[MindNode] | None = None

    def __post_init__(self) -> None:
        if self.children is None:
            self.children = []


def stat_tree(roots: list[MindNode]) -> tuple[int, int]:
    """``(节点数, 最大深度)``（降级判定用）."""

    count = 0
    depth = 0
    stack = [(node, 0) for node in roots]
    while stack:
        node, current = stack.pop()
        count += 1
        depth = max(depth, current)
        stack.extend((child, current + 1) for child in node.children or [])
    return count, depth


def mind_node_from_dict(payload: dict[str, Any], node_id: str = "0") -> MindNode:
    """fixture / 解析结果的 dict → :class:`MindNode`（id 按路径生成，与 TS 同规则）."""

    children = [
        mind_node_from_dict(child, f"{node_id}.{index}") for index, child in enumerate(payload.get("children") or [])
    ]
    return MindNode(id=node_id, text=str(payload.get("text") or ""), children=children)
