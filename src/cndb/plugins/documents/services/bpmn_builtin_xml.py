"""流程图内置模板的 BPMN 2.0 正文常量（ADR 0215 P0 / 需求 0216）.

为什么单独一个模块：9 套模板的 XML 字面量约 2000 行，与分类 / 元数据 / 导入期自检
混在一个文件里会淹没逻辑。这里**只放正文**，元数据与自检在 ``bpmn_builtins.py``。

每份模板都必须带 ``bpmndi:BPMNDiagram`` + ``BPMNPlane``（缺 DI 就是「流程图加载失败」
的根因，见 ADR 0214），且能通过 ``bpmn/validate.py::validate_diagram()``；
这两条由 ``bpmn_builtins.py`` 的导入期自检与 ``tests/test_documents_bpmn_templates.py``
双保险。模板语义参考 bpmn.io 官方示例、Camunda / Flowable 入门模型与常见企业流程
（订单履约 / 请假 / 采购 / 异常上报 / 需求交付 / 缺陷闭环 / 发布回滚 / 跨部门协作）。
"""

from __future__ import annotations

APPROVAL = """<?xml version="1.0" encoding="UTF-8"?>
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

ORDER_TO_CASH = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_OrderToCash" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_OrderToCash" name="订单履约" isExecutable="false">
    <bpmn:startEvent id="Start_Order" name="客户下单">
      <bpmn:outgoing>Flow_O1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Place" name="录入订单">
      <bpmn:incoming>Flow_O1</bpmn:incoming>
      <bpmn:outgoing>Flow_O2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:serviceTask id="Task_Pay" name="收款">
      <bpmn:incoming>Flow_O2</bpmn:incoming>
      <bpmn:outgoing>Flow_O3</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:exclusiveGateway id="Gateway_Paid" name="已付款？">
      <bpmn:incoming>Flow_O3</bpmn:incoming>
      <bpmn:outgoing>Flow_O4</bpmn:outgoing>
      <bpmn:outgoing>Flow_O5</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:parallelGateway id="Gateway_Fork" name="并行准备">
      <bpmn:incoming>Flow_O4</bpmn:incoming>
      <bpmn:outgoing>Flow_O6</bpmn:outgoing>
      <bpmn:outgoing>Flow_O7</bpmn:outgoing>
    </bpmn:parallelGateway>
    <bpmn:serviceTask id="Task_Pick" name="仓库拣货">
      <bpmn:incoming>Flow_O6</bpmn:incoming>
      <bpmn:outgoing>Flow_O8</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:sendTask id="Task_Notify" name="通知客户">
      <bpmn:incoming>Flow_O7</bpmn:incoming>
      <bpmn:outgoing>Flow_O9</bpmn:outgoing>
    </bpmn:sendTask>
    <bpmn:parallelGateway id="Gateway_Join" name="准备就绪">
      <bpmn:incoming>Flow_O8</bpmn:incoming>
      <bpmn:incoming>Flow_O9</bpmn:incoming>
      <bpmn:outgoing>Flow_O10</bpmn:outgoing>
    </bpmn:parallelGateway>
    <bpmn:serviceTask id="Task_Ship" name="发货">
      <bpmn:incoming>Flow_O10</bpmn:incoming>
      <bpmn:outgoing>Flow_O11</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End_Shipped" name="已发货">
      <bpmn:incoming>Flow_O11</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:endEvent id="End_Unpaid" name="订单取消">
      <bpmn:incoming>Flow_O5</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_O1" sourceRef="Start_Order" targetRef="Task_Place" />
    <bpmn:sequenceFlow id="Flow_O2" sourceRef="Task_Place" targetRef="Task_Pay" />
    <bpmn:sequenceFlow id="Flow_O3" sourceRef="Task_Pay" targetRef="Gateway_Paid" />
    <bpmn:sequenceFlow id="Flow_O4" name="是" sourceRef="Gateway_Paid" targetRef="Gateway_Fork" />
    <bpmn:sequenceFlow id="Flow_O5" name="否" sourceRef="Gateway_Paid" targetRef="End_Unpaid" />
    <bpmn:sequenceFlow id="Flow_O6" sourceRef="Gateway_Fork" targetRef="Task_Pick" />
    <bpmn:sequenceFlow id="Flow_O7" sourceRef="Gateway_Fork" targetRef="Task_Notify" />
    <bpmn:sequenceFlow id="Flow_O8" sourceRef="Task_Pick" targetRef="Gateway_Join" />
    <bpmn:sequenceFlow id="Flow_O9" sourceRef="Task_Notify" targetRef="Gateway_Join" />
    <bpmn:sequenceFlow id="Flow_O10" sourceRef="Gateway_Join" targetRef="Task_Ship" />
    <bpmn:sequenceFlow id="Flow_O11" sourceRef="Task_Ship" targetRef="End_Shipped" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Definitions_OrderToCash_Diagram">
    <bpmndi:BPMNPlane id="Definitions_OrderToCash_Plane" bpmnElement="Process_OrderToCash">
      <bpmndi:BPMNShape id="Start_Order_di" bpmnElement="Start_Order">
        <dc:Bounds x="160" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Place_di" bpmnElement="Task_Place">
        <dc:Bounds x="240" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Pay_di" bpmnElement="Task_Pay">
        <dc:Bounds x="380" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Paid_di" bpmnElement="Gateway_Paid" isMarkerVisible="true">
        <dc:Bounds x="520" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Fork_di" bpmnElement="Gateway_Fork">
        <dc:Bounds x="620" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Pick_di" bpmnElement="Task_Pick">
        <dc:Bounds x="720" y="110" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Notify_di" bpmnElement="Task_Notify">
        <dc:Bounds x="720" y="250" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Join_di" bpmnElement="Gateway_Join">
        <dc:Bounds x="870" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Ship_di" bpmnElement="Task_Ship">
        <dc:Bounds x="970" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Shipped_di" bpmnElement="End_Shipped">
        <dc:Bounds x="1120" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Unpaid_di" bpmnElement="End_Unpaid">
        <dc:Bounds x="620" y="330" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_O1_di" bpmnElement="Flow_O1">
        <di:waypoint x="196" y="220" />
        <di:waypoint x="240" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_O2_di" bpmnElement="Flow_O2">
        <di:waypoint x="340" y="220" />
        <di:waypoint x="380" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_O3_di" bpmnElement="Flow_O3">
        <di:waypoint x="480" y="220" />
        <di:waypoint x="520" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_O4_di" bpmnElement="Flow_O4">
        <di:waypoint x="570" y="220" />
        <di:waypoint x="620" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_O5_di" bpmnElement="Flow_O5">
        <di:waypoint x="545" y="245" />
        <di:waypoint x="545" y="348" />
        <di:waypoint x="620" y="348" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_O6_di" bpmnElement="Flow_O6">
        <di:waypoint x="645" y="195" />
        <di:waypoint x="645" y="150" />
        <di:waypoint x="720" y="150" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_O7_di" bpmnElement="Flow_O7">
        <di:waypoint x="645" y="245" />
        <di:waypoint x="645" y="290" />
        <di:waypoint x="720" y="290" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_O8_di" bpmnElement="Flow_O8">
        <di:waypoint x="820" y="150" />
        <di:waypoint x="895" y="150" />
        <di:waypoint x="895" y="195" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_O9_di" bpmnElement="Flow_O9">
        <di:waypoint x="820" y="290" />
        <di:waypoint x="895" y="290" />
        <di:waypoint x="895" y="245" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_O10_di" bpmnElement="Flow_O10">
        <di:waypoint x="920" y="220" />
        <di:waypoint x="970" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_O11_di" bpmnElement="Flow_O11">
        <di:waypoint x="1070" y="220" />
        <di:waypoint x="1120" y="220" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""

LEAVE_REQUEST = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Leave" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_Leave" name="请假申请" isExecutable="false">
    <bpmn:startEvent id="Start_Leave" name="员工提交">
      <bpmn:outgoing>Flow_L1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Fill" name="填写请假单">
      <bpmn:incoming>Flow_L1</bpmn:incoming>
      <bpmn:incoming>Flow_L6</bpmn:incoming>
      <bpmn:outgoing>Flow_L2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Manager" name="主管审批">
      <bpmn:incoming>Flow_L2</bpmn:incoming>
      <bpmn:outgoing>Flow_L3</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Approve" name="同意？">
      <bpmn:incoming>Flow_L3</bpmn:incoming>
      <bpmn:outgoing>Flow_L4</bpmn:outgoing>
      <bpmn:outgoing>Flow_L6</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:parallelGateway id="Gateway_Fork" name="备案与通知">
      <bpmn:incoming>Flow_L4</bpmn:incoming>
      <bpmn:outgoing>Flow_L5</bpmn:outgoing>
      <bpmn:outgoing>Flow_L7</bpmn:outgoing>
    </bpmn:parallelGateway>
    <bpmn:userTask id="Task_HR" name="人事备案">
      <bpmn:incoming>Flow_L5</bpmn:incoming>
      <bpmn:outgoing>Flow_L8</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:sendTask id="Task_Tell" name="通知员工">
      <bpmn:incoming>Flow_L7</bpmn:incoming>
      <bpmn:outgoing>Flow_L9</bpmn:outgoing>
    </bpmn:sendTask>
    <bpmn:parallelGateway id="Gateway_Join" name="完成">
      <bpmn:incoming>Flow_L8</bpmn:incoming>
      <bpmn:incoming>Flow_L9</bpmn:incoming>
      <bpmn:outgoing>Flow_L10</bpmn:outgoing>
    </bpmn:parallelGateway>
    <bpmn:endEvent id="End_Leave" name="已归档">
      <bpmn:incoming>Flow_L10</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_L1" sourceRef="Start_Leave" targetRef="Task_Fill" />
    <bpmn:sequenceFlow id="Flow_L2" sourceRef="Task_Fill" targetRef="Task_Manager" />
    <bpmn:sequenceFlow id="Flow_L3" sourceRef="Task_Manager" targetRef="Gateway_Approve" />
    <bpmn:sequenceFlow id="Flow_L4" name="同意" sourceRef="Gateway_Approve" targetRef="Gateway_Fork" />
    <bpmn:sequenceFlow id="Flow_L6" name="驳回" sourceRef="Gateway_Approve" targetRef="Task_Fill" />
    <bpmn:sequenceFlow id="Flow_L5" sourceRef="Gateway_Fork" targetRef="Task_HR" />
    <bpmn:sequenceFlow id="Flow_L7" sourceRef="Gateway_Fork" targetRef="Task_Tell" />
    <bpmn:sequenceFlow id="Flow_L8" sourceRef="Task_HR" targetRef="Gateway_Join" />
    <bpmn:sequenceFlow id="Flow_L9" sourceRef="Task_Tell" targetRef="Gateway_Join" />
    <bpmn:sequenceFlow id="Flow_L10" sourceRef="Gateway_Join" targetRef="End_Leave" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Definitions_Leave_Diagram">
    <bpmndi:BPMNPlane id="Definitions_Leave_Plane" bpmnElement="Process_Leave">
      <bpmndi:BPMNShape id="Start_Leave_di" bpmnElement="Start_Leave">
        <dc:Bounds x="160" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Fill_di" bpmnElement="Task_Fill">
        <dc:Bounds x="240" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Manager_di" bpmnElement="Task_Manager">
        <dc:Bounds x="390" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Approve_di" bpmnElement="Gateway_Approve" isMarkerVisible="true">
        <dc:Bounds x="540" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Fork_di" bpmnElement="Gateway_Fork">
        <dc:Bounds x="640" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_HR_di" bpmnElement="Task_HR">
        <dc:Bounds x="740" y="110" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Tell_di" bpmnElement="Task_Tell">
        <dc:Bounds x="740" y="250" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Join_di" bpmnElement="Gateway_Join">
        <dc:Bounds x="890" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Leave_di" bpmnElement="End_Leave">
        <dc:Bounds x="990" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_L1_di" bpmnElement="Flow_L1">
        <di:waypoint x="196" y="220" />
        <di:waypoint x="240" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_L2_di" bpmnElement="Flow_L2">
        <di:waypoint x="340" y="220" />
        <di:waypoint x="390" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_L3_di" bpmnElement="Flow_L3">
        <di:waypoint x="490" y="220" />
        <di:waypoint x="540" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_L4_di" bpmnElement="Flow_L4">
        <di:waypoint x="590" y="220" />
        <di:waypoint x="640" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_L6_di" bpmnElement="Flow_L6">
        <di:waypoint x="565" y="195" />
        <di:waypoint x="565" y="100" />
        <di:waypoint x="290" y="100" />
        <di:waypoint x="290" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_L5_di" bpmnElement="Flow_L5">
        <di:waypoint x="665" y="195" />
        <di:waypoint x="665" y="150" />
        <di:waypoint x="740" y="150" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_L7_di" bpmnElement="Flow_L7">
        <di:waypoint x="665" y="245" />
        <di:waypoint x="665" y="290" />
        <di:waypoint x="740" y="290" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_L8_di" bpmnElement="Flow_L8">
        <di:waypoint x="840" y="150" />
        <di:waypoint x="915" y="150" />
        <di:waypoint x="915" y="195" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_L9_di" bpmnElement="Flow_L9">
        <di:waypoint x="840" y="290" />
        <di:waypoint x="915" y="290" />
        <di:waypoint x="915" y="245" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_L10_di" bpmnElement="Flow_L10">
        <di:waypoint x="940" y="220" />
        <di:waypoint x="990" y="220" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""

PURCHASE_APPROVAL = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Purchase" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_Purchase" name="采购申请" isExecutable="false">
    <bpmn:startEvent id="Start_Need" name="提出需求">
      <bpmn:outgoing>Flow_P1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Request" name="填写采购申请">
      <bpmn:incoming>Flow_P1</bpmn:incoming>
      <bpmn:outgoing>Flow_P2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Amount" name="金额 ≥ 5 万？">
      <bpmn:incoming>Flow_P2</bpmn:incoming>
      <bpmn:outgoing>Flow_P3</bpmn:outgoing>
      <bpmn:outgoing>Flow_P4</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="Task_Lead" name="部门负责人审批">
      <bpmn:incoming>Flow_P3</bpmn:incoming>
      <bpmn:outgoing>Flow_P5</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Finance" name="财务审批">
      <bpmn:incoming>Flow_P4</bpmn:incoming>
      <bpmn:outgoing>Flow_P6</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_GM" name="总经理审批">
      <bpmn:incoming>Flow_P6</bpmn:incoming>
      <bpmn:outgoing>Flow_P7</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Merge" name="审批通过">
      <bpmn:incoming>Flow_P5</bpmn:incoming>
      <bpmn:incoming>Flow_P7</bpmn:incoming>
      <bpmn:outgoing>Flow_P8</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:serviceTask id="Task_Quote" name="询价比价">
      <bpmn:incoming>Flow_P8</bpmn:incoming>
      <bpmn:outgoing>Flow_P9</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:serviceTask id="Task_PO" name="生成采购单">
      <bpmn:incoming>Flow_P9</bpmn:incoming>
      <bpmn:outgoing>Flow_P10</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End_PO" name="已下单">
      <bpmn:incoming>Flow_P10</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_P1" sourceRef="Start_Need" targetRef="Task_Request" />
    <bpmn:sequenceFlow id="Flow_P2" sourceRef="Task_Request" targetRef="Gateway_Amount" />
    <bpmn:sequenceFlow id="Flow_P3" name="否（小额）" sourceRef="Gateway_Amount" targetRef="Task_Lead" />
    <bpmn:sequenceFlow id="Flow_P4" name="是（大额）" sourceRef="Gateway_Amount" targetRef="Task_Finance" />
    <bpmn:sequenceFlow id="Flow_P5" sourceRef="Task_Lead" targetRef="Gateway_Merge" />
    <bpmn:sequenceFlow id="Flow_P6" sourceRef="Task_Finance" targetRef="Task_GM" />
    <bpmn:sequenceFlow id="Flow_P7" sourceRef="Task_GM" targetRef="Gateway_Merge" />
    <bpmn:sequenceFlow id="Flow_P8" sourceRef="Gateway_Merge" targetRef="Task_Quote" />
    <bpmn:sequenceFlow id="Flow_P9" sourceRef="Task_Quote" targetRef="Task_PO" />
    <bpmn:sequenceFlow id="Flow_P10" sourceRef="Task_PO" targetRef="End_PO" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Definitions_Purchase_Diagram">
    <bpmndi:BPMNPlane id="Definitions_Purchase_Plane" bpmnElement="Process_Purchase">
      <bpmndi:BPMNShape id="Start_Need_di" bpmnElement="Start_Need">
        <dc:Bounds x="160" y="252" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Request_di" bpmnElement="Task_Request">
        <dc:Bounds x="240" y="230" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Amount_di" bpmnElement="Gateway_Amount" isMarkerVisible="true">
        <dc:Bounds x="390" y="245" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Lead_di" bpmnElement="Task_Lead">
        <dc:Bounds x="490" y="150" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Finance_di" bpmnElement="Task_Finance">
        <dc:Bounds x="490" y="330" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_GM_di" bpmnElement="Task_GM">
        <dc:Bounds x="640" y="330" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Merge_di" bpmnElement="Gateway_Merge" isMarkerVisible="true">
        <dc:Bounds x="800" y="245" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Quote_di" bpmnElement="Task_Quote">
        <dc:Bounds x="900" y="230" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_PO_di" bpmnElement="Task_PO">
        <dc:Bounds x="1050" y="230" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_PO_di" bpmnElement="End_PO">
        <dc:Bounds x="1200" y="252" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_P1_di" bpmnElement="Flow_P1">
        <di:waypoint x="196" y="270" />
        <di:waypoint x="240" y="270" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_P2_di" bpmnElement="Flow_P2">
        <di:waypoint x="340" y="270" />
        <di:waypoint x="390" y="270" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_P3_di" bpmnElement="Flow_P3">
        <di:waypoint x="415" y="245" />
        <di:waypoint x="415" y="190" />
        <di:waypoint x="490" y="190" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_P4_di" bpmnElement="Flow_P4">
        <di:waypoint x="415" y="295" />
        <di:waypoint x="415" y="370" />
        <di:waypoint x="490" y="370" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_P5_di" bpmnElement="Flow_P5">
        <di:waypoint x="590" y="190" />
        <di:waypoint x="825" y="190" />
        <di:waypoint x="825" y="245" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_P6_di" bpmnElement="Flow_P6">
        <di:waypoint x="590" y="370" />
        <di:waypoint x="640" y="370" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_P7_di" bpmnElement="Flow_P7">
        <di:waypoint x="740" y="370" />
        <di:waypoint x="825" y="370" />
        <di:waypoint x="825" y="295" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_P8_di" bpmnElement="Flow_P8">
        <di:waypoint x="850" y="270" />
        <di:waypoint x="900" y="270" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_P9_di" bpmnElement="Flow_P9">
        <di:waypoint x="1000" y="270" />
        <di:waypoint x="1050" y="270" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_P10_di" bpmnElement="Flow_P10">
        <di:waypoint x="1150" y="270" />
        <di:waypoint x="1200" y="270" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""

INCIDENT_ESCALATION = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Incident" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_Incident" name="异常上报" isExecutable="false">
    <bpmn:startEvent id="Start_Detect" name="发现异常">
      <bpmn:outgoing>Flow_I1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Report" name="登记上报">
      <bpmn:incoming>Flow_I1</bpmn:incoming>
      <bpmn:outgoing>Flow_I2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Severity" name="重大异常？">
      <bpmn:incoming>Flow_I2</bpmn:incoming>
      <bpmn:outgoing>Flow_I3</bpmn:outgoing>
      <bpmn:outgoing>Flow_I4</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="Task_Normal" name="常规处置">
      <bpmn:incoming>Flow_I3</bpmn:incoming>
      <bpmn:outgoing>Flow_I5</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Escalate" name="上报管理层">
      <bpmn:incoming>Flow_I4</bpmn:incoming>
      <bpmn:outgoing>Flow_I6</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Emergency" name="应急处置">
      <bpmn:incoming>Flow_I6</bpmn:incoming>
      <bpmn:outgoing>Flow_I7</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Review" name="复盘归档">
      <bpmn:incoming>Flow_I5</bpmn:incoming>
      <bpmn:incoming>Flow_I7</bpmn:incoming>
      <bpmn:outgoing>Flow_I8</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:endEvent id="End_Closed" name="已闭环">
      <bpmn:incoming>Flow_I8</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_I1" sourceRef="Start_Detect" targetRef="Task_Report" />
    <bpmn:sequenceFlow id="Flow_I2" sourceRef="Task_Report" targetRef="Gateway_Severity" />
    <bpmn:sequenceFlow id="Flow_I3" name="否" sourceRef="Gateway_Severity" targetRef="Task_Normal" />
    <bpmn:sequenceFlow id="Flow_I4" name="是" sourceRef="Gateway_Severity" targetRef="Task_Escalate" />
    <bpmn:sequenceFlow id="Flow_I5" sourceRef="Task_Normal" targetRef="Task_Review" />
    <bpmn:sequenceFlow id="Flow_I6" sourceRef="Task_Escalate" targetRef="Task_Emergency" />
    <bpmn:sequenceFlow id="Flow_I7" sourceRef="Task_Emergency" targetRef="Task_Review" />
    <bpmn:sequenceFlow id="Flow_I8" sourceRef="Task_Review" targetRef="End_Closed" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Definitions_Incident_Diagram">
    <bpmndi:BPMNPlane id="Definitions_Incident_Plane" bpmnElement="Process_Incident">
      <bpmndi:BPMNShape id="Start_Detect_di" bpmnElement="Start_Detect">
        <dc:Bounds x="160" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Report_di" bpmnElement="Task_Report">
        <dc:Bounds x="240" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Severity_di" bpmnElement="Gateway_Severity" isMarkerVisible="true">
        <dc:Bounds x="390" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Normal_di" bpmnElement="Task_Normal">
        <dc:Bounds x="490" y="110" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Escalate_di" bpmnElement="Task_Escalate">
        <dc:Bounds x="490" y="260" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Emergency_di" bpmnElement="Task_Emergency">
        <dc:Bounds x="640" y="260" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Review_di" bpmnElement="Task_Review">
        <dc:Bounds x="800" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Closed_di" bpmnElement="End_Closed">
        <dc:Bounds x="950" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_I1_di" bpmnElement="Flow_I1">
        <di:waypoint x="196" y="220" />
        <di:waypoint x="240" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_I2_di" bpmnElement="Flow_I2">
        <di:waypoint x="340" y="220" />
        <di:waypoint x="390" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_I3_di" bpmnElement="Flow_I3">
        <di:waypoint x="415" y="195" />
        <di:waypoint x="415" y="150" />
        <di:waypoint x="490" y="150" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_I4_di" bpmnElement="Flow_I4">
        <di:waypoint x="415" y="245" />
        <di:waypoint x="415" y="300" />
        <di:waypoint x="490" y="300" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_I5_di" bpmnElement="Flow_I5">
        <di:waypoint x="590" y="150" />
        <di:waypoint x="850" y="150" />
        <di:waypoint x="850" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_I6_di" bpmnElement="Flow_I6">
        <di:waypoint x="590" y="300" />
        <di:waypoint x="640" y="300" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_I7_di" bpmnElement="Flow_I7">
        <di:waypoint x="740" y="300" />
        <di:waypoint x="850" y="300" />
        <di:waypoint x="850" y="260" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_I8_di" bpmnElement="Flow_I8">
        <di:waypoint x="900" y="220" />
        <di:waypoint x="950" y="220" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""

SWIMLANE_COLLABORATION = """<?xml version="1.0" encoding="UTF-8"?>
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

FEATURE_DELIVERY = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Feature" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_Feature" name="需求交付" isExecutable="false">
    <bpmn:startEvent id="Start_Feature" name="需求提出">
      <bpmn:outgoing>Flow_F1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Review" name="需求评审">
      <bpmn:incoming>Flow_F1</bpmn:incoming>
      <bpmn:outgoing>Flow_F2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Accept" name="评审通过？">
      <bpmn:incoming>Flow_F2</bpmn:incoming>
      <bpmn:outgoing>Flow_F3</bpmn:outgoing>
      <bpmn:outgoing>Flow_F4</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:endEvent id="End_Rejected" name="不予排期">
      <bpmn:incoming>Flow_F4</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:userTask id="Task_Plan" name="排期拆分">
      <bpmn:incoming>Flow_F3</bpmn:incoming>
      <bpmn:outgoing>Flow_F5</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Code" name="开发实现">
      <bpmn:incoming>Flow_F5</bpmn:incoming>
      <bpmn:incoming>Flow_F9</bpmn:incoming>
      <bpmn:outgoing>Flow_F6</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Merge" name="代码评审与合并">
      <bpmn:incoming>Flow_F6</bpmn:incoming>
      <bpmn:outgoing>Flow_F7</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_QA" name="测试验证">
      <bpmn:incoming>Flow_F7</bpmn:incoming>
      <bpmn:outgoing>Flow_F8</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_QA" name="测试通过？">
      <bpmn:incoming>Flow_F8</bpmn:incoming>
      <bpmn:outgoing>Flow_F9</bpmn:outgoing>
      <bpmn:outgoing>Flow_F10</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:serviceTask id="Task_Deploy" name="上线发布">
      <bpmn:incoming>Flow_F10</bpmn:incoming>
      <bpmn:outgoing>Flow_F11</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End_Done" name="已交付">
      <bpmn:incoming>Flow_F11</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_F1" sourceRef="Start_Feature" targetRef="Task_Review" />
    <bpmn:sequenceFlow id="Flow_F2" sourceRef="Task_Review" targetRef="Gateway_Accept" />
    <bpmn:sequenceFlow id="Flow_F3" name="通过" sourceRef="Gateway_Accept" targetRef="Task_Plan" />
    <bpmn:sequenceFlow id="Flow_F4" name="不通过" sourceRef="Gateway_Accept" targetRef="End_Rejected" />
    <bpmn:sequenceFlow id="Flow_F5" sourceRef="Task_Plan" targetRef="Task_Code" />
    <bpmn:sequenceFlow id="Flow_F6" sourceRef="Task_Code" targetRef="Task_Merge" />
    <bpmn:sequenceFlow id="Flow_F7" sourceRef="Task_Merge" targetRef="Task_QA" />
    <bpmn:sequenceFlow id="Flow_F8" sourceRef="Task_QA" targetRef="Gateway_QA" />
    <bpmn:sequenceFlow id="Flow_F9" name="退回修改" sourceRef="Gateway_QA" targetRef="Task_Code" />
    <bpmn:sequenceFlow id="Flow_F10" name="通过" sourceRef="Gateway_QA" targetRef="Task_Deploy" />
    <bpmn:sequenceFlow id="Flow_F11" sourceRef="Task_Deploy" targetRef="End_Done" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Definitions_Feature_Diagram">
    <bpmndi:BPMNPlane id="Definitions_Feature_Plane" bpmnElement="Process_Feature">
      <bpmndi:BPMNShape id="Start_Feature_di" bpmnElement="Start_Feature">
        <dc:Bounds x="160" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Review_di" bpmnElement="Task_Review">
        <dc:Bounds x="240" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Accept_di" bpmnElement="Gateway_Accept" isMarkerVisible="true">
        <dc:Bounds x="390" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Rejected_di" bpmnElement="End_Rejected">
        <dc:Bounds x="397" y="330" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Plan_di" bpmnElement="Task_Plan">
        <dc:Bounds x="490" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Code_di" bpmnElement="Task_Code">
        <dc:Bounds x="640" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Merge_di" bpmnElement="Task_Merge">
        <dc:Bounds x="790" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_QA_di" bpmnElement="Task_QA">
        <dc:Bounds x="940" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_QA_di" bpmnElement="Gateway_QA" isMarkerVisible="true">
        <dc:Bounds x="1090" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Deploy_di" bpmnElement="Task_Deploy">
        <dc:Bounds x="1190" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Done_di" bpmnElement="End_Done">
        <dc:Bounds x="1340" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_F1_di" bpmnElement="Flow_F1">
        <di:waypoint x="196" y="220" />
        <di:waypoint x="240" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_F2_di" bpmnElement="Flow_F2">
        <di:waypoint x="340" y="220" />
        <di:waypoint x="390" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_F3_di" bpmnElement="Flow_F3">
        <di:waypoint x="440" y="220" />
        <di:waypoint x="490" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_F4_di" bpmnElement="Flow_F4">
        <di:waypoint x="415" y="245" />
        <di:waypoint x="415" y="348" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_F5_di" bpmnElement="Flow_F5">
        <di:waypoint x="590" y="220" />
        <di:waypoint x="640" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_F6_di" bpmnElement="Flow_F6">
        <di:waypoint x="740" y="220" />
        <di:waypoint x="790" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_F7_di" bpmnElement="Flow_F7">
        <di:waypoint x="890" y="220" />
        <di:waypoint x="940" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_F8_di" bpmnElement="Flow_F8">
        <di:waypoint x="1040" y="220" />
        <di:waypoint x="1090" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_F9_di" bpmnElement="Flow_F9">
        <di:waypoint x="1115" y="245" />
        <di:waypoint x="1115" y="330" />
        <di:waypoint x="690" y="330" />
        <di:waypoint x="690" y="260" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_F10_di" bpmnElement="Flow_F10">
        <di:waypoint x="1140" y="220" />
        <di:waypoint x="1190" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_F11_di" bpmnElement="Flow_F11">
        <di:waypoint x="1290" y="220" />
        <di:waypoint x="1340" y="220" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""

BUG_TRIAGE = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Bug" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_Bug" name="缺陷闭环" isExecutable="false">
    <bpmn:startEvent id="Start_Bug" name="发现缺陷">
      <bpmn:outgoing>Flow_B1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_File" name="提交缺陷单">
      <bpmn:incoming>Flow_B1</bpmn:incoming>
      <bpmn:outgoing>Flow_B2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Assign" name="分派处理人">
      <bpmn:incoming>Flow_B2</bpmn:incoming>
      <bpmn:outgoing>Flow_B3</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Fix" name="定位与修复">
      <bpmn:incoming>Flow_B3</bpmn:incoming>
      <bpmn:incoming>Flow_B7</bpmn:incoming>
      <bpmn:outgoing>Flow_B4</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Verify" name="回归验证">
      <bpmn:incoming>Flow_B4</bpmn:incoming>
      <bpmn:outgoing>Flow_B5</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Verify" name="验证通过？">
      <bpmn:incoming>Flow_B5</bpmn:incoming>
      <bpmn:outgoing>Flow_B6</bpmn:outgoing>
      <bpmn:outgoing>Flow_B7</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:endEvent id="End_Closed" name="已关闭">
      <bpmn:incoming>Flow_B6</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_B1" sourceRef="Start_Bug" targetRef="Task_File" />
    <bpmn:sequenceFlow id="Flow_B2" sourceRef="Task_File" targetRef="Task_Assign" />
    <bpmn:sequenceFlow id="Flow_B3" sourceRef="Task_Assign" targetRef="Task_Fix" />
    <bpmn:sequenceFlow id="Flow_B4" sourceRef="Task_Fix" targetRef="Task_Verify" />
    <bpmn:sequenceFlow id="Flow_B5" sourceRef="Task_Verify" targetRef="Gateway_Verify" />
    <bpmn:sequenceFlow id="Flow_B6" name="通过" sourceRef="Gateway_Verify" targetRef="End_Closed" />
    <bpmn:sequenceFlow id="Flow_B7" name="重开" sourceRef="Gateway_Verify" targetRef="Task_Fix" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Definitions_Bug_Diagram">
    <bpmndi:BPMNPlane id="Definitions_Bug_Plane" bpmnElement="Process_Bug">
      <bpmndi:BPMNShape id="Start_Bug_di" bpmnElement="Start_Bug">
        <dc:Bounds x="160" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_File_di" bpmnElement="Task_File">
        <dc:Bounds x="240" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Assign_di" bpmnElement="Task_Assign">
        <dc:Bounds x="390" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Fix_di" bpmnElement="Task_Fix">
        <dc:Bounds x="540" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Verify_di" bpmnElement="Task_Verify">
        <dc:Bounds x="690" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Verify_di" bpmnElement="Gateway_Verify" isMarkerVisible="true">
        <dc:Bounds x="840" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Closed_di" bpmnElement="End_Closed">
        <dc:Bounds x="940" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_B1_di" bpmnElement="Flow_B1">
        <di:waypoint x="196" y="220" />
        <di:waypoint x="240" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_B2_di" bpmnElement="Flow_B2">
        <di:waypoint x="340" y="220" />
        <di:waypoint x="390" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_B3_di" bpmnElement="Flow_B3">
        <di:waypoint x="490" y="220" />
        <di:waypoint x="540" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_B4_di" bpmnElement="Flow_B4">
        <di:waypoint x="640" y="220" />
        <di:waypoint x="690" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_B5_di" bpmnElement="Flow_B5">
        <di:waypoint x="790" y="220" />
        <di:waypoint x="840" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_B6_di" bpmnElement="Flow_B6">
        <di:waypoint x="890" y="220" />
        <di:waypoint x="940" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_B7_di" bpmnElement="Flow_B7">
        <di:waypoint x="865" y="245" />
        <di:waypoint x="865" y="320" />
        <di:waypoint x="590" y="320" />
        <di:waypoint x="590" y="260" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""

RELEASE_ROLLBACK = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Release" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_Release" name="发布与回滚" isExecutable="false">
    <bpmn:startEvent id="Start_Release" name="准备发布">
      <bpmn:outgoing>Flow_R1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Approve" name="发布审批">
      <bpmn:incoming>Flow_R1</bpmn:incoming>
      <bpmn:outgoing>Flow_R2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:serviceTask id="Task_Canary" name="灰度发布">
      <bpmn:incoming>Flow_R2</bpmn:incoming>
      <bpmn:outgoing>Flow_R3</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:userTask id="Task_Watch" name="观察指标">
      <bpmn:incoming>Flow_R3</bpmn:incoming>
      <bpmn:outgoing>Flow_R4</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Health" name="指标正常？">
      <bpmn:incoming>Flow_R4</bpmn:incoming>
      <bpmn:outgoing>Flow_R5</bpmn:outgoing>
      <bpmn:outgoing>Flow_R6</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:serviceTask id="Task_Full" name="全量发布">
      <bpmn:incoming>Flow_R5</bpmn:incoming>
      <bpmn:outgoing>Flow_R7</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:serviceTask id="Task_Rollback" name="回滚上一版本">
      <bpmn:incoming>Flow_R6</bpmn:incoming>
      <bpmn:outgoing>Flow_R8</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End_Released" name="发布完成">
      <bpmn:incoming>Flow_R7</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:endEvent id="End_RolledBack" name="已回滚">
      <bpmn:incoming>Flow_R8</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_R1" sourceRef="Start_Release" targetRef="Task_Approve" />
    <bpmn:sequenceFlow id="Flow_R2" sourceRef="Task_Approve" targetRef="Task_Canary" />
    <bpmn:sequenceFlow id="Flow_R3" sourceRef="Task_Canary" targetRef="Task_Watch" />
    <bpmn:sequenceFlow id="Flow_R4" sourceRef="Task_Watch" targetRef="Gateway_Health" />
    <bpmn:sequenceFlow id="Flow_R5" name="正常" sourceRef="Gateway_Health" targetRef="Task_Full" />
    <bpmn:sequenceFlow id="Flow_R6" name="异常" sourceRef="Gateway_Health" targetRef="Task_Rollback" />
    <bpmn:sequenceFlow id="Flow_R7" sourceRef="Task_Full" targetRef="End_Released" />
    <bpmn:sequenceFlow id="Flow_R8" sourceRef="Task_Rollback" targetRef="End_RolledBack" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Definitions_Release_Diagram">
    <bpmndi:BPMNPlane id="Definitions_Release_Plane" bpmnElement="Process_Release">
      <bpmndi:BPMNShape id="Start_Release_di" bpmnElement="Start_Release">
        <dc:Bounds x="160" y="182" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Approve_di" bpmnElement="Task_Approve">
        <dc:Bounds x="240" y="160" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Canary_di" bpmnElement="Task_Canary">
        <dc:Bounds x="390" y="160" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Watch_di" bpmnElement="Task_Watch">
        <dc:Bounds x="540" y="160" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Health_di" bpmnElement="Gateway_Health" isMarkerVisible="true">
        <dc:Bounds x="690" y="175" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Full_di" bpmnElement="Task_Full">
        <dc:Bounds x="790" y="100" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Rollback_di" bpmnElement="Task_Rollback">
        <dc:Bounds x="790" y="250" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Released_di" bpmnElement="End_Released">
        <dc:Bounds x="940" y="122" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_RolledBack_di" bpmnElement="End_RolledBack">
        <dc:Bounds x="940" y="272" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_R1_di" bpmnElement="Flow_R1">
        <di:waypoint x="196" y="200" />
        <di:waypoint x="240" y="200" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_R2_di" bpmnElement="Flow_R2">
        <di:waypoint x="340" y="200" />
        <di:waypoint x="390" y="200" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_R3_di" bpmnElement="Flow_R3">
        <di:waypoint x="490" y="200" />
        <di:waypoint x="540" y="200" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_R4_di" bpmnElement="Flow_R4">
        <di:waypoint x="640" y="200" />
        <di:waypoint x="690" y="200" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_R5_di" bpmnElement="Flow_R5">
        <di:waypoint x="715" y="175" />
        <di:waypoint x="715" y="140" />
        <di:waypoint x="790" y="140" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_R6_di" bpmnElement="Flow_R6">
        <di:waypoint x="715" y="225" />
        <di:waypoint x="715" y="290" />
        <di:waypoint x="790" y="290" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_R7_di" bpmnElement="Flow_R7">
        <di:waypoint x="890" y="140" />
        <di:waypoint x="940" y="140" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_R8_di" bpmnElement="Flow_R8">
        <di:waypoint x="890" y="290" />
        <di:waypoint x="940" y="290" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""

__all__ = [
    "APPROVAL",
    "BUG_TRIAGE",
    "FEATURE_DELIVERY",
    "INCIDENT_ESCALATION",
    "LEAVE_REQUEST",
    "ORDER_TO_CASH",
    "PURCHASE_APPROVAL",
    "RELEASE_ROLLBACK",
    "SWIMLANE_COLLABORATION",
]
