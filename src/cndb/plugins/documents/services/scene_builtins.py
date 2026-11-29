"""场景（白板）模板内置库（ADR 0203 P3 / D8）：代码常量，只读、不入库、不进备份.

与内容模板内置库（ADR 0185）同一范式，但**正文是场景 JSON**而不是 Markdown：

- 两级结构：分类（``key`` / ``name`` / ``description`` / ``sort_order``）→ 模板；
- ``ref = builtin:<key>``，key 扁平且全库唯一，分类只是元数据；
- key 集合与内容模板 / 导出模板的内置库**无交集**（ADR 0203 D8，避免 ref 互相误解析）。

为什么是代码常量而不是表（D8）：首批价值集中在「内置几套能用」，建表要连带
迁移 / 备份契约 / 面板 CRUD / 副本端点，成本远大于收益；自定义模板等有真实需求再开。

三条不变量：

- **I1 结构稳定**：模板 ``key`` 扁平且唯一，顺序由 ``sort_order`` 决定；
- **I2 可移植**：场景正文**不含** ``[[双链]]`` / ``{{table:…}}`` / 工作区或文档 id，
  也不含 ``link`` 元素的外链——任意工作区新建都不引入依赖；
- **I3 无引擎依赖**：模板只给场景 JSON，缩略图由前端静态渲染器现算，
  服务端不存 SVG（避免用户可控 SVG 面，D15 只对导入素材生效）。
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

#: 内置场景模板引用前缀（与内容 / 导出模板同形，但 key 集合不得有交集）
BUILTIN_SCENE_PREFIX = "builtin:"

#: 正文禁止片段（I2）：命中即视为内置库损坏
FORBIDDEN_SCENE_SNIPPETS: tuple[str, ...] = ("[[", "{{table:", "/w/", "documents?")


def builtin_scene_ref(key: str) -> str:
    """``builtin:<key>``."""
    return f"{BUILTIN_SCENE_PREFIX}{key}"


@dataclass(frozen=True)
class BuiltinSceneCategory:
    """内置分类（两级结构的第一级）."""

    key: str
    name: str
    description: str
    sort_order: int

    @property
    def ref(self) -> str:
        return f"category:{self.key}"


@dataclass(frozen=True)
class BuiltinSceneTemplate:
    """内置场景模板（第二级）；``ref`` 由 key 推导，常量里不重复存."""

    category: str
    key: str
    name: str
    description: str
    icon: str
    sort_order: int
    scene_json: str

    @property
    def ref(self) -> str:
        return builtin_scene_ref(self.key)


BUILTIN_SCENE_CATEGORIES: tuple[BuiltinSceneCategory, ...] = (
    BuiltinSceneCategory(
        key="diagram",
        name="常用图",
        description="流程图 / 架构图 / 时间线 / 泳道，开箱即用的白板骨架",
        sort_order=10,
    ),
)


def _scene(*elements: dict[str, Any], background: str = "#ffffff") -> str:
    """构造一份合法场景 JSON（与前端 ``createEmptyScene`` 同形）."""
    return json.dumps(
        {
            "type": "excalidraw",
            "version": 1,
            "source": "cndb",
            "elements": list(elements),
            "appState": {"viewBackgroundColor": background},
        },
        ensure_ascii=False,
        indent=2,
    )


def _rect(eid: str, x: int, y: int, w: int, h: int, *, fill: str = "transparent") -> dict[str, Any]:
    return {
        "id": eid,
        "type": "rectangle",
        "x": x,
        "y": y,
        "width": w,
        "height": h,
        "strokeColor": "#1e1e1e",
        "backgroundColor": fill,
        "strokeWidth": 2,
        "opacity": 100,
    }


def _text(eid: str, x: int, y: int, text: str, *, size: int = 20) -> dict[str, Any]:
    return {
        "id": eid,
        "type": "text",
        "x": x,
        "y": y,
        "width": max(len(text) * size * 0.6, size),
        "height": size * 1.4,
        "text": text,
        "fontSize": size,
        "strokeColor": "#1e1e1e",
        "opacity": 100,
    }


def _arrow(eid: str, x: int, y: int, dx: int, dy: int) -> dict[str, Any]:
    return {
        "id": eid,
        "type": "arrow",
        "x": x,
        "y": y,
        "width": abs(dx),
        "height": abs(dy),
        "points": [[0, 0], [dx, dy]],
        "strokeColor": "#1e1e1e",
        "strokeWidth": 2,
        "opacity": 100,
    }


# ── 流程图：开始 → 处理 → 判断 → 结束 ────────────────────────────────

_FLOWCHART = _scene(
    _text("fc-title", 40, 16, "业务流程图", size=24),
    _rect("fc-start", 60, 80, 140, 56, fill="#e7f5ff"),
    _text("fc-start-t", 88, 96, "开始"),
    _arrow("fc-a1", 200, 108, 60, 0),
    _rect("fc-step", 260, 80, 160, 56, fill="#f8f9fa"),
    _text("fc-step-t", 284, 96, "处理步骤"),
    _arrow("fc-a2", 420, 108, 60, 0),
    {
        "id": "fc-decide",
        "type": "diamond",
        "x": 480,
        "y": 60,
        "width": 140,
        "height": 96,
        "strokeColor": "#1e1e1e",
        "backgroundColor": "#fff4e6",
        "strokeWidth": 2,
        "opacity": 100,
    },
    _text("fc-decide-t", 512, 96, "通过？"),
    _arrow("fc-a3", 620, 108, 60, 0),
    _rect("fc-end", 680, 80, 140, 56, fill="#e6fcf5"),
    _text("fc-end-t", 716, 96, "结束"),
    _text("fc-note", 480, 180, "否 → 返回「处理步骤」", size=14),
    _arrow("fc-a4", 550, 156, -220, 56),
)

# ── 系统架构图：三层分组 ─────────────────────────────────────────────

_ARCHITECTURE = _scene(
    _text("ar-title", 40, 16, "系统架构图", size=24),
    _rect("ar-client", 60, 70, 760, 90, fill="#f1f3f5"),
    _text("ar-client-l", 76, 80, "接入层", size=16),
    _rect("ar-web", 140, 104, 140, 44, fill="#e7f5ff"),
    _text("ar-web-t", 176, 116, "Web 前端", size=16),
    _rect("ar-app", 320, 104, 140, 44, fill="#e7f5ff"),
    _text("ar-app-t", 356, 116, "移动端", size=16),
    _rect("ar-api", 60, 200, 760, 90, fill="#f1f3f5"),
    _text("ar-api-l", 76, 210, "服务层", size=16),
    _rect("ar-svc", 140, 234, 160, 44, fill="#fff4e6"),
    _text("ar-svc-t", 172, 246, "业务服务", size=16),
    _rect("ar-gw", 340, 234, 140, 44, fill="#fff4e6"),
    _text("ar-gw-t", 384, 246, "网关", size=16),
    _rect("ar-data", 60, 330, 760, 90, fill="#f1f3f5"),
    _text("ar-data-l", 76, 340, "数据层", size=16),
    _rect("ar-db", 140, 364, 160, 44, fill="#e6fcf5"),
    _text("ar-db-t", 184, 376, "数据库", size=16),
    _rect("ar-cache", 340, 364, 140, 44, fill="#e6fcf5"),
    _text("ar-cache-t", 376, 376, "缓存", size=16),
    _arrow("ar-a1", 210, 148, 0, 86),
    _arrow("ar-a2", 390, 148, 0, 86),
    _arrow("ar-a3", 210, 278, 0, 86),
    _arrow("ar-a4", 390, 278, 0, 86),
)

# ── 时间线：横向里程碑 ───────────────────────────────────────────────

_TIMELINE = _scene(
    _text("tl-title", 40, 16, "项目时间线", size=24),
    {
        "id": "tl-line",
        "type": "line",
        "x": 60,
        "y": 140,
        "width": 720,
        "height": 0,
        "points": [[0, 0], [720, 0]],
        "strokeColor": "#1e1e1e",
        "strokeWidth": 2,
        "opacity": 100,
    },
    _rect("tl-m1", 80, 100, 16, 16, fill="#1e1e1e"),
    _text("tl-m1-t", 60, 60, "立项", size=16),
    _rect("tl-m2", 260, 100, 16, 16, fill="#1e1e1e"),
    _text("tl-m2-t", 240, 60, "方案评审", size=16),
    _rect("tl-m3", 440, 100, 16, 16, fill="#1e1e1e"),
    _text("tl-m3-t", 420, 60, "开发完成", size=16),
    _rect("tl-m4", 620, 100, 16, 16, fill="#1e1e1e"),
    _text("tl-m4-t", 600, 60, "上线", size=16),
    _text("tl-note", 60, 170, "在每条里程碑下补一行说明（负责人 / 交付物）", size=14),
)

# ── 泳道图：三列泳道 ────────────────────────────────────────────────

_SWIMLANE = _scene(
    _text("sl-title", 40, 16, "泳道图", size=24),
    _rect("sl-lane1", 60, 60, 260, 320, fill="#f8f9fa"),
    _text("sl-lane1-t", 76, 72, "用户", size=16),
    _rect("sl-lane2", 320, 60, 260, 320, fill="#f1f3f5"),
    _text("sl-lane2-t", 336, 72, "系统", size=16),
    _rect("sl-lane3", 580, 60, 240, 320, fill="#e9ecef"),
    _text("sl-lane3-t", 596, 72, "运营", size=16),
    _rect("sl-task1", 120, 120, 140, 48, fill="#e7f5ff"),
    _text("sl-task1-t", 148, 134, "提交申请", size=16),
    _rect("sl-task2", 380, 120, 140, 48, fill="#fff4e6"),
    _text("sl-task2-t", 408, 134, "自动校验", size=16),
    _rect("sl-task3", 640, 120, 140, 48, fill="#e6fcf5"),
    _text("sl-task3-t", 668, 134, "人工复核", size=16),
    _arrow("sl-a1", 260, 144, 120, 0),
    _arrow("sl-a2", 520, 144, 120, 0),
    _text("sl-note", 60, 400, "跨泳道的箭头表示责任转移", size=14),
)


BUILTIN_SCENE_TEMPLATES: dict[str, BuiltinSceneTemplate] = {
    t.key: t
    for t in (
        BuiltinSceneTemplate(
            category="diagram",
            key="flowchart",
            name="流程图",
            description="开始 → 处理 → 判断 → 结束，含回流箭头",
            icon="NodeIndexOutlined",
            sort_order=10,
            scene_json=_FLOWCHART,
        ),
        BuiltinSceneTemplate(
            category="diagram",
            key="architecture",
            name="系统架构图",
            description="接入层 / 服务层 / 数据层三层分组",
            icon="ApartmentOutlined",
            sort_order=20,
            scene_json=_ARCHITECTURE,
        ),
        BuiltinSceneTemplate(
            category="diagram",
            key="timeline",
            name="时间线",
            description="横向里程碑轴，按阶段标注交付物",
            icon="FieldTimeOutlined",
            sort_order=30,
            scene_json=_TIMELINE,
        ),
        BuiltinSceneTemplate(
            category="diagram",
            key="swimlane",
            name="泳道图",
            description="用户 / 系统 / 运营三列泳道与责任转移",
            icon="BranchesOutlined",
            sort_order=40,
            scene_json=_SWIMLANE,
        ),
    )
}


def builtin_scene_template(key: str) -> BuiltinSceneTemplate | None:
    """按 key 取内置场景模板（供测试 / 未来引用解析）."""
    return BUILTIN_SCENE_TEMPLATES.get(key)


def _ordered_categories() -> tuple[BuiltinSceneCategory, ...]:
    return tuple(sorted(BUILTIN_SCENE_CATEGORIES, key=lambda c: (c.sort_order, c.key)))


def _ordered_templates(category: BuiltinSceneCategory) -> tuple[BuiltinSceneTemplate, ...]:
    return tuple(
        sorted(
            (t for t in BUILTIN_SCENE_TEMPLATES.values() if t.category == category.key),
            key=lambda t: (t.sort_order, t.key),
        )
    )


def serialize_builtin_scene_template(template: BuiltinSceneTemplate) -> dict[str, Any]:
    """单条载荷：与内容模板内置库同形（``ref`` / ``key`` / 正文），正文键名不同."""
    return {
        "ref": template.ref,
        "key": template.key,
        "name": template.name,
        "description": template.description,
        "icon": template.icon,
        "sort_order": template.sort_order,
        "scene_json": template.scene_json,
    }


def builtin_scene_library() -> dict[str, Any]:
    """内置库载荷：``{categories: [...]}``，分类与模板都已按 sort_order 排序."""
    return {
        "categories": [
            {
                "key": category.key,
                "name": category.name,
                "description": category.description,
                "sort_order": category.sort_order,
                "templates": [serialize_builtin_scene_template(t) for t in _ordered_templates(category)],
            }
            for category in _ordered_categories()
        ]
    }


__all__ = [
    "BUILTIN_SCENE_CATEGORIES",
    "BUILTIN_SCENE_PREFIX",
    "BUILTIN_SCENE_TEMPLATES",
    "FORBIDDEN_SCENE_SNIPPETS",
    "BuiltinSceneCategory",
    "BuiltinSceneTemplate",
    "builtin_scene_library",
    "builtin_scene_ref",
    "builtin_scene_template",
    "serialize_builtin_scene_template",
]
