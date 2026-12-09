"""演示文稿（slides）模板内置库（ADR 0254 C5 / D7）：代码常量，只读、不入库、不进备份.

与内容模板（ADR 0185）/ 白板模板（ADR 0203 P3）/ 流程图模板（ADR 0215）同一范式，
但正文是 **deck JSON**：

- 两级结构：分类（``key`` / ``name`` / ``description`` / ``sort_order``）→ 模板；
- ``ref = builtin:<key>``，key 扁平且全库唯一，分类只是元数据；
- key 集合与内容 / 导出 / 白板 / 流程图四套内置库**无交集**（避免 ref 互相误解析）。

四条不变量（沿用 ADR 0185）：

- **I1 只读**：无表 / 无写端点 / 无迁移 / 不进备份；
- **I2 可导入**：每套模板必须过 ``slides.validate_deck``（禁项 / 上限 / 结构）；
- **I3 引用唯一**：key 扁平唯一，五套内置库 key 互不相交；
- **I4 可移植**：正文不含工作区 / 文档 / 用户 id，不含 ``[[双链]]`` / ``{{table:…}}`` /
  ``/w/`` / ``documents?``，任意工作区新建都不引入依赖。

常量在**导入期**自检：坏模板直接让模块加载失败，而不是等用户点开才发现。
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from cndb.plugins.documents.services.slides.validate import (
    DECK_KIND,
    DESIGN_H,
    DESIGN_W,
    validate_deck,
)

#: 内置演示文稿模板引用前缀
BUILTIN_SLIDES_PREFIX = "builtin:"

#: 正文禁止片段（I4）：命中即视为内置库损坏
FORBIDDEN_SLIDES_SNIPPETS: tuple[str, ...] = ("[[", "{{table:", "/w/", "documents?")


def builtin_slides_ref(key: str) -> str:
    """``builtin:<key>``."""
    return f"{BUILTIN_SLIDES_PREFIX}{key}"


@dataclass(frozen=True)
class BuiltinSlidesCategory:
    """内置分类（两级结构的第一级）."""

    key: str
    name: str
    description: str
    sort_order: int

    @property
    def ref(self) -> str:
        return f"category:{self.key}"


@dataclass(frozen=True)
class BuiltinSlidesTemplate:
    """内置演示文稿模板（第二级）；``ref`` 由 key 推导，常量里不重复存."""

    category: str
    key: str
    name: str
    description: str
    icon: str
    sort_order: int
    deck_json: str

    @property
    def ref(self) -> str:
        return builtin_slides_ref(self.key)


BUILTIN_SLIDES_CATEGORIES: tuple[BuiltinSlidesCategory, ...] = (
    BuiltinSlidesCategory(
        key="business",
        name="经营与汇报",
        description="经营复盘 / 里程碑周报 / 数据分析结论，直接填数就能讲",
        sort_order=10,
    ),
    BuiltinSlidesCategory(
        key="pitch",
        name="提案与发布",
        description="项目路演 / 产品发布，封面与章节骨架已铺好",
        sort_order=20,
    ),
    BuiltinSlidesCategory(
        key="teaching",
        name="教学与分享",
        description="教学课件，要点页 + 引用页组合",
        sort_order=30,
    ),
)


def _deck(
    slides: list[dict[str, Any]],
    *,
    theme: str = "graphite",
) -> str:
    """构造一份合法 deck JSON（与前端 ``createEmptyDeck`` 同形）."""
    return json.dumps(
        {
            "kind": DECK_KIND,
            "version": 1,
            "size": {"w": DESIGN_W, "h": DESIGN_H},
            "theme": theme,
            "slides": slides,
        },
        ensure_ascii=False,
        indent=2,
    )


def _slide(
    index: int,
    *,
    master: str,
    layout: str,
    title: str,
    blocks: list[dict[str, Any]] | None = None,
    notes: str = "",
) -> dict[str, Any]:
    """一页骨架：标题 + 内容块（block 只声明内容与 slot，**不含几何**）."""
    payload: list[dict[str, Any]] = [{"id": f"s{index}-title", "slot": "title", "type": "text", "text": title}]
    payload.extend(blocks or [])
    return {
        "id": f"s{index}",
        "master": master,
        "layout": layout,
        "notes": notes,
        "blocks": payload,
    }


def _bullets(slide_index: int, slot: str, items: list[str]) -> dict[str, Any]:
    return {"id": f"s{slide_index}-{slot}", "slot": slot, "type": "bullets", "items": items}


def _text(slide_index: int, slot: str, text: str) -> dict[str, Any]:
    return {"id": f"s{slide_index}-{slot}", "slot": slot, "type": "text", "text": text}


def _kpi(slide_index: int, slot: str, label: str, value: str) -> dict[str, Any]:
    return {"id": f"s{slide_index}-{slot}", "slot": slot, "type": "kpi", "label": label, "value": value}


def _quote(slide_index: int, slot: str, quote: str) -> dict[str, Any]:
    return {"id": f"s{slide_index}-{slot}", "slot": slot, "type": "quote", "quote": quote}


# ── 1. 经营复盘（business）────────────────────────────────────────
BUSINESS_REVIEW = _deck(
    [
        _slide(
            1,
            master="cover",
            layout="title",
            title="季度经营复盘",
            blocks=[_text(1, "subtitle", "2026 Q4 · 产品部")],
            notes="开场 30 秒：这一季做对了什么、还差什么。",
        ),
        _slide(
            2,
            master="content",
            layout="bullets-only",
            title="本季三个关键动作",
            blocks=[
                _bullets(2, "body", ["动作一：把交付周期压到两周", "动作二：关键客户留存专项", "动作三：成本结构重排"])
            ],
            notes="每个动作一句话讲收益，细节留给附录。",
        ),
        _slide(
            3,
            master="content",
            layout="bullets-only",
            title="经营结果",
            blocks=[_kpi(3, "body", "同比", "+23%")],
            notes="先给结论，再解释口径。",
        ),
        _slide(
            4, master="section", layout="title", title="下季重点", blocks=[_text(4, "subtitle", "三件事，一个负责人")]
        ),
        _slide(
            5,
            master="content",
            layout="bullets-only",
            title="下季三件事",
            blocks=[_bullets(5, "body", ["扩量：新增两个渠道", "提效：自动化覆盖 60%", "稳盘：重点客户季度回访"])],
        ),
        _slide(6, master="end", layout="title", title="谢谢", blocks=[_text(6, "subtitle", "问题与讨论")]),
    ],
    theme="graphite",
)

# ── 2. 项目路演（pitch）───────────────────────────────────────────
PITCH_DECK = _deck(
    [
        _slide(
            1,
            master="cover",
            layout="title",
            title="项目名称",
            blocks=[_text(1, "subtitle", "一句话说明你在解决什么问题")],
            notes="15 秒讲完：谁的问题、现在怎么解决、我们好在哪。",
        ),
        _slide(
            2,
            master="content",
            layout="bullets-only",
            title="问题",
            blocks=[_bullets(2, "body", ["现状的一个具体痛点", "现有方案为什么不够", "谁在为此付出成本"])],
        ),
        _slide(
            3,
            master="content",
            layout="bullets-only",
            title="我们的做法",
            blocks=[_bullets(3, "body", ["核心机制一句话", "与现有方案的关键差别", "为什么现在能做"])],
        ),
        _slide(
            4,
            master="content",
            layout="bullets-only",
            title="进展与数据",
            blocks=[_kpi(4, "body", "已有用户", "1,200")],
        ),
        _slide(
            5,
            master="content",
            layout="bullets-only",
            title="要什么",
            blocks=[_bullets(5, "body", ["资源类型与用途", "里程碑与时间点", "下一个可验证的假设"])],
        ),
        _slide(6, master="end", layout="title", title="联系我们", blocks=[_text(6, "subtitle", "邮箱 / 联系方式")]),
    ],
    theme="ocean",
)

# ── 3. 里程碑周报（business）──────────────────────────────────────
MILESTONE_WEEKLY = _deck(
    [
        _slide(1, master="cover", layout="title", title="第 N 周周报", blocks=[_text(1, "subtitle", "本周期起止日期")]),
        _slide(
            2,
            master="content",
            layout="bullets-only",
            title="本周完成",
            blocks=[_bullets(2, "body", ["完成项一（对齐目标 X）", "完成项二（对齐目标 Y）"])],
        ),
        _slide(
            3,
            master="content",
            layout="bullets-only",
            title="下周计划",
            blocks=[_bullets(3, "body", ["计划项一", "计划项二"])],
        ),
        _slide(
            4,
            master="content",
            layout="bullets-only",
            title="风险与需要支持",
            blocks=[_bullets(4, "body", ["风险一：影响与应对", "需要的支持：谁 / 什么时候"])],
        ),
    ],
    theme="paper",
)

# ── 4. 教学课件（teaching）────────────────────────────────────────
TEACHING_DECK = _deck(
    [
        _slide(
            1,
            master="cover",
            layout="title",
            title="课程名称",
            blocks=[_text(1, "subtitle", "讲师 · 时长")],
            notes="开场先给学习目标：学完能做什么。",
        ),
        _slide(
            2,
            master="content",
            layout="bullets-only",
            title="本节目标",
            blocks=[_bullets(2, "body", ["目标一（可检验）", "目标二（可检验）"])],
        ),
        _slide(3, master="section", layout="title", title="第一部分", blocks=[_text(3, "subtitle", "核心概念")]),
        _slide(
            4,
            master="content",
            layout="bullets-only",
            title="核心概念",
            blocks=[_bullets(4, "body", ["概念定义", "为什么重要", "一个反例"])],
        ),
        _slide(
            5,
            master="content",
            layout="bullets-only",
            title="小结与练习",
            blocks=[_quote(5, "body", "把学到的东西用一句话讲给同事听。")],
        ),
        _slide(6, master="end", layout="title", title="下课", blocks=[_text(6, "subtitle", "答疑")]),
    ],
    theme="forest",
)

# ── 5. 产品发布（pitch）───────────────────────────────────────────
PRODUCT_LAUNCH = _deck(
    [
        _slide(1, master="cover", layout="title", title="产品名 · 新版本", blocks=[_text(1, "subtitle", "发布日期")]),
        _slide(
            2,
            master="content",
            layout="bullets-only",
            title="这次解决了什么",
            blocks=[_bullets(2, "body", ["用户最痛的一件事", "之前的绕法", "现在的一步"])],
        ),
        _slide(
            3,
            master="content",
            layout="bullets-only",
            title="三个亮点",
            blocks=[_bullets(3, "body", ["亮点一：用户收益", "亮点二：效率提升", "亮点三：能力边界扩展"])],
        ),
        _slide(
            4,
            master="content",
            layout="bullets-only",
            title="怎么开始用",
            blocks=[_bullets(4, "body", ["入口在哪里", "三步上手", "遇到问题找谁"])],
        ),
        _slide(5, master="end", layout="title", title="开始吧", blocks=[_text(5, "subtitle", "链接 / 二维码")]),
    ],
    theme="sunrise",
)

# ── 6. 数据分析结论（business）─────────────────────────────────────
DATA_INSIGHTS = _deck(
    [
        _slide(
            1,
            master="cover",
            layout="title",
            title="数据分析结论",
            blocks=[_text(1, "subtitle", "分析主题 · 数据口径")],
        ),
        _slide(
            2,
            master="content",
            layout="bullets-only",
            title="结论先行",
            blocks=[_bullets(2, "body", ["结论一（带量级）", "结论二（带量级）"])],
        ),
        _slide(
            3, master="content", layout="bullets-only", title="关键指标", blocks=[_kpi(3, "body", "核心指标", "N/A")]
        ),
        _slide(
            4,
            master="content",
            layout="bullets-only",
            title="建议动作",
            blocks=[_bullets(4, "body", ["动作一：预期影响", "动作二：预期影响", "暂不做什么：理由"])],
        ),
        _slide(
            5,
            master="content",
            layout="bullets-only",
            title="口径与局限",
            blocks=[_bullets(5, "body", ["样本与时间窗", "已知偏差", "结论不适用的场景"])],
        ),
    ],
    theme="midnight",
)

BUILTIN_SLIDES_TEMPLATES: tuple[BuiltinSlidesTemplate, ...] = (
    BuiltinSlidesTemplate(
        category="business",
        key="business-review",
        name="季度经营复盘",
        description="封面 / 关键动作 / 经营结果 / 下季重点 / 结尾，六页讲完一个季度",
        icon="LineChartOutlined",
        sort_order=10,
        deck_json=BUSINESS_REVIEW,
    ),
    BuiltinSlidesTemplate(
        category="pitch",
        key="pitch-deck",
        name="项目路演",
        description="问题 / 做法 / 进展 / 诉求，投资人视角的六页骨架",
        icon="RocketOutlined",
        sort_order=20,
        deck_json=PITCH_DECK,
    ),
    BuiltinSlidesTemplate(
        category="business",
        key="milestone-weekly",
        name="里程碑周报",
        description="本周完成 / 下周计划 / 风险与支持，四页周报",
        icon="CalendarOutlined",
        sort_order=30,
        deck_json=MILESTONE_WEEKLY,
    ),
    BuiltinSlidesTemplate(
        category="teaching",
        key="teaching-deck",
        name="教学课件",
        description="目标 / 章节 / 概念 / 小结，六页课程骨架",
        icon="ReadOutlined",
        sort_order=40,
        deck_json=TEACHING_DECK,
    ),
    BuiltinSlidesTemplate(
        category="pitch",
        key="product-launch",
        name="产品发布",
        description="解决了什么 / 三个亮点 / 怎么开始，五页发布稿",
        icon="ThunderboltOutlined",
        sort_order=50,
        deck_json=PRODUCT_LAUNCH,
    ),
    BuiltinSlidesTemplate(
        category="business",
        key="data-insights",
        name="数据分析结论",
        description="结论先行 / 关键指标 / 建议动作 / 口径局限，五页分析稿",
        icon="BarChartOutlined",
        sort_order=60,
        deck_json=DATA_INSIGHTS,
    ),
)

#: key → 模板（O(1) 查找）
BUILTIN_SLIDES_BY_KEY: dict[str, BuiltinSlidesTemplate] = {
    template.key: template for template in BUILTIN_SLIDES_TEMPLATES
}

#: 导入期自检（I1 / I2 / I3 / I4）——坏模板让模块加载失败，而不是等用户点开
assert len(BUILTIN_SLIDES_BY_KEY) == len(BUILTIN_SLIDES_TEMPLATES), "内置演示文稿模板 key 重复"
assert len({category.key for category in BUILTIN_SLIDES_CATEGORIES}) == len(BUILTIN_SLIDES_CATEGORIES), (
    "内置演示文稿分类 key 重复"
)
for _template in BUILTIN_SLIDES_TEMPLATES:
    validate_deck(_template.deck_json)
    for _snippet in FORBIDDEN_SLIDES_SNIPPETS:
        assert _snippet not in _template.deck_json, f"{_template.key} 含禁止片段 {_snippet}"
    assert (not _template.category) is False, f"{_template.key} 缺少分类"
    assert any(c.key == _template.category for c in BUILTIN_SLIDES_CATEGORIES), (
        f"{_template.key} 的分类 {_template.category} 未登记"
    )


def resolve_builtin_slides(key_or_ref: str) -> BuiltinSlidesTemplate | None:
    """``builtin:<key>`` 或裸 ``key`` → 模板；未命中返回 None（不抛错）."""
    key = (key_or_ref or "").strip()
    if key.startswith(BUILTIN_SLIDES_PREFIX):
        key = key[len(BUILTIN_SLIDES_PREFIX) :]
    return BUILTIN_SLIDES_BY_KEY.get(key)


__all__ = [
    "BUILTIN_SLIDES_BY_KEY",
    "BUILTIN_SLIDES_CATEGORIES",
    "BUILTIN_SLIDES_PREFIX",
    "BUILTIN_SLIDES_TEMPLATES",
    "FORBIDDEN_SLIDES_SNIPPETS",
    "BuiltinSlidesCategory",
    "BuiltinSlidesTemplate",
    "builtin_slides_ref",
    "resolve_builtin_slides",
]
