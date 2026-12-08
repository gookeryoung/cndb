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
        <di:waypoint x="415" y="330" />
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

ONBOARDING = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Onboarding" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_Onboarding" name="员工入职" isExecutable="false">
    <bpmn:startEvent id="Start_Offer" name="发出 Offer">
      <bpmn:outgoing>Flow_N1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Accept" name="接受 Offer">
      <bpmn:incoming>Flow_N1</bpmn:incoming>
      <bpmn:outgoing>Flow_N2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Check" name="背景核查通过？">
      <bpmn:incoming>Flow_N2</bpmn:incoming>
      <bpmn:outgoing>Flow_N3</bpmn:outgoing>
      <bpmn:outgoing>Flow_N4</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:endEvent id="End_Reject" name="终止入职">
      <bpmn:incoming>Flow_N4</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:parallelGateway id="Gateway_Fork" name="并行准备">
      <bpmn:incoming>Flow_N3</bpmn:incoming>
      <bpmn:outgoing>Flow_N5</bpmn:outgoing>
      <bpmn:outgoing>Flow_N6</bpmn:outgoing>
      <bpmn:outgoing>Flow_N7</bpmn:outgoing>
    </bpmn:parallelGateway>
    <bpmn:serviceTask id="Task_IT" name="开通账号与设备">
      <bpmn:incoming>Flow_N5</bpmn:incoming>
      <bpmn:outgoing>Flow_N8</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:userTask id="Task_Admin" name="准备工位与门禁">
      <bpmn:incoming>Flow_N6</bpmn:incoming>
      <bpmn:outgoing>Flow_N9</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Train" name="安排入职培训">
      <bpmn:incoming>Flow_N7</bpmn:incoming>
      <bpmn:outgoing>Flow_N10</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:parallelGateway id="Gateway_Join" name="到岗就绪">
      <bpmn:incoming>Flow_N8</bpmn:incoming>
      <bpmn:incoming>Flow_N9</bpmn:incoming>
      <bpmn:incoming>Flow_N10</bpmn:incoming>
      <bpmn:outgoing>Flow_N11</bpmn:outgoing>
    </bpmn:parallelGateway>
    <bpmn:userTask id="Task_Probation" name="试用期评估">
      <bpmn:incoming>Flow_N11</bpmn:incoming>
      <bpmn:outgoing>Flow_N12</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:endEvent id="End_Onboard" name="已入职">
      <bpmn:incoming>Flow_N12</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_N1" sourceRef="Start_Offer" targetRef="Task_Accept" />
    <bpmn:sequenceFlow id="Flow_N2" sourceRef="Task_Accept" targetRef="Gateway_Check" />
    <bpmn:sequenceFlow id="Flow_N3" name="通过" sourceRef="Gateway_Check" targetRef="Gateway_Fork" />
    <bpmn:sequenceFlow id="Flow_N4" name="不通过" sourceRef="Gateway_Check" targetRef="End_Reject" />
    <bpmn:sequenceFlow id="Flow_N5" sourceRef="Gateway_Fork" targetRef="Task_IT" />
    <bpmn:sequenceFlow id="Flow_N6" sourceRef="Gateway_Fork" targetRef="Task_Admin" />
    <bpmn:sequenceFlow id="Flow_N7" sourceRef="Gateway_Fork" targetRef="Task_Train" />
    <bpmn:sequenceFlow id="Flow_N8" sourceRef="Task_IT" targetRef="Gateway_Join" />
    <bpmn:sequenceFlow id="Flow_N9" sourceRef="Task_Admin" targetRef="Gateway_Join" />
    <bpmn:sequenceFlow id="Flow_N10" sourceRef="Task_Train" targetRef="Gateway_Join" />
    <bpmn:sequenceFlow id="Flow_N11" sourceRef="Gateway_Join" targetRef="Task_Probation" />
    <bpmn:sequenceFlow id="Flow_N12" sourceRef="Task_Probation" targetRef="End_Onboard" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Definitions_Onboarding_Diagram">
    <bpmndi:BPMNPlane id="Definitions_Onboarding_Plane" bpmnElement="Process_Onboarding">
      <bpmndi:BPMNShape id="Start_Offer_di" bpmnElement="Start_Offer">
        <dc:Bounds x="150" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Accept_di" bpmnElement="Task_Accept">
        <dc:Bounds x="230" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Check_di" bpmnElement="Gateway_Check" isMarkerVisible="true">
        <dc:Bounds x="380" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Reject_di" bpmnElement="End_Reject">
        <dc:Bounds x="387" y="330" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Fork_di" bpmnElement="Gateway_Fork">
        <dc:Bounds x="480" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_IT_di" bpmnElement="Task_IT">
        <dc:Bounds x="580" y="80" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Admin_di" bpmnElement="Task_Admin">
        <dc:Bounds x="580" y="210" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Train_di" bpmnElement="Task_Train">
        <dc:Bounds x="580" y="340" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Join_di" bpmnElement="Gateway_Join">
        <dc:Bounds x="830" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Probation_di" bpmnElement="Task_Probation">
        <dc:Bounds x="930" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Onboard_di" bpmnElement="End_Onboard">
        <dc:Bounds x="1080" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_N1_di" bpmnElement="Flow_N1">
        <di:waypoint x="186" y="220" />
        <di:waypoint x="230" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_N2_di" bpmnElement="Flow_N2">
        <di:waypoint x="330" y="220" />
        <di:waypoint x="380" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_N3_di" bpmnElement="Flow_N3">
        <di:waypoint x="430" y="220" />
        <di:waypoint x="480" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_N4_di" bpmnElement="Flow_N4">
        <di:waypoint x="405" y="245" />
        <di:waypoint x="405" y="330" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_N5_di" bpmnElement="Flow_N5">
        <di:waypoint x="505" y="195" />
        <di:waypoint x="505" y="120" />
        <di:waypoint x="580" y="120" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_N6_di" bpmnElement="Flow_N6">
        <di:waypoint x="530" y="220" />
        <di:waypoint x="530" y="250" />
        <di:waypoint x="580" y="250" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_N7_di" bpmnElement="Flow_N7">
        <di:waypoint x="505" y="245" />
        <di:waypoint x="505" y="380" />
        <di:waypoint x="580" y="380" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_N8_di" bpmnElement="Flow_N8">
        <di:waypoint x="680" y="120" />
        <di:waypoint x="855" y="120" />
        <di:waypoint x="855" y="195" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_N9_di" bpmnElement="Flow_N9">
        <di:waypoint x="680" y="250" />
        <di:waypoint x="855" y="250" />
        <di:waypoint x="855" y="245" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_N10_di" bpmnElement="Flow_N10">
        <di:waypoint x="680" y="380" />
        <di:waypoint x="855" y="380" />
        <di:waypoint x="855" y="245" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_N11_di" bpmnElement="Flow_N11">
        <di:waypoint x="880" y="220" />
        <di:waypoint x="930" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_N12_di" bpmnElement="Flow_N12">
        <di:waypoint x="1030" y="220" />
        <di:waypoint x="1080" y="220" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""

CUSTOMER_SUPPORT = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Support" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_Support" name="客户工单" isExecutable="false">
    <bpmn:startEvent id="Start_Ticket" name="收到工单">
      <bpmn:outgoing>Flow_T1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Log" name="登记工单">
      <bpmn:incoming>Flow_T1</bpmn:incoming>
      <bpmn:outgoing>Flow_T2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Type" name="工单类型？">
      <bpmn:incoming>Flow_T2</bpmn:incoming>
      <bpmn:outgoing>Flow_T3</bpmn:outgoing>
      <bpmn:outgoing>Flow_T4</bpmn:outgoing>
      <bpmn:outgoing>Flow_T5</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="Task_Consult" name="咨询答复">
      <bpmn:incoming>Flow_T3</bpmn:incoming>
      <bpmn:outgoing>Flow_T6</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Complaint" name="投诉处理">
      <bpmn:incoming>Flow_T4</bpmn:incoming>
      <bpmn:outgoing>Flow_T7</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Incident" name="故障排查">
      <bpmn:incoming>Flow_T5</bpmn:incoming>
      <bpmn:outgoing>Flow_T8</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Merge" name="处置完成">
      <bpmn:incoming>Flow_T6</bpmn:incoming>
      <bpmn:incoming>Flow_T7</bpmn:incoming>
      <bpmn:incoming>Flow_T8</bpmn:incoming>
      <bpmn:outgoing>Flow_T9</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="Task_Follow" name="客户回访">
      <bpmn:incoming>Flow_T9</bpmn:incoming>
      <bpmn:incoming>Flow_T13</bpmn:incoming>
      <bpmn:outgoing>Flow_T10</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Ok" name="客户满意？">
      <bpmn:incoming>Flow_T10</bpmn:incoming>
      <bpmn:outgoing>Flow_T11</bpmn:outgoing>
      <bpmn:outgoing>Flow_T12</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:endEvent id="End_Closed" name="已关闭">
      <bpmn:incoming>Flow_T11</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:userTask id="Task_Escalate" name="升级处理">
      <bpmn:incoming>Flow_T12</bpmn:incoming>
      <bpmn:outgoing>Flow_T13</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:sequenceFlow id="Flow_T1" sourceRef="Start_Ticket" targetRef="Task_Log" />
    <bpmn:sequenceFlow id="Flow_T2" sourceRef="Task_Log" targetRef="Gateway_Type" />
    <bpmn:sequenceFlow id="Flow_T3" name="咨询" sourceRef="Gateway_Type" targetRef="Task_Consult" />
    <bpmn:sequenceFlow id="Flow_T4" name="投诉" sourceRef="Gateway_Type" targetRef="Task_Complaint" />
    <bpmn:sequenceFlow id="Flow_T5" name="故障" sourceRef="Gateway_Type" targetRef="Task_Incident" />
    <bpmn:sequenceFlow id="Flow_T6" sourceRef="Task_Consult" targetRef="Gateway_Merge" />
    <bpmn:sequenceFlow id="Flow_T7" sourceRef="Task_Complaint" targetRef="Gateway_Merge" />
    <bpmn:sequenceFlow id="Flow_T8" sourceRef="Task_Incident" targetRef="Gateway_Merge" />
    <bpmn:sequenceFlow id="Flow_T9" sourceRef="Gateway_Merge" targetRef="Task_Follow" />
    <bpmn:sequenceFlow id="Flow_T10" sourceRef="Task_Follow" targetRef="Gateway_Ok" />
    <bpmn:sequenceFlow id="Flow_T11" name="是" sourceRef="Gateway_Ok" targetRef="End_Closed" />
    <bpmn:sequenceFlow id="Flow_T12" name="否" sourceRef="Gateway_Ok" targetRef="Task_Escalate" />
    <bpmn:sequenceFlow id="Flow_T13" sourceRef="Task_Escalate" targetRef="Task_Follow" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Definitions_Support_Diagram">
    <bpmndi:BPMNPlane id="Definitions_Support_Plane" bpmnElement="Process_Support">
      <bpmndi:BPMNShape id="Start_Ticket_di" bpmnElement="Start_Ticket">
        <dc:Bounds x="150" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Log_di" bpmnElement="Task_Log">
        <dc:Bounds x="230" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Type_di" bpmnElement="Gateway_Type" isMarkerVisible="true">
        <dc:Bounds x="380" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Consult_di" bpmnElement="Task_Consult">
        <dc:Bounds x="480" y="70" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Complaint_di" bpmnElement="Task_Complaint">
        <dc:Bounds x="480" y="200" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Incident_di" bpmnElement="Task_Incident">
        <dc:Bounds x="480" y="330" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Merge_di" bpmnElement="Gateway_Merge" isMarkerVisible="true">
        <dc:Bounds x="640" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Follow_di" bpmnElement="Task_Follow">
        <dc:Bounds x="740" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Ok_di" bpmnElement="Gateway_Ok" isMarkerVisible="true">
        <dc:Bounds x="890" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Closed_di" bpmnElement="End_Closed">
        <dc:Bounds x="990" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Escalate_di" bpmnElement="Task_Escalate">
        <dc:Bounds x="890" y="320" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_T1_di" bpmnElement="Flow_T1">
        <di:waypoint x="186" y="220" />
        <di:waypoint x="230" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_T2_di" bpmnElement="Flow_T2">
        <di:waypoint x="330" y="220" />
        <di:waypoint x="380" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_T3_di" bpmnElement="Flow_T3">
        <di:waypoint x="405" y="195" />
        <di:waypoint x="405" y="110" />
        <di:waypoint x="480" y="110" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_T4_di" bpmnElement="Flow_T4">
        <di:waypoint x="430" y="220" />
        <di:waypoint x="480" y="240" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_T5_di" bpmnElement="Flow_T5">
        <di:waypoint x="405" y="245" />
        <di:waypoint x="405" y="370" />
        <di:waypoint x="480" y="370" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_T6_di" bpmnElement="Flow_T6">
        <di:waypoint x="580" y="110" />
        <di:waypoint x="665" y="110" />
        <di:waypoint x="665" y="195" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_T7_di" bpmnElement="Flow_T7">
        <di:waypoint x="580" y="240" />
        <di:waypoint x="600" y="240" />
        <di:waypoint x="600" y="220" />
        <di:waypoint x="640" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_T8_di" bpmnElement="Flow_T8">
        <di:waypoint x="580" y="370" />
        <di:waypoint x="665" y="370" />
        <di:waypoint x="665" y="245" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_T9_di" bpmnElement="Flow_T9">
        <di:waypoint x="690" y="220" />
        <di:waypoint x="740" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_T10_di" bpmnElement="Flow_T10">
        <di:waypoint x="840" y="220" />
        <di:waypoint x="890" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_T11_di" bpmnElement="Flow_T11">
        <di:waypoint x="940" y="220" />
        <di:waypoint x="990" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_T12_di" bpmnElement="Flow_T12">
        <di:waypoint x="915" y="245" />
        <di:waypoint x="915" y="320" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_T13_di" bpmnElement="Flow_T13">
        <di:waypoint x="990" y="360" />
        <di:waypoint x="1030" y="360" />
        <di:waypoint x="1030" y="280" />
        <di:waypoint x="800" y="280" />
        <di:waypoint x="800" y="260" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""

CONTRACT_REVIEW = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Contract" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_Contract" name="合同评审" isExecutable="false">
    <bpmn:startEvent id="Start_Draft" name="起草合同">
      <bpmn:outgoing>Flow_C1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Draft" name="拟稿">
      <bpmn:incoming>Flow_C1</bpmn:incoming>
      <bpmn:incoming>Flow_C12</bpmn:incoming>
      <bpmn:outgoing>Flow_C2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:parallelGateway id="Gateway_Fork" name="并行会签">
      <bpmn:incoming>Flow_C2</bpmn:incoming>
      <bpmn:outgoing>Flow_C3</bpmn:outgoing>
      <bpmn:outgoing>Flow_C4</bpmn:outgoing>
      <bpmn:outgoing>Flow_C5</bpmn:outgoing>
    </bpmn:parallelGateway>
    <bpmn:userTask id="Task_Legal" name="法务审核">
      <bpmn:incoming>Flow_C3</bpmn:incoming>
      <bpmn:outgoing>Flow_C6</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Finance" name="财务审核">
      <bpmn:incoming>Flow_C4</bpmn:incoming>
      <bpmn:outgoing>Flow_C7</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Business" name="业务审核">
      <bpmn:incoming>Flow_C5</bpmn:incoming>
      <bpmn:outgoing>Flow_C8</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:parallelGateway id="Gateway_Join" name="会签汇总">
      <bpmn:incoming>Flow_C6</bpmn:incoming>
      <bpmn:incoming>Flow_C7</bpmn:incoming>
      <bpmn:incoming>Flow_C8</bpmn:incoming>
      <bpmn:outgoing>Flow_C9</bpmn:outgoing>
    </bpmn:parallelGateway>
    <bpmn:exclusiveGateway id="Gateway_Pass" name="全部通过？">
      <bpmn:incoming>Flow_C9</bpmn:incoming>
      <bpmn:outgoing>Flow_C10</bpmn:outgoing>
      <bpmn:outgoing>Flow_C11</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:serviceTask id="Task_Sign" name="签署归档">
      <bpmn:incoming>Flow_C10</bpmn:incoming>
      <bpmn:outgoing>Flow_C13</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End_Signed" name="已签署">
      <bpmn:incoming>Flow_C13</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:userTask id="Task_Revise" name="修订后重新会签">
      <bpmn:incoming>Flow_C11</bpmn:incoming>
      <bpmn:outgoing>Flow_C12</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:sequenceFlow id="Flow_C1" sourceRef="Start_Draft" targetRef="Task_Draft" />
    <bpmn:sequenceFlow id="Flow_C2" sourceRef="Task_Draft" targetRef="Gateway_Fork" />
    <bpmn:sequenceFlow id="Flow_C3" sourceRef="Gateway_Fork" targetRef="Task_Legal" />
    <bpmn:sequenceFlow id="Flow_C4" sourceRef="Gateway_Fork" targetRef="Task_Finance" />
    <bpmn:sequenceFlow id="Flow_C5" sourceRef="Gateway_Fork" targetRef="Task_Business" />
    <bpmn:sequenceFlow id="Flow_C6" sourceRef="Task_Legal" targetRef="Gateway_Join" />
    <bpmn:sequenceFlow id="Flow_C7" sourceRef="Task_Finance" targetRef="Gateway_Join" />
    <bpmn:sequenceFlow id="Flow_C8" sourceRef="Task_Business" targetRef="Gateway_Join" />
    <bpmn:sequenceFlow id="Flow_C9" sourceRef="Gateway_Join" targetRef="Gateway_Pass" />
    <bpmn:sequenceFlow id="Flow_C10" name="是" sourceRef="Gateway_Pass" targetRef="Task_Sign" />
    <bpmn:sequenceFlow id="Flow_C11" name="否" sourceRef="Gateway_Pass" targetRef="Task_Revise" />
    <bpmn:sequenceFlow id="Flow_C12" sourceRef="Task_Revise" targetRef="Task_Draft" />
    <bpmn:sequenceFlow id="Flow_C13" sourceRef="Task_Sign" targetRef="End_Signed" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Definitions_Contract_Diagram">
    <bpmndi:BPMNPlane id="Definitions_Contract_Plane" bpmnElement="Process_Contract">
      <bpmndi:BPMNShape id="Start_Draft_di" bpmnElement="Start_Draft">
        <dc:Bounds x="150" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Draft_di" bpmnElement="Task_Draft">
        <dc:Bounds x="230" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Fork_di" bpmnElement="Gateway_Fork">
        <dc:Bounds x="380" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Legal_di" bpmnElement="Task_Legal">
        <dc:Bounds x="480" y="70" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Finance_di" bpmnElement="Task_Finance">
        <dc:Bounds x="480" y="200" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Business_di" bpmnElement="Task_Business">
        <dc:Bounds x="480" y="330" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Join_di" bpmnElement="Gateway_Join">
        <dc:Bounds x="640" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Pass_di" bpmnElement="Gateway_Pass" isMarkerVisible="true">
        <dc:Bounds x="790" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Sign_di" bpmnElement="Task_Sign">
        <dc:Bounds x="940" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Signed_di" bpmnElement="End_Signed">
        <dc:Bounds x="1090" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Revise_di" bpmnElement="Task_Revise">
        <dc:Bounds x="790" y="330" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_C1_di" bpmnElement="Flow_C1">
        <di:waypoint x="186" y="220" />
        <di:waypoint x="230" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_C2_di" bpmnElement="Flow_C2">
        <di:waypoint x="330" y="220" />
        <di:waypoint x="380" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_C3_di" bpmnElement="Flow_C3">
        <di:waypoint x="405" y="195" />
        <di:waypoint x="405" y="110" />
        <di:waypoint x="480" y="110" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_C4_di" bpmnElement="Flow_C4">
        <di:waypoint x="430" y="220" />
        <di:waypoint x="480" y="240" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_C5_di" bpmnElement="Flow_C5">
        <di:waypoint x="405" y="245" />
        <di:waypoint x="405" y="370" />
        <di:waypoint x="480" y="370" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_C6_di" bpmnElement="Flow_C6">
        <di:waypoint x="580" y="110" />
        <di:waypoint x="665" y="110" />
        <di:waypoint x="665" y="195" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_C7_di" bpmnElement="Flow_C7">
        <di:waypoint x="580" y="240" />
        <di:waypoint x="600" y="240" />
        <di:waypoint x="600" y="220" />
        <di:waypoint x="640" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_C8_di" bpmnElement="Flow_C8">
        <di:waypoint x="580" y="370" />
        <di:waypoint x="665" y="370" />
        <di:waypoint x="665" y="245" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_C9_di" bpmnElement="Flow_C9">
        <di:waypoint x="690" y="220" />
        <di:waypoint x="790" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_C10_di" bpmnElement="Flow_C10">
        <di:waypoint x="840" y="220" />
        <di:waypoint x="940" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_C11_di" bpmnElement="Flow_C11">
        <di:waypoint x="815" y="245" />
        <di:waypoint x="815" y="330" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_C12_di" bpmnElement="Flow_C12">
        <di:waypoint x="790" y="370" />
        <di:waypoint x="760" y="370" />
        <di:waypoint x="760" y="300" />
        <di:waypoint x="300" y="300" />
        <di:waypoint x="300" y="260" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_C13_di" bpmnElement="Flow_C13">
        <di:waypoint x="1040" y="220" />
        <di:waypoint x="1090" y="220" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""

EXPENSE_REIMBURSEMENT = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Expense" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_Expense" name="费用报销" isExecutable="false">
    <bpmn:startEvent id="Start_Expense" name="提交报销">
      <bpmn:outgoing>Flow_E1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Submit" name="填写报销单">
      <bpmn:incoming>Flow_E1</bpmn:incoming>
      <bpmn:outgoing>Flow_E2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:serviceTask id="Task_Check" name="票据校验">
      <bpmn:incoming>Flow_E2</bpmn:incoming>
      <bpmn:outgoing>Flow_E3</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:exclusiveGateway id="Gateway_Amount" name="金额 ≥ 5000？">
      <bpmn:incoming>Flow_E3</bpmn:incoming>
      <bpmn:outgoing>Flow_E4</bpmn:outgoing>
      <bpmn:outgoing>Flow_E5</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="Task_Leader" name="直属上级审批">
      <bpmn:incoming>Flow_E4</bpmn:incoming>
      <bpmn:outgoing>Flow_E6</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Finance" name="财务审批">
      <bpmn:incoming>Flow_E5</bpmn:incoming>
      <bpmn:outgoing>Flow_E7</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Merge" name="审批通过？">
      <bpmn:incoming>Flow_E6</bpmn:incoming>
      <bpmn:incoming>Flow_E7</bpmn:incoming>
      <bpmn:outgoing>Flow_E8</bpmn:outgoing>
      <bpmn:outgoing>Flow_E9</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:serviceTask id="Task_Pay" name="打款">
      <bpmn:incoming>Flow_E8</bpmn:incoming>
      <bpmn:outgoing>Flow_E10</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End_Paid" name="已打款">
      <bpmn:incoming>Flow_E10</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:endEvent id="End_Reject" name="退回补充">
      <bpmn:incoming>Flow_E9</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_E1" sourceRef="Start_Expense" targetRef="Task_Submit" />
    <bpmn:sequenceFlow id="Flow_E2" sourceRef="Task_Submit" targetRef="Task_Check" />
    <bpmn:sequenceFlow id="Flow_E3" sourceRef="Task_Check" targetRef="Gateway_Amount" />
    <bpmn:sequenceFlow id="Flow_E4" name="否" sourceRef="Gateway_Amount" targetRef="Task_Leader" />
    <bpmn:sequenceFlow id="Flow_E5" name="是" sourceRef="Gateway_Amount" targetRef="Task_Finance" />
    <bpmn:sequenceFlow id="Flow_E6" sourceRef="Task_Leader" targetRef="Gateway_Merge" />
    <bpmn:sequenceFlow id="Flow_E7" sourceRef="Task_Finance" targetRef="Gateway_Merge" />
    <bpmn:sequenceFlow id="Flow_E8" name="是" sourceRef="Gateway_Merge" targetRef="Task_Pay" />
    <bpmn:sequenceFlow id="Flow_E9" name="否" sourceRef="Gateway_Merge" targetRef="End_Reject" />
    <bpmn:sequenceFlow id="Flow_E10" sourceRef="Task_Pay" targetRef="End_Paid" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Definitions_Expense_Diagram">
    <bpmndi:BPMNPlane id="Definitions_Expense_Plane" bpmnElement="Process_Expense">
      <bpmndi:BPMNShape id="Start_Expense_di" bpmnElement="Start_Expense">
        <dc:Bounds x="150" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Submit_di" bpmnElement="Task_Submit">
        <dc:Bounds x="230" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Check_di" bpmnElement="Task_Check">
        <dc:Bounds x="380" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Amount_di" bpmnElement="Gateway_Amount" isMarkerVisible="true">
        <dc:Bounds x="530" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Leader_di" bpmnElement="Task_Leader">
        <dc:Bounds x="630" y="90" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Finance_di" bpmnElement="Task_Finance">
        <dc:Bounds x="630" y="260" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Merge_di" bpmnElement="Gateway_Merge" isMarkerVisible="true">
        <dc:Bounds x="790" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Pay_di" bpmnElement="Task_Pay">
        <dc:Bounds x="890" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Paid_di" bpmnElement="End_Paid">
        <dc:Bounds x="1040" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Reject_di" bpmnElement="End_Reject">
        <dc:Bounds x="800" y="400" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_E1_di" bpmnElement="Flow_E1">
        <di:waypoint x="186" y="220" />
        <di:waypoint x="230" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_E2_di" bpmnElement="Flow_E2">
        <di:waypoint x="330" y="220" />
        <di:waypoint x="380" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_E3_di" bpmnElement="Flow_E3">
        <di:waypoint x="480" y="220" />
        <di:waypoint x="530" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_E4_di" bpmnElement="Flow_E4">
        <di:waypoint x="555" y="195" />
        <di:waypoint x="555" y="130" />
        <di:waypoint x="630" y="130" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_E5_di" bpmnElement="Flow_E5">
        <di:waypoint x="555" y="245" />
        <di:waypoint x="555" y="300" />
        <di:waypoint x="630" y="300" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_E6_di" bpmnElement="Flow_E6">
        <di:waypoint x="730" y="130" />
        <di:waypoint x="765" y="130" />
        <di:waypoint x="765" y="220" />
        <di:waypoint x="790" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_E7_di" bpmnElement="Flow_E7">
        <di:waypoint x="730.0" y="300.0" />
        <di:waypoint x="765.0" y="300.0" />
        <di:waypoint x="765" y="220" />
        <di:waypoint x="790" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_E8_di" bpmnElement="Flow_E8">
        <di:waypoint x="840" y="220" />
        <di:waypoint x="890" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_E9_di" bpmnElement="Flow_E9">
        <di:waypoint x="815" y="245" />
        <di:waypoint x="815" y="400" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_E10_di" bpmnElement="Flow_E10">
        <di:waypoint x="990" y="220" />
        <di:waypoint x="1040" y="220" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""

VENDOR_ONBOARDING = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Vendor" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_Vendor" name="供应商准入" isExecutable="false">
    <bpmn:startEvent id="Start_Apply" name="供应商申请">
      <bpmn:outgoing>Flow_V1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Collect" name="收集资质资料">
      <bpmn:incoming>Flow_V1</bpmn:incoming>
      <bpmn:incoming>Flow_V6</bpmn:incoming>
      <bpmn:outgoing>Flow_V2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:serviceTask id="Task_Verify" name="资质核验">
      <bpmn:incoming>Flow_V2</bpmn:incoming>
      <bpmn:outgoing>Flow_V3</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:exclusiveGateway id="Gateway_Complete" name="资料完整？">
      <bpmn:incoming>Flow_V3</bpmn:incoming>
      <bpmn:outgoing>Flow_V4</bpmn:outgoing>
      <bpmn:outgoing>Flow_V5</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="Task_Assess" name="现场评估">
      <bpmn:incoming>Flow_V4</bpmn:incoming>
      <bpmn:outgoing>Flow_V7</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:endEvent id="End_Approved" name="已准入">
      <bpmn:incoming>Flow_V9</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:userTask id="Task_Supplement" name="要求补充材料">
      <bpmn:incoming>Flow_V5</bpmn:incoming>
      <bpmn:outgoing>Flow_V6</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:exclusiveGateway id="Gateway_Pass" name="准入通过？">
      <bpmn:incoming>Flow_V7</bpmn:incoming>
      <bpmn:outgoing>Flow_V8</bpmn:outgoing>
      <bpmn:outgoing>Flow_V10</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:serviceTask id="Task_Register" name="建档入库">
      <bpmn:incoming>Flow_V8</bpmn:incoming>
      <bpmn:outgoing>Flow_V9</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End_Denied" name="不予准入">
      <bpmn:incoming>Flow_V10</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_V1" sourceRef="Start_Apply" targetRef="Task_Collect" />
    <bpmn:sequenceFlow id="Flow_V2" sourceRef="Task_Collect" targetRef="Task_Verify" />
    <bpmn:sequenceFlow id="Flow_V3" sourceRef="Task_Verify" targetRef="Gateway_Complete" />
    <bpmn:sequenceFlow id="Flow_V4" name="完整" sourceRef="Gateway_Complete" targetRef="Task_Assess" />
    <bpmn:sequenceFlow id="Flow_V5" name="缺失" sourceRef="Gateway_Complete" targetRef="Task_Supplement" />
    <bpmn:sequenceFlow id="Flow_V6" sourceRef="Task_Supplement" targetRef="Task_Collect" />
    <bpmn:sequenceFlow id="Flow_V7" sourceRef="Task_Assess" targetRef="Gateway_Pass" />
    <bpmn:sequenceFlow id="Flow_V8" name="是" sourceRef="Gateway_Pass" targetRef="Task_Register" />
    <bpmn:sequenceFlow id="Flow_V9" sourceRef="Task_Register" targetRef="End_Approved" />
    <bpmn:sequenceFlow id="Flow_V10" name="否" sourceRef="Gateway_Pass" targetRef="End_Denied" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Definitions_Vendor_Diagram">
    <bpmndi:BPMNPlane id="Definitions_Vendor_Plane" bpmnElement="Process_Vendor">
      <bpmndi:BPMNShape id="Start_Apply_di" bpmnElement="Start_Apply">
        <dc:Bounds x="150" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Collect_di" bpmnElement="Task_Collect">
        <dc:Bounds x="230" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Verify_di" bpmnElement="Task_Verify">
        <dc:Bounds x="380" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Complete_di" bpmnElement="Gateway_Complete" isMarkerVisible="true">
        <dc:Bounds x="530" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Assess_di" bpmnElement="Task_Assess">
        <dc:Bounds x="640" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Approved_di" bpmnElement="End_Approved">
        <dc:Bounds x="1080" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Supplement_di" bpmnElement="Task_Supplement">
        <dc:Bounds x="530" y="330" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Pass_di" bpmnElement="Gateway_Pass" isMarkerVisible="true">
        <dc:Bounds x="790" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Register_di" bpmnElement="Task_Register">
        <dc:Bounds x="930" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Denied_di" bpmnElement="End_Denied">
        <dc:Bounds x="800" y="400" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_V1_di" bpmnElement="Flow_V1">
        <di:waypoint x="186" y="220" />
        <di:waypoint x="230" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_V2_di" bpmnElement="Flow_V2">
        <di:waypoint x="330" y="220" />
        <di:waypoint x="380" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_V3_di" bpmnElement="Flow_V3">
        <di:waypoint x="480" y="220" />
        <di:waypoint x="530" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_V4_di" bpmnElement="Flow_V4">
        <di:waypoint x="580" y="220" />
        <di:waypoint x="640" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_V5_di" bpmnElement="Flow_V5">
        <di:waypoint x="555" y="245" />
        <di:waypoint x="555" y="330" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_V6_di" bpmnElement="Flow_V6">
        <di:waypoint x="530" y="370" />
        <di:waypoint x="280" y="370" />
        <di:waypoint x="280" y="260" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_V7_di" bpmnElement="Flow_V7">
        <di:waypoint x="740" y="220" />
        <di:waypoint x="790" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_V8_di" bpmnElement="Flow_V8">
        <di:waypoint x="840" y="220" />
        <di:waypoint x="930" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_V9_di" bpmnElement="Flow_V9">
        <di:waypoint x="1030" y="220" />
        <di:waypoint x="1080" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_V10_di" bpmnElement="Flow_V10">
        <di:waypoint x="815" y="245" />
        <di:waypoint x="815" y="400" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""

DOCUMENT_ISSUE = """<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Issue" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_Issue" name="公文签发" isExecutable="false">
    <bpmn:startEvent id="Start_Doc" name="起草公文">
      <bpmn:outgoing>Flow_S1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Draft" name="拟稿">
      <bpmn:incoming>Flow_S1</bpmn:incoming>
      <bpmn:incoming>Flow_S12</bpmn:incoming>
      <bpmn:outgoing>Flow_S2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Check" name="核稿">
      <bpmn:incoming>Flow_S2</bpmn:incoming>
      <bpmn:outgoing>Flow_S3</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:parallelGateway id="Gateway_Fork" name="并行会签">
      <bpmn:incoming>Flow_S3</bpmn:incoming>
      <bpmn:outgoing>Flow_S4</bpmn:outgoing>
      <bpmn:outgoing>Flow_S5</bpmn:outgoing>
    </bpmn:parallelGateway>
    <bpmn:userTask id="Task_Dept" name="部门会签">
      <bpmn:incoming>Flow_S4</bpmn:incoming>
      <bpmn:outgoing>Flow_S6</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Office" name="办公室审核">
      <bpmn:incoming>Flow_S5</bpmn:incoming>
      <bpmn:outgoing>Flow_S7</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:parallelGateway id="Gateway_Join" name="会签完成">
      <bpmn:incoming>Flow_S6</bpmn:incoming>
      <bpmn:incoming>Flow_S7</bpmn:incoming>
      <bpmn:outgoing>Flow_S8</bpmn:outgoing>
    </bpmn:parallelGateway>
    <bpmn:exclusiveGateway id="Gateway_Sign" name="签发？">
      <bpmn:incoming>Flow_S8</bpmn:incoming>
      <bpmn:outgoing>Flow_S9</bpmn:outgoing>
      <bpmn:outgoing>Flow_S11</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:serviceTask id="Task_Publish" name="下发与归档">
      <bpmn:incoming>Flow_S9</bpmn:incoming>
      <bpmn:outgoing>Flow_S10</bpmn:outgoing>
    </bpmn:serviceTask>
    <bpmn:endEvent id="End_Issued" name="已下发">
      <bpmn:incoming>Flow_S10</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:userTask id="Task_Revise" name="退回修改">
      <bpmn:incoming>Flow_S11</bpmn:incoming>
      <bpmn:outgoing>Flow_S12</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:sequenceFlow id="Flow_S1" sourceRef="Start_Doc" targetRef="Task_Draft" />
    <bpmn:sequenceFlow id="Flow_S2" sourceRef="Task_Draft" targetRef="Task_Check" />
    <bpmn:sequenceFlow id="Flow_S3" sourceRef="Task_Check" targetRef="Gateway_Fork" />
    <bpmn:sequenceFlow id="Flow_S4" sourceRef="Gateway_Fork" targetRef="Task_Dept" />
    <bpmn:sequenceFlow id="Flow_S5" sourceRef="Gateway_Fork" targetRef="Task_Office" />
    <bpmn:sequenceFlow id="Flow_S6" sourceRef="Task_Dept" targetRef="Gateway_Join" />
    <bpmn:sequenceFlow id="Flow_S7" sourceRef="Task_Office" targetRef="Gateway_Join" />
    <bpmn:sequenceFlow id="Flow_S8" sourceRef="Gateway_Join" targetRef="Gateway_Sign" />
    <bpmn:sequenceFlow id="Flow_S9" name="是" sourceRef="Gateway_Sign" targetRef="Task_Publish" />
    <bpmn:sequenceFlow id="Flow_S10" sourceRef="Task_Publish" targetRef="End_Issued" />
    <bpmn:sequenceFlow id="Flow_S11" name="否" sourceRef="Gateway_Sign" targetRef="Task_Revise" />
    <bpmn:sequenceFlow id="Flow_S12" sourceRef="Task_Revise" targetRef="Task_Draft" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Definitions_Issue_Diagram">
    <bpmndi:BPMNPlane id="Definitions_Issue_Plane" bpmnElement="Process_Issue">
      <bpmndi:BPMNShape id="Start_Doc_di" bpmnElement="Start_Doc">
        <dc:Bounds x="150" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Draft_di" bpmnElement="Task_Draft">
        <dc:Bounds x="230" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Check_di" bpmnElement="Task_Check">
        <dc:Bounds x="380" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Fork_di" bpmnElement="Gateway_Fork">
        <dc:Bounds x="530" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Dept_di" bpmnElement="Task_Dept">
        <dc:Bounds x="630" y="100" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Office_di" bpmnElement="Task_Office">
        <dc:Bounds x="630" y="270" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Join_di" bpmnElement="Gateway_Join">
        <dc:Bounds x="790" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Sign_di" bpmnElement="Gateway_Sign" isMarkerVisible="true">
        <dc:Bounds x="940" y="195" width="50" height="50" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Publish_di" bpmnElement="Task_Publish">
        <dc:Bounds x="1040" y="180" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Issued_di" bpmnElement="End_Issued">
        <dc:Bounds x="1190" y="202" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Revise_di" bpmnElement="Task_Revise">
        <dc:Bounds x="940" y="320" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_S1_di" bpmnElement="Flow_S1">
        <di:waypoint x="186" y="220" />
        <di:waypoint x="230" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_S2_di" bpmnElement="Flow_S2">
        <di:waypoint x="330" y="220" />
        <di:waypoint x="380" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_S3_di" bpmnElement="Flow_S3">
        <di:waypoint x="480" y="220" />
        <di:waypoint x="530" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_S4_di" bpmnElement="Flow_S4">
        <di:waypoint x="555" y="195" />
        <di:waypoint x="555" y="140" />
        <di:waypoint x="630" y="140" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_S5_di" bpmnElement="Flow_S5">
        <di:waypoint x="555" y="245" />
        <di:waypoint x="555" y="310" />
        <di:waypoint x="630" y="310" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_S6_di" bpmnElement="Flow_S6">
        <di:waypoint x="730" y="140" />
        <di:waypoint x="815" y="140" />
        <di:waypoint x="815" y="195" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_S7_di" bpmnElement="Flow_S7">
        <di:waypoint x="730" y="310" />
        <di:waypoint x="815" y="310" />
        <di:waypoint x="815" y="245" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_S8_di" bpmnElement="Flow_S8">
        <di:waypoint x="840" y="220" />
        <di:waypoint x="940" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_S9_di" bpmnElement="Flow_S9">
        <di:waypoint x="990" y="220" />
        <di:waypoint x="1040" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_S10_di" bpmnElement="Flow_S10">
        <di:waypoint x="1140" y="220" />
        <di:waypoint x="1190" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_S11_di" bpmnElement="Flow_S11">
        <di:waypoint x="965" y="245" />
        <di:waypoint x="965" y="320" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_S12_di" bpmnElement="Flow_S12">
        <di:waypoint x="940" y="360" />
        <di:waypoint x="280" y="360" />
        <di:waypoint x="280" y="260" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
"""

__all__ = [
    "APPROVAL",
    "BUG_TRIAGE",
    "CONTRACT_REVIEW",
    "CUSTOMER_SUPPORT",
    "DOCUMENT_ISSUE",
    "EXPENSE_REIMBURSEMENT",
    "FEATURE_DELIVERY",
    "INCIDENT_ESCALATION",
    "LEAVE_REQUEST",
    "ONBOARDING",
    "ORDER_TO_CASH",
    "PURCHASE_APPROVAL",
    "RELEASE_ROLLBACK",
    "SWIMLANE_COLLABORATION",
    "VENDOR_ONBOARDING",
]
