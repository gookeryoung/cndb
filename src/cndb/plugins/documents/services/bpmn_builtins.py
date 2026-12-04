"""流程图（BPMN 2.0）模板内置库（ADR 0215 P0）：代码常量，只读、不入库、不进备份.

与内容模板（ADR 0185）与白板模板（ADR 0203 P3）同一范式，但正文是 **BPMN 2.0 XML**：

- 两级结构：分类（``key`` / ``name`` / ``description`` / ``sort_order``）→ 模板；
- ``ref = builtin:<key>``，key 扁平且全库唯一，分类只是元数据；
- key 集合与内容模板 / 导出模板 / 白板模板三套内置库**无交集**（守卫测试）。

为什么单独一套库（ADR 0215 D1）：内容模板正文受 H71 约束（只能是纯 Markdown），
白板模板正文是场景 JSON；BPMN 模板的价值在于「能直接进引擎、能导出标准 XML」，
必须复用 ``bpmn/validate.py`` 的权威校验。

四条不变量（ADR 0215 I1–I4）：

- **I1 只读**：无表 / 无写端点 / 无迁移 / 不进备份；
- **I2 可导入**：每套模板必须过 ``validate_diagram()`` 且带 ``bpmndi:BPMNDiagram`` +
  ``BPMNPlane``，否则 bpmn-js 打不开（缺 DI 就是「流程图加载失败」的根因，见 ADR 0214）；
- **I3 引用唯一**：key 扁平唯一，四套内置库 key 互不相交；
- **I4 可移植**：正文不含工作区 / 文档 / 用户 id，不含 ``[[双链]]`` / ``{{table:…}}`` /
  ``/w/`` / ``documents?``，任意工作区新建都不引入依赖。

常量在**导入期**自检：坏模板直接让模块加载失败，而不是等用户点开才发现。
XML 正文本身放在 ``bpmn_builtin_xml.py``（纯字面量，约 2000 行），本文件只管元数据与自检。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .bpmn.validate import diagram_summary, validate_diagram
from .bpmn_builtin_xml import (
    APPROVAL,
    BUG_TRIAGE,
    CONTRACT_REVIEW,
    CUSTOMER_SUPPORT,
    DOCUMENT_ISSUE,
    EXPENSE_REIMBURSEMENT,
    FEATURE_DELIVERY,
    INCIDENT_ESCALATION,
    LEAVE_REQUEST,
    ONBOARDING,
    ORDER_TO_CASH,
    PURCHASE_APPROVAL,
    RELEASE_ROLLBACK,
    SWIMLANE_COLLABORATION,
    VENDOR_ONBOARDING,
)

#: 内置流程图模板引用前缀（与内容 / 导出 / 白板模板同形，但 key 集合不得有交集）
BUILTIN_BPMN_PREFIX = "builtin:"

#: 正文禁止片段（I4）：命中即视为内置库损坏
FORBIDDEN_BPMN_SNIPPETS: tuple[str, ...] = ("[[", "{{table:", "/w/", "documents?")

#: 图形信息标签（I2）：没有它 bpmn-js 的 viewer / modeler 都拒绝导入
DIAGRAM_TAG = "BPMNDiagram"


def builtin_bpmn_ref(key: str) -> str:
    """``builtin:<key>``."""
    return f"{BUILTIN_BPMN_PREFIX}{key}"


@dataclass(frozen=True)
class BuiltinBpmnCategory:
    """内置分类（两级结构的第一级）."""

    key: str
    name: str
    description: str
    sort_order: int

    @property
    def ref(self) -> str:
        return f"category:{self.key}"


@dataclass(frozen=True)
class BuiltinBpmnTemplate:
    """内置流程图模板（第二级）；``ref`` 由 key 推导，常量里不重复存."""

    category: str
    key: str
    name: str
    description: str
    icon: str
    sort_order: int
    bpmn_xml: str

    @property
    def ref(self) -> str:
        return builtin_bpmn_ref(self.key)

    @property
    def summary(self) -> str:
        """一句话摘要：与后端 ``diagram_summary`` 同口径（流程数 / 协作数）."""
        return diagram_summary(self.bpmn_xml)


BUILTIN_BPMN_CATEGORIES: tuple[BuiltinBpmnCategory, ...] = (
    BuiltinBpmnCategory(
        key="process",
        name="业务流程",
        description="审批 / 订单 / 请假等跨岗位顺序流，含排他与并行网关",
        sort_order=10,
    ),
    BuiltinBpmnCategory(
        key="governance",
        name="审批与合规",
        description="金额分流的多级审批、异常上报等正式审批骨架",
        sort_order=20,
    ),
    BuiltinBpmnCategory(
        key="collaboration",
        name="协作与泳道",
        description="跨角色 / 跨系统的池与泳道，消息流表达责任转移",
        sort_order=30,
    ),
    BuiltinBpmnCategory(
        key="engineering",
        name="研发与运维",
        description="需求交付、缺陷闭环、发布回滚等工程流程骨架",
        sort_order=40,
    ),
    BuiltinBpmnCategory(
        key="people",
        name="人事与行政",
        description="入职、费用报销、供应商准入等行政事务骨架（对标 Visio 常用流程）",
        sort_order=50,
    ),
    BuiltinBpmnCategory(
        key="service",
        name="客户与服务",
        description="客户工单、合同评审、公文签发等对外与文控流程",
        sort_order=60,
    ),
)


BUILTIN_BPMN_TEMPLATES: dict[str, BuiltinBpmnTemplate] = {
    t.key: t
    for t in (
        # ── 业务流程 ──
        BuiltinBpmnTemplate(
            category="process",
            key="approval",
            name="审批流程",
            description="发起 → 提交 → 审批 → 通过 / 驳回回流 → 结束",
            icon="AuditOutlined",
            sort_order=10,
            bpmn_xml=APPROVAL,
        ),
        BuiltinBpmnTemplate(
            category="process",
            key="order-to-cash",
            name="订单履约",
            description="下单 → 收款 → 并行（拣货 / 通知）→ 汇总 → 发货，含未付款取消",
            icon="ShoppingCartOutlined",
            sort_order=20,
            bpmn_xml=ORDER_TO_CASH,
        ),
        BuiltinBpmnTemplate(
            category="process",
            key="leave-request",
            name="请假申请",
            description="提交 → 主管审批 → 并行（人事备案 / 通知员工）→ 归档，驳回回填",
            icon="CalendarOutlined",
            sort_order=30,
            bpmn_xml=LEAVE_REQUEST,
        ),
        # ── 审批与合规 ──
        BuiltinBpmnTemplate(
            category="governance",
            key="purchase-approval",
            name="采购申请（金额分流）",
            description="小额直属审批 / 大额财务 + 总经理双级，合并后询价下单",
            icon="ProfileOutlined",
            sort_order=10,
            bpmn_xml=PURCHASE_APPROVAL,
        ),
        BuiltinBpmnTemplate(
            category="governance",
            key="incident-escalation",
            name="异常上报",
            description="登记 → 按严重度分流（常规处置 / 重大上报）→ 处置 → 复盘闭环",
            icon="AlertOutlined",
            sort_order=20,
            bpmn_xml=INCIDENT_ESCALATION,
        ),
        # ── 协作与泳道 ──
        BuiltinBpmnTemplate(
            category="collaboration",
            key="swimlane",
            name="跨部门协作（泳道）",
            description="申请人 / 系统两个池 + 泳道，池间用消息流表达通知",
            icon="BranchesOutlined",
            sort_order=10,
            bpmn_xml=SWIMLANE_COLLABORATION,
        ),
        # ── 研发与运维 ──
        BuiltinBpmnTemplate(
            category="engineering",
            key="feature-delivery",
            name="需求交付",
            description="评审 → 排期 → 开发 → 评审合并 → 测试（退回修改循环）→ 发布",
            icon="RocketOutlined",
            sort_order=10,
            bpmn_xml=FEATURE_DELIVERY,
        ),
        BuiltinBpmnTemplate(
            category="engineering",
            key="bug-triage",
            name="缺陷闭环",
            description="提单 → 分派 → 修复 → 验证（重开循环）→ 关闭",
            icon="BugOutlined",
            sort_order=20,
            bpmn_xml=BUG_TRIAGE,
        ),
        BuiltinBpmnTemplate(
            category="engineering",
            key="release-rollback",
            name="发布与回滚",
            description="发布审批 → 灰度 → 观察指标 → 全量发布 / 回滚上一版本",
            icon="DeploymentUnitOutlined",
            sort_order=30,
            bpmn_xml=RELEASE_ROLLBACK,
        ),
        # ── 人事与行政 ──
        BuiltinBpmnTemplate(
            category="people",
            key="onboarding",
            name="员工入职",
            description="接受 Offer → 背景核查 → 并行（开通账号 / 工位门禁 / 入职培训）→ 试用期评估",
            icon="IdcardOutlined",
            sort_order=10,
            bpmn_xml=ONBOARDING,
        ),
        BuiltinBpmnTemplate(
            category="people",
            key="expense-reimbursement",
            name="费用报销",
            description="填写 → 票据校验 → 金额分流（上级 / 财务）→ 打款或退回补充",
            icon="AccountBookOutlined",
            sort_order=20,
            bpmn_xml=EXPENSE_REIMBURSEMENT,
        ),
        BuiltinBpmnTemplate(
            category="people",
            key="vendor-onboarding",
            name="供应商准入",
            description="收集资质 → 核验 → 现场评估 → 准入建档；资料不全回退补充",
            icon="ShopOutlined",
            sort_order=30,
            bpmn_xml=VENDOR_ONBOARDING,
        ),
        # ── 客户与服务 ──
        BuiltinBpmnTemplate(
            category="service",
            key="customer-support",
            name="客户工单",
            description="登记 → 按类型分流（咨询 / 投诉 / 故障）→ 回访 → 满意关闭或升级处理",
            icon="CustomerServiceOutlined",
            sort_order=10,
            bpmn_xml=CUSTOMER_SUPPORT,
        ),
        BuiltinBpmnTemplate(
            category="service",
            key="contract-review",
            name="合同评审",
            description="拟稿 → 法务 / 财务 / 业务并行会签 → 全部通过后签署，否则修订重签",
            icon="FileProtectOutlined",
            sort_order=20,
            bpmn_xml=CONTRACT_REVIEW,
        ),
        BuiltinBpmnTemplate(
            category="service",
            key="document-issue",
            name="公文签发",
            description="拟稿 → 核稿 → 部门 / 办公室并行会签 → 签发下发；退回修改回到拟稿",
            icon="FileDoneOutlined",
            sort_order=30,
            bpmn_xml=DOCUMENT_ISSUE,
        ),
    )
}


def builtin_bpmn_template(key: str) -> BuiltinBpmnTemplate | None:
    """按 key 取内置流程图模板（供测试 / 未来引用解析）."""
    return BUILTIN_BPMN_TEMPLATES.get(key)


def _ordered_categories() -> tuple[BuiltinBpmnCategory, ...]:
    return tuple(sorted(BUILTIN_BPMN_CATEGORIES, key=lambda c: (c.sort_order, c.key)))


def _ordered_templates(category: BuiltinBpmnCategory) -> tuple[BuiltinBpmnTemplate, ...]:
    return tuple(
        sorted(
            (t for t in BUILTIN_BPMN_TEMPLATES.values() if t.category == category.key),
            key=lambda t: (t.sort_order, t.key),
        )
    )


def serialize_builtin_bpmn_template(template: BuiltinBpmnTemplate) -> dict[str, Any]:
    """单条载荷：与内容 / 白板模板内置库同形（``ref`` / ``key`` / 正文），正文键名不同."""
    return {
        "ref": template.ref,
        "key": template.key,
        "name": template.name,
        "description": template.description,
        "icon": template.icon,
        "sort_order": template.sort_order,
        "summary": template.summary,
        "bpmn_xml": template.bpmn_xml,
    }


def builtin_bpmn_library() -> dict[str, Any]:
    """内置库载荷：``{categories: [...]}``，分类与模板都已按 sort_order 排序."""
    return {
        "categories": [
            {
                "key": category.key,
                "name": category.name,
                "description": category.description,
                "sort_order": category.sort_order,
                "templates": [serialize_builtin_bpmn_template(t) for t in _ordered_templates(category)],
            }
            for category in _ordered_categories()
        ]
    }


def _self_check() -> None:
    """导入期自检（I1–I4）：坏模板让模块加载失败，而不是等用户点开才发现."""
    category_keys = {c.key for c in BUILTIN_BPMN_CATEGORIES}
    assert len(category_keys) == len(BUILTIN_BPMN_CATEGORIES), "分类 key 必须唯一"
    assert len(BUILTIN_BPMN_TEMPLATES) == len({t.key for t in BUILTIN_BPMN_TEMPLATES.values()}), "模板 key 必须唯一"
    for template in BUILTIN_BPMN_TEMPLATES.values():
        assert template.category in category_keys, template.key
        assert template.name and template.description and template.icon, template.key
        # I2：必须能被服务端权威校验接受，且带图形信息（否则引擎打不开）
        validate_diagram(template.bpmn_xml)
        assert DIAGRAM_TAG in template.bpmn_xml, template.key
        assert "BPMNPlane" in template.bpmn_xml, template.key
        # I4：可移植，不引入工作区 / 文档 / 表引用
        for snippet in FORBIDDEN_BPMN_SNIPPETS:
            assert snippet not in template.bpmn_xml, (template.key, snippet)


_self_check()


__all__ = [
    "BUILTIN_BPMN_CATEGORIES",
    "BUILTIN_BPMN_PREFIX",
    "BUILTIN_BPMN_TEMPLATES",
    "DIAGRAM_TAG",
    "FORBIDDEN_BPMN_SNIPPETS",
    "BuiltinBpmnCategory",
    "BuiltinBpmnTemplate",
    "builtin_bpmn_library",
    "builtin_bpmn_ref",
    "builtin_bpmn_template",
    "serialize_builtin_bpmn_template",
]
