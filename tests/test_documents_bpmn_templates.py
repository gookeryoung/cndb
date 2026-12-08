"""ADR 0215 P0：流程图（BPMN）模板内置库的常量与正文口径.

覆盖 ADR 0215 的 I1–I4：

- I1 只读：代码常量，不入库、无写端点（本文件断言结构，接口侧在 ``_api`` 文件）；
- I2 可导入：每套模板过 ``validate_diagram()`` 且带 ``BPMNDiagram`` / ``BPMNPlane``；
- I3 引用唯一：``builtin:<key>``，key 扁平唯一，与另三套内置库无交集；
- I4 可移植：不含工作区 / 文档 / 表 / 双链引用。

外加「服务端创建前提」：模板正文可以直接用于 ``POST /documents``（content_type=bpmn）。
"""

from __future__ import annotations

import pytest

from cndb.plugins.documents.services import bpmn_builtins
from cndb.plugins.documents.services.bpmn.di_geometry import find_docking_issues
from cndb.plugins.documents.services.bpmn.validate import diagram_summary, validate_diagram
from cndb.plugins.documents.services.bpmn_builtins import (
    BUILTIN_BPMN_CATEGORIES,
    BUILTIN_BPMN_TEMPLATES,
    FORBIDDEN_BPMN_SNIPPETS,
    builtin_bpmn_library,
    builtin_bpmn_ref,
)
from cndb.plugins.documents.services.content_builtins import BUILTIN_CONTENT_TEMPLATES
from cndb.plugins.documents.services.export.templates import BUILTIN_TEMPLATES
from cndb.plugins.documents.services.scene_builtins import BUILTIN_SCENE_TEMPLATES


class TestBuiltinBpmnConstants:
    def test_categories_and_templates_have_unique_keys(self) -> None:
        assert len(BUILTIN_BPMN_CATEGORIES) == len({c.key for c in BUILTIN_BPMN_CATEGORIES})
        assert len(BUILTIN_BPMN_TEMPLATES) == len({t.key for t in BUILTIN_BPMN_TEMPLATES.values()})

    def test_every_template_belongs_to_an_existing_category(self) -> None:
        category_keys = {c.key for c in BUILTIN_BPMN_CATEGORIES}
        for template in BUILTIN_BPMN_TEMPLATES.values():
            assert template.category in category_keys, template.key

    def test_ref_uses_builtin_prefix(self) -> None:
        for key, template in BUILTIN_BPMN_TEMPLATES.items():
            assert template.ref == f"builtin:{key}"
            assert builtin_bpmn_ref(key) == template.ref

    def test_key_sets_disjoint_from_other_builtin_libraries(self) -> None:
        """I3：四套内置库 key 集合两两不相交（避免 ref 互相误解析）."""
        bpmn_keys = set(BUILTIN_BPMN_TEMPLATES)
        assert not (bpmn_keys & set(BUILTIN_CONTENT_TEMPLATES))
        assert not (bpmn_keys & set(BUILTIN_TEMPLATES))
        assert not (bpmn_keys & set(BUILTIN_SCENE_TEMPLATES))

    def test_metadata_is_complete(self) -> None:
        for key, template in BUILTIN_BPMN_TEMPLATES.items():
            assert template.name, key
            assert template.description, key
            assert template.icon, key
            assert template.bpmn_xml.strip(), key


class TestBuiltinBpmnContent:
    @pytest.mark.parametrize("key", sorted(BUILTIN_BPMN_TEMPLATES))
    def test_every_template_passes_server_validation(self, key: str) -> None:
        """I2：内置模板必须能过写路径的权威校验，否则「从模板新建」直接 400."""
        template = BUILTIN_BPMN_TEMPLATES[key]
        doc = validate_diagram(template.bpmn_xml)
        assert doc.processes or doc.collaborations, key

    @pytest.mark.parametrize("key", sorted(BUILTIN_BPMN_TEMPLATES))
    def test_every_template_has_diagram_before_engine(self, key: str) -> None:
        """I2：必须带 BPMNDiagram / BPMNPlane —— 缺 DI 就是「流程图加载失败」的根因."""
        xml = BUILTIN_BPMN_TEMPLATES[key].bpmn_xml
        assert "BPMNDiagram" in xml, key
        assert "BPMNPlane" in xml, key
        # 图形平面必须指向真实的流程 / 协作 id（空平面 = 打开后一片空白）
        assert 'bpmnElement="' in xml, key

    @pytest.mark.parametrize("key", sorted(BUILTIN_BPMN_TEMPLATES))
    def test_summary_matches_server_contract(self, key: str) -> None:
        template = BUILTIN_BPMN_TEMPLATES[key]
        assert template.summary == diagram_summary(template.bpmn_xml)

    @pytest.mark.parametrize("key", sorted(BUILTIN_BPMN_TEMPLATES))
    def test_template_has_no_dynamic_references(self, key: str) -> None:
        """I4：不含双链 / 表引用 / 工作区路径（任意工作区新建都不引入依赖）."""
        xml = BUILTIN_BPMN_TEMPLATES[key].bpmn_xml
        for snippet in FORBIDDEN_BPMN_SNIPPETS:
            assert snippet not in xml, (key, snippet)

    @pytest.mark.parametrize("key", sorted(BUILTIN_BPMN_TEMPLATES))
    def test_every_template_has_start_and_end(self, key: str) -> None:
        """每套模板都必须有明确的起点与终点（否则读者不知道流程从哪开始）."""
        xml = BUILTIN_BPMN_TEMPLATES[key].bpmn_xml
        assert "startEvent" in xml, key
        assert "endEvent" in xml, key

    @pytest.mark.parametrize("key", sorted(BUILTIN_BPMN_TEMPLATES))
    def test_every_flow_node_reference_has_shape(self, key: str) -> None:
        """DI 完整性：每个 flowNode / participant 都有对应 BPMNShape（否则引擎里看不见）."""
        import re

        xml = BUILTIN_BPMN_TEMPLATES[key].bpmn_xml
        shape_targets = set(re.findall(r'bpmndi:BPMNShape[^>]*bpmnElement="([^"]+)"', xml))
        flow_ids = set(
            re.findall(
                r"<bpmn:(?:startEvent|endEvent|userTask|serviceTask|sendTask|receiveTask|scriptTask|"
                r"manualTask|businessRuleTask|task|callActivity|subProcess|exclusiveGateway|"
                r'parallelGateway|inclusiveGateway|eventBasedGateway|complexGateway) id="([^"]+)"',
                xml,
            )
        )
        assert flow_ids, key
        missing = flow_ids - shape_targets
        assert not missing, (key, sorted(missing))

    @pytest.mark.parametrize("key", sorted(BUILTIN_BPMN_TEMPLATES))
    def test_every_edge_reference_has_di(self, key: str) -> None:
        """DI 完整性：每条 sequenceFlow 都要有 BPMNEdge + 至少两个 waypoint."""
        import re

        xml = BUILTIN_BPMN_TEMPLATES[key].bpmn_xml
        edge_targets = set(re.findall(r'bpmndi:BPMNEdge[^>]*bpmnElement="([^"]+)"', xml))
        flow_ids = set(re.findall(r'<bpmn:sequenceFlow id="([^"]+)"', xml))
        assert flow_ids, key
        assert not (flow_ids - edge_targets), (key, sorted(flow_ids - edge_targets))
        for edge in re.findall(r"<bpmndi:BPMNEdge[^>]*>(.*?)</bpmndi:BPMNEdge>", xml, re.S):
            assert edge.count("<di:waypoint") >= 2, key

    def test_approval_has_gateway_and_reject_loop(self) -> None:
        """审批流程必须有判断网关与驳回回流，否则只是「一条直线」."""
        xml = BUILTIN_BPMN_TEMPLATES["approval"].bpmn_xml
        assert "exclusiveGateway" in xml
        assert "驳回" in xml

    @pytest.mark.parametrize(
        "key",
        ["order-to-cash", "leave-request", "onboarding", "contract-review", "document-issue"],
    )
    def test_parallel_templates_have_fork_and_join(self, key: str) -> None:
        """并行分支模板必须成对出现（fork 无 join = 流程永远走不完）."""
        xml = BUILTIN_BPMN_TEMPLATES[key].bpmn_xml
        assert xml.count("<bpmn:parallelGateway") == 2, key

    def test_feature_delivery_has_rework_loop(self) -> None:
        """需求交付必须有「测试不通过 → 退回修改」的回路."""
        xml = BUILTIN_BPMN_TEMPLATES["feature-delivery"].bpmn_xml
        assert "退回修改" in xml

    def test_bug_triage_has_reopen_loop(self) -> None:
        xml = BUILTIN_BPMN_TEMPLATES["bug-triage"].bpmn_xml
        assert "重开" in xml

    def test_release_has_rollback_branch(self) -> None:
        xml = BUILTIN_BPMN_TEMPLATES["release-rollback"].bpmn_xml
        assert "回滚" in xml
        assert "灰度" in xml

    def test_expense_has_amount_split(self) -> None:
        """费用报销同样按金额分流（对标 Visio 费用申报模板）."""
        xml = BUILTIN_BPMN_TEMPLATES["expense-reimbursement"].bpmn_xml
        assert "金额" in xml
        assert xml.count("<bpmn:exclusiveGateway") >= 2

    def test_customer_support_has_type_branches(self) -> None:
        """工单必须按类型分流（咨询 / 投诉 / 故障）且满意度可回退升级."""
        xml = BUILTIN_BPMN_TEMPLATES["customer-support"].bpmn_xml
        for word in ("咨询", "投诉", "故障", "升级"):
            assert word in xml, word

    def test_vendor_and_document_have_rework_loops(self) -> None:
        """供应商资料不全 / 公文退回后必须能回到上一步（不能是死胡同）."""
        assert "补充" in BUILTIN_BPMN_TEMPLATES["vendor-onboarding"].bpmn_xml
        assert "退回修改" in BUILTIN_BPMN_TEMPLATES["document-issue"].bpmn_xml

    def test_purchase_has_amount_split(self) -> None:
        xml = BUILTIN_BPMN_TEMPLATES["purchase-approval"].bpmn_xml
        assert "金额" in xml
        assert xml.count("<bpmn:exclusiveGateway") >= 2

    def test_swimlane_uses_collaboration_and_lanes(self) -> None:
        """泳道必须用正式 BPMN 语义（collaboration / participant / lane），不是画矩形."""
        xml = BUILTIN_BPMN_TEMPLATES["swimlane"].bpmn_xml
        assert "bpmn:collaboration" in xml
        assert "bpmn:participant" in xml
        assert "bpmn:laneSet" in xml and "bpmn:lane " in xml
        assert "bpmn:messageFlow" in xml


class TestBuiltinBpmnLibraryPayload:
    def test_library_is_grouped_and_ordered(self) -> None:
        library = builtin_bpmn_library()
        assert [c["key"] for c in library["categories"]] == [
            "process",
            "governance",
            "collaboration",
            "engineering",
            "people",
            "service",
        ]
        by_category = {c["key"]: [t["key"] for t in c["templates"]] for c in library["categories"]}
        assert by_category["process"] == ["approval", "order-to-cash", "leave-request"]
        assert by_category["governance"] == ["purchase-approval", "incident-escalation"]
        assert by_category["collaboration"] == ["swimlane"]
        assert by_category["engineering"] == ["feature-delivery", "bug-triage", "release-rollback"]
        assert by_category["people"] == ["onboarding", "expense-reimbursement", "vendor-onboarding"]
        assert by_category["service"] == ["customer-support", "contract-review", "document-issue"]
        # 分类之间与分类内部都按 sort_order 单调不减
        orders = [c["sort_order"] for c in library["categories"]]
        assert orders == sorted(orders)
        for category in library["categories"]:
            inner = [t["sort_order"] for t in category["templates"]]
            assert inner == sorted(inner), category["key"]

    def test_every_category_has_at_least_one_template(self) -> None:
        """分类不能是空壳（页面上会出现点了没内容的分组）."""
        for category in builtin_bpmn_library()["categories"]:
            assert category["templates"], category["key"]

    def test_template_payload_shape(self) -> None:
        library = builtin_bpmn_library()
        template = library["categories"][0]["templates"][0]
        assert set(template) == {
            "ref",
            "key",
            "name",
            "description",
            "icon",
            "sort_order",
            "summary",
            "bpmn_xml",
        }
        assert template["ref"] == f"builtin:{template['key']}"
        assert template["summary"]
        # 正文内嵌，前端一次请求即可渲染选择器（避免 N+1）
        assert "bpmn:definitions" in template["bpmn_xml"]


def test_bpmn_builtins_importable_via_services() -> None:
    from cndb.plugins.documents import services

    assert services.bpmn_builtins is bpmn_builtins
    assert services.bpmn_templates.list_builtin_bpmn_templates()


def test_no_template_table_added() -> None:
    """I1：模板是代码常量，不落表（零迁移）."""
    from cndb.plugins.documents import models

    table_names = {t.name for t in models.Base.metadata.tables.values()}
    assert "documents_bpmntemplate" not in table_names


class TestBuiltinBpmnDiGeometry:
    """DI 折点几何自检（需求 0253 C1 / C4）.

    导入期 bpmn-js 按 DI 原样渲染、不重算折点，所以模板里手写错的点会直接可见：
    起点取到形状中心（A）、起点离边界有缺口（B）、折点穿模（C）、终点在形状内部（D）。
    这里把「15 套模板缺陷数必须为 0」钉成回归守卫。
    """

    def test_all_builtin_templates_have_zero_docking_issues(self) -> None:
        offenders: dict[str, list[str]] = {}
        for key, template in bpmn_builtins.BUILTIN_BPMN_TEMPLATES.items():
            issues = find_docking_issues(template.bpmn_xml)
            if issues:
                offenders[key] = [f"{it.code}:{it.edge_id}:{it.detail}" for it in issues]
        assert offenders == {}

    def test_covers_all_fifteen_templates(self) -> None:
        # 守卫本身别退化成「扫了个空集合」：15 套模板都必须有 DI 连线段
        assert len(bpmn_builtins.BUILTIN_BPMN_TEMPLATES) == 15
        for template in bpmn_builtins.BUILTIN_BPMN_TEMPLATES.values():
            assert "bpmndi:BPMNEdge" in template.bpmn_xml

    def test_detects_gateway_centre_start(self) -> None:
        """A 类：起点取网关菱形中心必须被报出（反向用例证明校验有效）."""
        from cndb.plugins.documents.services.bpmn_builtin_xml import CUSTOMER_SUPPORT

        broken = CUSTOMER_SUPPORT.replace('<di:waypoint x="405" y="195" />', '<di:waypoint x="405" y="220" />', 1)
        issues = find_docking_issues(broken)
        assert any(issue.code == "A" for issue in issues)

    def test_detects_endpoint_inside_circle(self) -> None:
        """D 类：终点取结束圆圆心必须被报出."""
        from cndb.plugins.documents.services.bpmn_builtin_xml import EXPENSE_REIMBURSEMENT

        broken = EXPENSE_REIMBURSEMENT.replace('<di:waypoint x="815" y="400" />', '<di:waypoint x="818" y="418" />', 1)
        issues = find_docking_issues(broken)
        assert any(issue.code == "D" for issue in issues)

    def test_validate_diagram_unchanged(self) -> None:
        """C5：几何校验**不**进文档写入口，`validate_diagram` 行为不变."""
        from cndb.plugins.documents.services.bpmn_builtin_xml import CUSTOMER_SUPPORT

        # 故意把折点改错：`validate_diagram` 仍应通过（它只管安全与结构）
        broken = CUSTOMER_SUPPORT.replace('<di:waypoint x="405" y="195" />', '<di:waypoint x="405" y="220" />', 1)
        validate_diagram(broken)  # 不抛异常即符合口径
        assert find_docking_issues(broken)  # 几何自检仍然能发现
