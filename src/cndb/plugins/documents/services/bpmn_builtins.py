"""流程图（BPMN 2.0）模板内置库（ADR 0215 P0）：代码常量，只读、不入库、不进备份.

与内容模板（ADR 0185）与白板模板（ADR 0203 P3）同一范式，但正文是 **BPMN 2.0 XML**：

- 两级结构：分类（``key`` / ``name`` / ``description`` / ``sort_order``）→ 模板；
- ``ref = builtin:<key>``，key 扁平且全库唯一，分类只是元数据；
- key 集合与内容模板 / 导出模板 / 白板模板三套内置库**无交集**（守卫测试）。

为什么单独一套库（ADR 0215 D1）：内容模板正文受 H71 约束（只能是纯 Markdown），
白板模板正文是场景 JSON；BPMN 模板的价值在于「能直接进引擎、能导出标准 XML」，
必须复用 ``bpmn/validate.py`` 的权威校验。

三条不变量（ADR 0215 I1–I4）：

- **I1 只读**：无表 / 无写端点 / 无迁移 / 不进备份；
- **I2 可导入**：每套模板必须过 ``validate_diagram()`` 且带 ``bpmndi:BPMNDiagram`` +
  ``BPMNPlane``，否则 bpmn-js 打不开（缺 DI 就是「流程图加载失败」的根因，见 ADR 0214）；
- **I4 可移植**：正文不含工作区 / 文档 / 用户 id，不含 ``[[双链]]`` / ``{{table:…}}`` /
  ``/w/`` / ``documents?``，任意工作区新建都不引入依赖。

常量在**导入期**自检：坏模板直接让模块加载失败，而不是等用户点开才发现。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .bpmn.validate import diagram_summary, validate_diagram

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
        description="顺序流 + 审批网关 + 驳回回流，开箱即用的正式流程图骨架",
        sort_order=10,
    ),
    BuiltinBpmnCategory(
        key="collaboration",
        name="协作与泳道",
        description="跨角色 / 跨系统的池与泳道，消息流表达责任转移",
        sort_order=20,
    ),
)


#: 审批流程：开始 → 提交 → 审批 → 网关（通过 / 驳回回流）→ 结束
_APPROVAL = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Approval" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_Approval" name="审批流程" isExecutable="false">
    <bpmn:startEvent id="Start_Submit" name="发起">
      <bpmn:outgoing>Flow_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Submit" name="提交申请">
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:incoming>Flow_5</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Review" name="审批">
      <bpmn:incoming>Flow_2</bpmn:incoming>
      <bpmn:outgoing>Flow_3</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Decide" name="通过？">
      <bpmn:incoming>Flow_3</bpmn:incoming>
      <bpmn:outgoing>Flow_4</bpmn:outgoing>
      <bpmn:outgoing>Flow_5</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:endEvent id="End_Approved" name="已通过">
      <bpmn:incoming>Flow_4</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_Submit" targetRef="Task_Submit" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_Submit" targetRef="Task_Review" />
    <bpmn:sequenceFlow id="Flow_3" sourceRef="Task_Review" targetRef="Gateway_Decide" />
    <bpmn:sequenceFlow id="Flow_4" name="通过" sourceRef="Gateway_Decide" targetRef="End_Approved" />
    <bpmn:sequenceFlow id="Flow_5" name="驳回" sourceRef="Gateway_Decide" targetRef="Task_Submit" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_Approval">
    <bpmndi:BPMNPlane id="BPMNPlane_Approval" bpmnElement="Process_Approval">
      <bpmndi:BPMNShape id="Start_Submit_di" bpmnElement="Start_Submit">
        <dc:Bounds x="160" y="182" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Submit_di" bpmnElement="Task_Submit">
        <dc:Bounds x="250" y="160" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Review_di" bpmnElement="Task_Review">
        <dc:Bounds x="400" y="160" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Decide_di" bpmnElement="Gateway_Decide" isMarkerVisible="true">
        <dc:Bounds x="560" y="175" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Approved_di" bpmnElement="End_Approved">
        <dc:Bounds x="680" y="182" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_1_di" bpmnElement="Flow_1">
        <di:waypoint x="196" y="200" />
        <di:waypoint x="250" y="200" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_2_di" bpmnElement="Flow_2">
        <di:waypoint x="350" y="200" />
        <di:waypoint x="400" y="200" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_3_di" bpmnElement="Flow_3">
        <di:waypoint x="500" y="200" />
        <di:waypoint x="560" y="200" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_4_di" bpmnElement="Flow_4">
        <di:waypoint x="610" y="200" />
        <di:waypoint x="680" y="200" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_5_di" bpmnElement="Flow_5">
        <di:waypoint x="585" y="225" />
        <di:waypoint x="585" y="300" />
        <di:waypoint x="300" y="300" />
        <di:waypoint x="300" y="240" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""


#: 跨部门协作：两个池（申请人 / 系统），各带一条泳道，池间用消息流表达通知
_SWIMLANE = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Collaboration" targetNamespace="http://cndb.example/bpmn">
  <bpmn:collaboration id="Collaboration_1" name="申请与审批协作">
    <bpmn:participant id="Participant_Applicant" name="申请人" processRef="Process_Applicant" />
    <bpmn:participant id="Participant_System" name="系统" processRef="Process_System" />
    <bpmn:messageFlow id="Message_Notify" name="通知" sourceRef="Task_Submit" targetRef="Task_Notify" />
  </bpmn:collaboration>
  <bpmn:process id="Process_Applicant" name="申请" isExecutable="false">
    <bpmn:laneSet id="LaneSet_Applicant">
      <bpmn:lane id="Lane_Applicant" name="申请人">
        <bpmn:flowNodeRef>Start_Request</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Task_Submit</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="Start_Request" name="发起">
      <bpmn:outgoing>Flow_A1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Submit" name="提交申请">
      <bpmn:incoming>Flow_A1</bpmn:incoming>
    </bpmn:userTask>
    <bpmn:sequenceFlow id="Flow_A1" sourceRef="Start_Request" targetRef="Task_Submit" />
  </bpmn:process>
  <bpmn:process id="Process_System" name="系统处理" isExecutable="false">
    <bpmn:laneSet id="LaneSet_System">
      <bpmn:lane id="Lane_System" name="系统">
        <bpmn:flowNodeRef>Task_Notify</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>End_Notified</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:serviceTask id="Task_Notify" name="发送通知">
      <bpmn:outgoing>Flow_S1</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End_Notified" name="已通知">
      <bpmn:incoming>Flow_S1</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_S1" sourceRef="Task_Notify" targetRef="End_Notified" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_Collaboration">
    <bpmndi:BPMNPlane id="BPMNPlane_Collaboration" bpmnElement="Collaboration_1">
      <bpmndi:BPMNShape id="Participant_Applicant_di" bpmnElement="Participant_Applicant" isHorizontal="true">
        <dc:Bounds x="160" y="80" width="620" height="190" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Lane_Applicant_di" bpmnElement="Lane_Applicant" isHorizontal="true">
        <dc:Bounds x="190" y="80" width="590" height="190" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Start_Request_di" bpmnElement="Start_Request">
        <dc:Bounds x="230" y="162" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Submit_di" bpmnElement="Task_Submit">
        <dc:Bounds x="320" y="140" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Participant_System_di" bpmnElement="Participant_System" isHorizontal="true">
        <dc:Bounds x="160" y="290" width="620" height="150" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Lane_System_di" bpmnElement="Lane_System" isHorizontal="true">
        <dc:Bounds x="190" y="290" width="590" height="150" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Notify_di" bpmnElement="Task_Notify">
        <dc:Bounds x="320" y="330" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Notified_di" bpmnElement="End_Notified">
        <dc:Bounds x="500" y="352" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_A1_di" bpmnElement="Flow_A1">
        <di:waypoint x="266" y="180" />
        <di:waypoint x="320" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_S1_di" bpmnElement="Flow_S1">
        <di:waypoint x="420" y="370" />
        <di:waypoint x="500" y="370" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Message_Notify_di" bpmnElement="Message_Notify">
        <di:waypoint x="370" y="220" />
        <di:waypoint x="370" y="330" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""


BUILTIN_BPMN_TEMPLATES: dict[str, BuiltinBpmnTemplate] = {
    t.key: t
    for t in (
        BuiltinBpmnTemplate(
            category="process",
            key="approval",
            name="审批流程",
            description="发起 → 提交 → 审批 → 通过 / 驳回回流 → 结束",
            icon="AuditOutlined",
            sort_order=10,
            bpmn_xml=_APPROVAL,
        ),
        BuiltinBpmnTemplate(
            category="collaboration",
            key="swimlane",
            name="跨部门协作（泳道）",
            description="申请人 / 系统两个池 + 泳道，池间用消息流表达通知",
            icon="BranchesOutlined",
            sort_order=20,
            bpmn_xml=_SWIMLANE,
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
