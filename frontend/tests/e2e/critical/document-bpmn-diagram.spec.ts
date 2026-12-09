/**
 * Critical — 正式流程图（BPMN 2.0）体裁链路（需求 0212 / ADR 0212 P1+P2）。
 *
 * 为什么必须 E2E：bpmn-js 依赖真实 SVG 的 `getBBox` / `getScreenCTM`，jsdom 只做桩，
 * 单测只能验宿主契约（见 `bpmn/BpmnViewer.test.tsx` / `bpmn/BpmnEditor.test.tsx`）。
 * 这里断言的是「真的渲染出来了、真的能改、真的能存、真的能导出」。
 *
 * 覆盖：
 * 1) 新建流程图体裁 → 查看态用只读查看器渲染出 SVG；
 * 2) 编辑态加载 Modeler，改动后脏标记出现、保存能落库；
 * 3) 导出 .bpmn 返回 XML 魔数与正确的 MIME；
 * 4) Markdown / Word / PDF 导出必须被拒（`diagram_not_exportable`）；
 * 5) 坏 XML 在服务端就被拒，且 API 层错误码稳定。
 *
 * 数据准备走 API（确定性），交互断言走真实浏览器。
 */
import { expect, test } from "../fixtures/auth";
import type { APIRequestContext, Page } from "@playwright/test";

import { apiCall, getAdminToken, getWorkspaceId } from "../helpers/api";

/** seed：科研项目管理（admin 为 OWNER） */
const WORKSPACE_NAME = "科研项目管理";
const stamp = Date.now();

let wid: number;
let token: string;

test.describe.configure({ timeout: 150_000, mode: "serial" });

/** 一份最小的合法 BPMN 2.0 文档（含一个开始事件，便于断言"画出来了"） */
function bpmnXml(processName = `审批 ${stamp}`): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  id="Definitions_1" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_1" name="${processName}" isExecutable="false">
    <bpmn:startEvent id="StartEvent_1" name="发起">
      <bpmn:outgoing>Flow_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:task id="Activity_1" name="审批">
      <bpmn:incoming>Flow_1</bpmn:incoming>
    </bpmn:task>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="StartEvent_1" targetRef="Activity_1" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_1">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1">
        <dc:Bounds x="180" y="160" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Activity_1_di" bpmnElement="Activity_1">
        <dc:Bounds x="280" y="138" width="100" height="80" />
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;
}

test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
  token = await getAdminToken(request);
  wid = await getWorkspaceId(request, WORKSPACE_NAME);
});

/** 新建流程图并返回 id */
async function createDiagram(
  request: APIRequestContext,
  title: string,
  content = bpmnXml(),
): Promise<number> {
  const res = await apiCall(request, token, "post", `/workspaces/${wid}/documents`, {
    title,
    content,
    content_type: "bpmn",
    status: "draft",
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { id: number }).id;
}

async function openDoc(page: Page, docId: number): Promise<void> {
  await page.goto(`/w/${wid}/documents/${docId}`);
  await expect(page.getByTestId("doc-page")).toBeVisible({ timeout: 30_000 });
}

test("新建流程图体裁：服务端认得 bpmn，kind 与正文都对", async ({ request }) => {
  const docId = await createDiagram(request, `体裁 ${stamp}`);

  const res = await apiCall(request, token, "get", `/workspaces/${wid}/documents/${docId}/content`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const body = res.body as { content_type: string; kind: string; content: string };
  expect(body.content_type).toBe("bpmn");
  expect(body.kind).toBe("bpmn");
  expect(body.content).toContain("bpmn:definitions");
});

test("坏 XML 在写路径就被拒：不是 XML / 根不对 / 带 DTD", async ({ request }) => {
  const docId = await createDiagram(request, `校验 ${stamp}`);

  for (const [content, code] of [
    ["这不是 XML", "diagram_invalid"],
    ['<?xml version="1.0"?><not-bpmn />', "diagram_invalid"],
    [
      '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e "boom">]><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" />',
      "diagram_invalid",
    ],
  ] as const) {
    const res = await apiCall(
      request,
      token,
      "put",
      `/workspaces/${wid}/documents/${docId}/content`,
      { content },
    );
    expect(res.status, `${code}: ${JSON.stringify(res.body)}`).toBe(400);
    expect(JSON.stringify(res.body)).toContain(code);
  }

  // 被拒之后正文必须还是原来那份：坏数据不能留下来
  const after = await apiCall(request, token, "get", `/workspaces/${wid}/documents/${docId}/content`);
  expect((after.body as { content: string }).content).toContain("bpmn:definitions");
});

test("查看态用只读查看器渲染出真实 SVG，不加载编辑引擎", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createDiagram(request, `只读流程图 ${stamp}`);
  const put = await apiCall(request, token, "put", `/workspaces/${wid}/documents/${docId}/content`, {
    content: bpmnXml(),
  });
  expect(put.status, JSON.stringify(put.body)).toBe(200);

  await openDoc(page, docId);

  // 草稿（版本号 1）默认进编辑态（与 Markdown / 白板同口径），
  // 要断言只读查看器必须显式切「查看」。
  await page.getByTestId("doc-mode-switch").getByRole("button", { name: "查看" }).click();

  const viewer = page.getByTestId("bpmn-view");
  await expect(viewer).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("bpmn-badge")).toHaveText("流程图");
  // 摘要与后端 diagram_summary 同口径
  await expect(page.getByTestId("bpmn-meta")).toContainText("1 个流程");

  // 真引擎：画布容器里出现 bpmn-js 生成的 SVG
  const svg = page.getByTestId("bpmn-canvas").locator("svg");
  await expect(svg.first()).toBeVisible({ timeout: 30_000 });
  // 至少渲染出一个节点（开始事件 / 任务）
  await expect(page.getByTestId("bpmn-canvas").locator("[data-element-id]").first()).toBeVisible({
    timeout: 30_000,
  });

  // 查看态不该挂编辑器
  await expect(page.getByTestId("bpmn-edit")).toHaveCount(0);
  // 也不该被当成 Markdown 文档：没有源码编辑器、没有统计条
  await expect(page.getByTestId("doc-source-toggle")).toHaveCount(0);
  await expect(page.getByTestId("doc-stats")).toHaveCount(0);
});

test("编辑态加载 Modeler：能改、能存、刷新后改动还在", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createDiagram(request, `编辑流程图 ${stamp}`);
  await openDoc(page, docId);

  // 新文档（版本号 1、草稿）默认进编辑态
  await expect(page.getByTestId("bpmn-edit")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("bpmn-edit-canvas").locator("svg").first()).toBeVisible({
    timeout: 30_000,
  });
  // 导入完成后基线是「已同步」
  await expect(page.getByTestId("bpmn-edit-dirty-tag")).toHaveText("已同步", { timeout: 30_000 });

  // 用调色板放一个新任务：这个改动只存在于引擎里，宿主必须能通过 saveXML 取回来。
  // （直接在空白画布上拖拽不会产生元素——bpmn-js 必须先选调色板里的「任务」。）
  const canvasBox = await page.getByTestId("bpmn-edit-canvas").boundingBox();
  if (!canvasBox) throw new Error("流程图画布不可见");
  await page.getByRole("button", { name: /任务：拖到画布创建活动节点/ }).click();
  // 调色板工具是「拖拽」语义：必须先 move 到落点再按下抬起，直接 click 不会落下形状
  await page.mouse.move(canvasBox.x + canvasBox.width * 0.62, canvasBox.y + canvasBox.height * 0.62);
  await page.waitForTimeout(200);
  await page.mouse.down();
  await page.mouse.up();
  // 新建后 bpmn-js 会自动进入就地命名，Esc 退出即可（名字不是本用例重点）
  await page.keyboard.press("Escape");

  // 引擎已经脏了：宿主必须把它同步成「未保存」并放开保存按钮
  await expect(page.getByTestId("bpmn-edit-dirty-tag")).toHaveText("未保存", { timeout: 20_000 });
  // 新任务确实落到了画布上（连线 / 标签等附带节点也在，故只断言「变多了」）
  const painted = page.getByTestId("bpmn-edit-canvas").locator("[data-element-id]");
  await expect(painted.first()).toBeVisible({ timeout: 20_000 });
  expect(await painted.count()).toBeGreaterThan(3);

  // 调色板条目的悬浮提示是中文说明（不只 aria-label）：宿主把标签复制到 data-cn-tip
  const paletteEntry = page.locator('.djs-palette .entry[data-action="create.task"]');
  await expect(paletteEntry).toHaveAttribute("data-cn-tip", /任务/);
  await expect(page.locator('.djs-palette .entry[data-action="create.start-event"]')).toHaveAttribute(
    "data-cn-tip",
    /开始事件/,
  );

  const saveBtn = page.getByTestId("doc-save-btn");
  await expect(saveBtn).toBeEnabled({ timeout: 20_000 });
  await saveBtn.click();
  await expect(page.getByText(/草稿已保存|内容与当前版本一致/)).toBeVisible({ timeout: 20_000 });

  // 落库的是 BPMN XML，不是被 Markdown 管线改写过的东西
  const saved = await apiCall(request, token, "get", `/workspaces/${wid}/documents/${docId}/content`);
  const body = saved.body as { draft?: { content: string } | null; content: string };
  const stored = body.draft?.content ?? body.content;
  expect(stored).toContain("bpmn:definitions");
  expect(stored).toContain("bpmn:process");

  // 刷新后仍然是一份可渲染的流程图
  await page.reload();
  await expect(page.getByTestId("doc-page")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("bpmn-edit")).toBeVisible({ timeout: 30_000 });
  // 引擎不该误报不可用
  await expect(page.getByTestId("bpmn-edit-failed")).toHaveCount(0);
});

test("导出 .bpmn：正确 MIME 与 XML 魔数；Markdown / Word / PDF 被拒", async ({ request }) => {
  const docId = await createDiagram(request, `导出流程图 ${stamp}`);

  const ok = await request.get(
    `/api/v1/workspaces/${wid}/documents/${docId}/export?format=xml`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(ok.status()).toBe(200);
  expect(String(ok.headers()["content-type"] ?? "")).toContain("xml");
  const disposition = String(ok.headers()["content-disposition"] ?? "");
  expect(disposition).toContain("attachment");
  expect(disposition).toContain(".bpmn");
  expect((await ok.text()).trimStart()).toMatch(/^<\?xml/);

  // 三种文本导出格式对流程图一律 400：不能让 BPMN XML 流进 md/docx/pdf 管线
  for (const format of ["md", "docx", "pdf"]) {
    const res = await apiCall(
      request,
      token,
      "get",
      `/workspaces/${wid}/documents/${docId}/export?format=${format}`,
    );
    expect(res.status, `${format}: ${JSON.stringify(res.body)}`).toBe(400);
    expect(JSON.stringify(res.body)).toContain("diagram_not_exportable");
  }

  // SVG / PNG 由浏览器侧生成（服务端不渲染 BPMN），走 GET 导出同样被拒
  for (const format of ["svg", "png"]) {
    const res = await apiCall(
      request,
      token,
      "get",
      `/workspaces/${wid}/documents/${docId}/export?format=${format}`,
    );
    expect(res.status, `${format}: ${JSON.stringify(res.body)}`).toBe(400);
    expect(JSON.stringify(res.body)).toContain("diagram_not_exportable");
  }
});

test("文本管线隔离：BPMN 正文不进全文索引，标题仍可搜到", async ({ request }) => {
  const title = `采购审批流程 ${stamp}`;
  const docId = await createDiagram(request, title);

  // 正文里放一个独特词，确认它不会被当成文档内容检索到
  const marker = `Zebra${stamp}`;
  const put = await apiCall(request, token, "put", `/workspaces/${wid}/documents/${docId}/content`, {
    content: bpmnXml(marker),
  });
  expect(put.status, JSON.stringify(put.body)).toBe(200);

  const search = (q: string) =>
    apiCall(request, token, "get", `/workspaces/${wid}/documents/search?q=${encodeURIComponent(q)}`);

  // 标题进检索
  const byTitle = await search(title);
  expect(byTitle.status, JSON.stringify(byTitle.body)).toBe(200);
  const titleHits = (byTitle.body as { items?: Array<{ id: number }> }).items ?? [];
  expect(titleHits.map((it) => it.id)).toContain(docId);

  // 正文（BPMN XML 里的流程名）不进检索：与白板同一口径，只按标题可搜
  const byBody = await search(marker);
  expect(byBody.status, JSON.stringify(byBody.body)).toBe(200);
  const bodyHits = (byBody.body as { items?: Array<{ id: number }> }).items ?? [];
  expect(bodyHits.map((it) => it.id)).not.toContain(docId);
});

// ── 需求 0214 C4：空白模板 / 历史文档的加载失败回归 ─────────────────────────

/** 早期空白模板：有流程定义、**没有** BPMNDiagram（就是「加载失败」的那类文档） */
function emptyBpmnWithoutDi(name = `空流程 ${stamp}`): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  id="Definitions_1" targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_1" name="${name}" isExecutable="false" />
</bpmn:definitions>`;
}

/** 有节点 / 连线却没有图形信息：补空画布会把元素藏起来，必须明确提示 */
function shapesWithoutDi(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_1"
                  targetNamespace="http://cndb.example/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="StartEvent_1" />
    <bpmn:task id="Activity_1" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="StartEvent_1" targetRef="Activity_1" />
  </bpmn:process>
</bpmn:definitions>`;
}

test("空白流程图（无 BPMNDiagram）不再报加载失败：可建模、可保存、查看态可渲染", async ({
  page,
  request,
}) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createDiagram(request, `空白流程 ${stamp}`, emptyBpmnWithoutDi());

  // diagram-js 曾因显式 `keyboard.bindTo` 打一条「unsupported configuration」错误，
  // 顺手钉住：编辑器初始化不得再往 console 里丢引擎配置错误
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  await openDoc(page, docId);
  await expect(page.getByTestId("bpmn-edit")).toBeVisible({ timeout: 30_000 });
  // 修复前这里必然出现「流程图编辑器加载失败」
  await expect(page.getByTestId("bpmn-edit-failed")).toHaveCount(0);
  await expect(page.getByTestId("bpmn-edit-canvas").locator("svg").first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId("bpmn-edit-dirty-tag")).toHaveText("已同步", { timeout: 30_000 });

  // 空画布可以真的建模：放一个 task，脏标记出现后保存
  const canvasBox = await page.getByTestId("bpmn-edit-canvas").boundingBox();
  if (!canvasBox) throw new Error("流程图画布不可见");
  await page.getByRole("button", { name: /任务：拖到画布创建活动节点/ }).click();
  await page.mouse.move(canvasBox.x + canvasBox.width * 0.62, canvasBox.y + canvasBox.height * 0.62);
  await page.waitForTimeout(200);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("bpmn-edit-dirty-tag")).toHaveText("未保存", { timeout: 20_000 });
  await page.getByTestId("doc-save-btn").click();
  await expect(page.getByText(/草稿已保存|内容与当前版本一致/)).toBeVisible({ timeout: 20_000 });

  // 落库的正文必须带上图形信息（否则下次打开又会「加载失败」）
  const saved = await apiCall(request, token, "get", `/workspaces/${wid}/documents/${docId}/content`);
  const body = saved.body as { draft?: { content: string } | null; content: string };
  const stored = body.draft?.content ?? body.content;
  expect(stored).toContain("BPMNDiagram");
  expect(stored).toContain("bpmnElement");

  // 查看态同样不该再报警告
  await page.getByTestId("doc-mode-switch").getByRole("button", { name: "查看" }).click();
  await expect(page.getByTestId("bpmn-view")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("bpmn-invalid")).toHaveCount(0);
  await expect(page.getByTestId("bpmn-canvas").locator("svg").first()).toBeVisible({
    timeout: 30_000,
  });

  expect(
    consoleErrors.filter((text) => text.includes("keyboard.bindTo") || text.includes("unsupported configuration")),
    `引擎配置错误不应再出现：${consoleErrors.join(" | ")}`,
  ).toEqual([]);
});

test("有节点但缺图形信息的历史文档：明确提示缺 BPMNDiagram，不伪造空画布", async ({
  page,
  request,
}) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createDiagram(request, `缺图形 ${stamp}`, shapesWithoutDi());
  await openDoc(page, docId);

  // 编辑器：不能假装成功（补空画布会把 3 个元素藏起来），也不能只说「加载失败」
  const failed = page.getByTestId("bpmn-edit-failed");
  await expect(failed).toBeVisible({ timeout: 30_000 });
  await expect(failed).toContainText("流程图缺少图形信息");
  await expect(failed).toContainText("版本里");
  // 内容问题不给「重新载入」（重试也修不了正文）
  await expect(page.getByTestId("bpmn-edit-retry")).toHaveCount(0);

  // 查看态：同类问题同样按内容分类，保留下载 XML 出口
  await page.getByTestId("doc-mode-switch").getByRole("button", { name: "查看" }).click();
  const invalid = page.getByTestId("bpmn-invalid");
  await expect(invalid).toBeVisible({ timeout: 30_000 });
  await expect(invalid).toContainText("流程图无法渲染");
  await expect(invalid).toContainText("BPMNDiagram");
  await expect(page.getByTestId("bpmn-download-xml")).toBeVisible();
  await expect(page.getByTestId("bpmn-reload")).toHaveCount(0);
});

// ── ADR 0215：流程图模板内置库（Excalidraw 只服务白板）──────────────────────

test("新建弹窗的流程图类别可达内置模板库，模板落库为 BPMN 文档并可继续建模", async ({ page }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  // 需求 0250：模板不再是独立入口 —— 新建弹窗内切到「流程图」类别即为内置模板库
  await page.goto(`/w/${wid}/documents`);
  await expect(page.getByTestId("doc-create-menu")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("doc-create-menu").click();
  const modal = page.getByTestId("doc-create-modal");
  await expect(modal).toBeVisible({ timeout: 10_000 });
  await modal.getByTestId("doc-create-type-bpmn").click();

  // 内置库是正式模板：6 个分类（ADR 0215 D3），卡片可直接建文档
  await expect(page.getByTestId("doc-create-template-bpmn-builtin:swimlane")).toBeVisible({
    timeout: 20_000,
  });
  for (const group of ["process", "governance", "collaboration", "engineering", "people", "service"]) {
    await expect(page.getByTestId(`doc-create-group-builtin-${group}`)).toBeVisible();
  }

  await page.getByTestId("doc-create-template-bpmn-builtin:swimlane").click();
  await page.getByTestId("doc-create-submit").click();
  await expect(page).toHaveURL(/\/documents\/\d+$/, { timeout: 20_000 });
  const createdId = Number(/\/documents\/(\d+)/.exec(page.url())?.[1]);
  expect(Number.isFinite(createdId)).toBe(true);

  // 新建出来的就是可编辑的正式流程图（不是白板、也不报加载失败）
  await expect(page.getByTestId("bpmn-edit")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("bpmn-edit-failed")).toHaveCount(0);
  await expect(page.getByTestId("bpmn-edit-canvas").locator("svg").first()).toBeVisible({
    timeout: 30_000,
  });

  const token = await getAdminToken(page.request);
  const detail = await apiCall(page.request, token, "get", `/workspaces/${wid}/documents/${createdId}/content`);
  expect((detail.body as { content_type: string }).content_type).toBe("bpmn");
  await apiCall(page.request, token, "delete", `/workspaces/${wid}/documents/${createdId}`).catch(() => undefined);
});

test("15 套内置流程图模板逐套都能被真引擎渲染（自带 BPMNDiagram）", async ({ page }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  await page.goto(`/w/${wid}/documents/templates?kind=bpmn`);
  await expect(page.getByTestId("bpmn-template-page")).toBeVisible({ timeout: 20_000 });

  const keys = [
    "approval",
    "order-to-cash",
    "leave-request",
    "purchase-approval",
    "incident-escalation",
    "swimlane",
    "feature-delivery",
    "bug-triage",
    "release-rollback",
    "onboarding",
    "expense-reimbursement",
    "vendor-onboarding",
    "customer-support",
    "contract-review",
    "document-issue",
  ];
  for (const key of keys) {
    await page.getByTestId(`bpmn-tpl-item-${key}`).click();
    // 选中项在右侧预览里被真引擎导入：既有 svg，也没有「无法渲染」警告
    await expect(page.getByTestId("bpmn-tpl-preview-canvas").locator("svg").first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId("bpmn-tpl-preview-invalid")).toHaveCount(0);
    await expect(page.getByTestId("bpmn-tpl-preview-canvas").locator("[data-element-id]").first())
      .toBeVisible({ timeout: 30_000 });
  }
});

/**
 * 画布控制簇（ADR 0230 P0-P2）：三条断言必须真引擎 —— jsdom 起不来 bpmn-js，
 * 缩放 / 撤销 / 排布守卫只有真实引擎才验得到（ADR 0230 D10）。
 */
test("画布控制簇：缩放读数跟随引擎、撤销可回退、多池排布被禁用", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createDiagram(request, `控制簇 ${stamp}`, emptyBpmnWithoutDi());
  await openDoc(page, docId);
  await expect(page.getByTestId("bpmn-edit-controls")).toBeVisible({ timeout: 30_000 });

  // ── 1. 缩放读数由引擎驱动（I1 单一缩放源）────────────────────────────
  const readout = page.getByTestId("bpmn-edit-zoom-readout");
  await expect(readout).toBeVisible({ timeout: 30_000 });
  const before = await readout.textContent();
  await page.getByTestId("bpmn-edit-zoom-in").click();
  await expect(readout).not.toHaveText(before ?? "", { timeout: 10_000 });
  // 「适应画布」把视图交给引擎算，读数回到一个确定的百分比（不再是「适应宽度」的 CSS 两态）
  await page.getByTestId("bpmn-edit-zoom-fit").click();
  await expect(readout).toHaveText(/%$/, { timeout: 10_000 });
  // CSS 两态已退役：画布类名不随缩放变化
  await expect(page.getByTestId("bpmn-edit-canvas")).toHaveClass(/cn-bpmn-edit-canvas$/);

  // ── 2. 撤销 / 重做读引擎命令栈（I2）────────────────────────────────
  await expect(page.getByTestId("bpmn-edit-undo")).toBeDisabled();
  // 元素计数以创建前为基准：根元素与元素标签也会带 data-element-id，
  // 绝对数字依赖引擎渲染细节，不作为断言口径。
  const canvasElements = page.getByTestId("bpmn-edit-canvas").locator("[data-element-id]");
  const idleCount = await canvasElements.count();
  const canvasBox = await page.getByTestId("bpmn-edit-canvas").boundingBox();
  if (!canvasBox) throw new Error("流程图画布不可见");
  await page.getByRole("button", { name: /任务：拖到画布创建活动节点/ }).click();
  await page.mouse.move(canvasBox.x + canvasBox.width * 0.5, canvasBox.y + canvasBox.height * 0.45);
  await page.waitForTimeout(200);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.press("Escape");

  await expect(page.getByTestId("bpmn-edit-undo")).toBeEnabled({ timeout: 20_000 });
  await expect(canvasElements).toHaveCount(idleCount + 1, {
    timeout: 20_000,
  });
  await page.getByTestId("bpmn-edit-undo").click();
  await expect(canvasElements).toHaveCount(idleCount, {
    timeout: 20_000,
  });
  // 撤销后重做可用
  await expect(page.getByTestId("bpmn-edit-redo")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("bpmn-edit-redo").click();
  await expect(canvasElements).toHaveCount(idleCount + 1, {
    timeout: 20_000,
  });

  // ── 3. 多池文档自动排布被禁用（库只排第一个池，边界 1 / I4）────────
  const multiPool = await createDiagram(request, `多池 ${stamp}`, multiPoolBpmn());
  await openDoc(page, multiPool);
  await expect(page.getByTestId("bpmn-edit-controls")).toBeVisible({ timeout: 30_000 });
  const layoutButton = page.getByTestId("bpmn-edit-auto-layout");
  await expect(layoutButton).toBeDisabled({ timeout: 20_000 });
  await expect(layoutButton).toHaveAttribute("aria-label", /多个池/);

  // ── 4. bpmn.io 水印必须可见且未被遮挡（许可义务，ADR 0230 D18）──────
  const watermark = page.getByTestId("bpmn-edit-canvas").locator(".bjs-powered-by");
  await expect(watermark).toBeVisible({ timeout: 20_000 });
  const watermarkBox = await watermark.boundingBox();
  const controlsBox = await page.getByTestId("bpmn-edit-controls").boundingBox();
  if (!watermarkBox || !controlsBox) throw new Error("水印或控制簇不可见");
  // 控制簇整体在水印上方（留出 32px 条带，不与水印重叠）
  expect(controlsBox.y + controlsBox.height).toBeLessThanOrEqual(watermarkBox.y);
});

/** 两个池的协作图：`bpmn-auto-layout` 只排第一个池，因此必须禁用（D1 / 边界 1） */
function multiPoolBpmn(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  id="Definitions_multi" targetNamespace="http://cndb.example/bpmn">
  <bpmn:collaboration id="Collaboration_1">
    <bpmn:participant id="Participant_1" processRef="Process_1" />
    <bpmn:participant id="Participant_2" processRef="Process_2" />
  </bpmn:collaboration>
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="StartEvent_1" />
  </bpmn:process>
  <bpmn:process id="Process_2" isExecutable="false">
    <bpmn:startEvent id="StartEvent_2" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Collaboration_1" />
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;
}

test("白板模板库只剩自由绘制类：流程图 / 泳道改用正式 BPMN 模板", async ({ page }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  await page.goto(`/w/${wid}/documents/templates?kind=scene`);
  await expect(page.getByTestId("scene-template-page")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("scene-tpl-item-architecture")).toBeVisible();
  await expect(page.getByTestId("scene-tpl-item-timeline")).toBeVisible();
  // 被移到正式流程图模板的两个 key 不再出现在白板库
  await expect(page.getByTestId("scene-tpl-item-flowchart")).toHaveCount(0);
  await expect(page.getByTestId("scene-tpl-item-swimlane")).toHaveCount(0);
});

/**
 * 适配后图形必须**居中**（ADR 0230 D22）。
 *
 * 这个缺陷只能在真引擎上复现：`canvas.zoom('fit-viewport')` 不带参考点时，diagram-js
 * 的 `_fitViewport` 直接把 `viewbox` 归零，图形贴在画布左上角；带视口中心时才居中。
 * 断言口径选「**内容包围盒**中心 vs 画布中心」——起点事件 + 任务两块的并集才是引擎
 * 用来居中的包围盒（单看任务会偏半个图宽），这样不依赖具体倍率，也不依赖画布尺寸。
 */
/**
 * 同一缺陷在**查看态**（只读查看器 `NavigatedViewer`）同样存在过：进入查看模式后图形
 * 贴在左上角。查看态的容器在「切模式」与「刷新直达」两条路径上挂载时机不同，两条都覆盖。
 */
test("查看态画布适配后同样居中（切模式与刷新直达）", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createDiagram(request, `只读居中 ${stamp}`);
  const put = await apiCall(request, token, "put", `/workspaces/${wid}/documents/${docId}/content`, {
    content: bpmnXml(),
  });
  expect(put.status, JSON.stringify(put.body)).toBe(200);

  await openDoc(page, docId);
  await page.getByTestId("doc-mode-switch").getByRole("button", { name: "查看" }).click();
  await expect(page.getByTestId("bpmn-controls")).toBeVisible({ timeout: 30_000 });

  const canvas = page.getByTestId("bpmn-canvas");
  const startEvent = canvas.locator('[data-element-id="StartEvent_1"]').first();
  const activity = canvas.locator('[data-element-id="Activity_1"]').first();
  await expect(activity).toBeVisible({ timeout: 30_000 });

  const offset = async () => {
    const canvasBox = await canvas.boundingBox();
    const startBox = await startEvent.boundingBox();
    const activityBox = await activity.boundingBox();
    if (!canvasBox || !startBox || !activityBox) throw new Error("画布或图形不可见");
    const left = Math.min(startBox.x, activityBox.x);
    const right = Math.max(startBox.x + startBox.width, activityBox.x + activityBox.width);
    const top = Math.min(startBox.y, activityBox.y);
    const bottom = Math.max(startBox.y + startBox.height, activityBox.y + activityBox.height);
    return {
      x: Math.abs((left + right) / 2 - (canvasBox.x + canvasBox.width / 2)),
      y: Math.abs((top + bottom) / 2 - (canvasBox.y + canvasBox.height / 2)),
    };
  };

  // ① 从编辑态切到查看态：适配即居中
  await expect.poll(async () => (await offset()).x, { timeout: 15_000 }).toBeLessThan(12);
  expect((await offset()).y).toBeLessThan(12);

  // ② 刷新直达（页面首帧就是查看态）：同样居中。
  //    先发布，否则草稿重新打开会回到编辑态（与 Markdown / 白板同口径）。
  const publish = await apiCall(request, token, "patch", `/workspaces/${wid}/documents/${docId}`, {
    status: "published",
  });
  expect(publish.status, JSON.stringify(publish.body)).toBe(200);
  await page.reload();
  await expect(page.getByTestId("bpmn-controls")).toBeVisible({ timeout: 30_000 });
  await expect(canvas.locator('[data-element-id="Activity_1"]').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await offset()).x, { timeout: 15_000 }).toBeLessThan(12);
  expect((await offset()).y).toBeLessThan(12);
});

test("画布适配后图形居中，不贴在左上角（编辑态）", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createDiagram(request, `居中 ${stamp}`);
  await openDoc(page, docId);
  await expect(page.getByTestId("bpmn-edit-controls")).toBeVisible({ timeout: 30_000 });

  const canvas = page.getByTestId("bpmn-edit-canvas");
  const startEvent = canvas.locator('[data-element-id="StartEvent_1"]').first();
  const activity = canvas.locator('[data-element-id="Activity_1"]').first();
  await expect(activity).toBeVisible({ timeout: 30_000 });
  await expect(startEvent).toBeVisible({ timeout: 30_000 });

  /** 内容包围盒中心与画布中心的偏差（px）：居中时应接近 0 */
  const offset = async () => {
    const canvasBox = await canvas.boundingBox();
    const startBox = await startEvent.boundingBox();
    const activityBox = await activity.boundingBox();
    if (!canvasBox || !startBox || !activityBox) throw new Error("画布或图形不可见");
    const left = Math.min(startBox.x, activityBox.x);
    const right = Math.max(startBox.x + startBox.width, activityBox.x + activityBox.width);
    const top = Math.min(startBox.y, activityBox.y);
    const bottom = Math.max(startBox.y + startBox.height, activityBox.y + activityBox.height);
    return {
      x: Math.abs((left + right) / 2 - (canvasBox.x + canvasBox.width / 2)),
      y: Math.abs((top + bottom) / 2 - (canvasBox.y + canvasBox.height / 2)),
    }
  }

  // ① 进入编辑态即适配并居中（ready 之后的 effect），不是停在左上角
  await expect.poll(async () => (await offset()).x, { timeout: 15_000 }).toBeLessThan(12);
  expect((await offset()).y).toBeLessThan(12);

  // ② 放大后点「适应画布」回到居中态（不是回到左上角）
  await page.getByTestId("bpmn-edit-zoom-in").click();
  await page.getByTestId("bpmn-edit-zoom-fit").click();
  await expect.poll(async () => (await offset()).x, { timeout: 15_000 }).toBeLessThan(12);
  expect((await offset()).y).toBeLessThan(12);
});

/**
 * ADR 0251：标签字号（文档级 + 元素级）必须真的改变画布 `<text>` 的 font-size，
 * 并且换行随之重算——这是 jsdom 验不了的部分（无 `measureText` / `getBBox`）。
 */
test("标签字号：文档级可调、元素级可覆盖、撤销可回退、保存后重开保留", async ({
  page,
  request,
}) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createDiagram(request, `字号 ${stamp}`);
  await openDoc(page, docId);
  await expect(page.getByTestId("bpmn-edit-canvas").locator("svg").first()).toBeVisible({
    timeout: 30_000,
  });

  /** 读某个元素标签的字号（引擎写成呈现属性，导出同源） */
  const labelFontSize = async (elementId: string) => {
    // 外部标签（开始 / 结束事件等）是独立元素，id 形如 `StartEvent_1_label`；
    // 任务标签则内嵌在形状里。两种都要命中，否则断言会一直读不到节点。
    const node = page
      .getByTestId("bpmn-edit-canvas")
      .locator(
        `[data-element-id="${elementId}"] text, [data-element-id="${elementId}"] tspan, ` +
          `[data-element-id="${elementId}_label"] text, [data-element-id="${elementId}_label"] tspan`,
      )
      .first();
    return node.evaluate(el => {
      const attr = el.getAttribute("font-size")
      if (attr) return Number.parseFloat(attr)
      return Number.parseFloat(getComputedStyle(el as Element).fontSize)
    })
  }

  // ① 文档级：默认 14 → 调到 18，画布上的标签跟着变
  await page.getByTestId("bpmn-edit-font-size").click()
  const docSize = page.getByTestId("bpmn-font-doc-size")
  await expect(docSize).toHaveValue("14")
  await docSize.fill("18")
  await docSize.press("Enter")
  await page.keyboard.press("Escape")
  await expect.poll(() => labelFontSize("Activity_1"), { timeout: 15_000 }).toBe(18)

  // ② 元素级：把「当前文档字号」应用到选中，只它变（ADR 0251 C10：不给逐元素 stepper）
  await page.getByTestId("bpmn-edit-canvas").locator('[data-element-id="Activity_1"]').first().click()
  // 上一步的 Escape 已收起浮层；选中后重新打开才能读到 / 改到面板
  await page.getByTestId("bpmn-edit-font-size").click()
  await expect(docSize).toBeVisible({ timeout: 5_000 })
  await docSize.fill("22")
  await docSize.press("Enter")
  // 面板回显来自命令执行后的引擎读数（I1）：值没变说明命令没生效，先暴露出来
  await expect(docSize).toHaveValue("22")
  await page.getByTestId("bpmn-font-apply-selection").click()
  // 文档级再降回 18：选中元素因为已有元素级字号不受影响
  await docSize.fill("18")
  await docSize.press("Enter")
  await expect(docSize).toHaveValue("18")
  await page.keyboard.press("Escape")
  await expect.poll(() => labelFontSize("Activity_1"), { timeout: 15_000 }).toBe(22)
  await expect.poll(() => labelFontSize("StartEvent_1"), { timeout: 15_000 }).toBe(18)

  // ③ 撤销一次：文档级回到 22（字号走命令栈，ADR 0251 I2），元素级仍是 22
  await page.getByTestId("bpmn-edit-undo").click()
  await expect.poll(() => labelFontSize("StartEvent_1"), { timeout: 15_000 }).toBe(22)
  await page.getByTestId("bpmn-edit-redo").click()
  await expect.poll(() => labelFontSize("StartEvent_1"), { timeout: 15_000 }).toBe(18)

  // ④ 保存后重开：字号是文档数据，不是渲染偏好
  const saveBtn = page.getByTestId("doc-save-btn")
  await expect(saveBtn).toBeEnabled({ timeout: 20_000 })
  await saveBtn.click()
  await expect(page.getByText(/草稿已保存|内容与当前版本一致/)).toBeVisible({ timeout: 20_000 })

  const saved = await apiCall(request, token, "get", `/workspaces/${wid}/documents/${docId}/content`)
  const body = saved.body as { draft?: { content: string } | null; content: string }
  const stored = body.draft?.content ?? body.content
  // 写入必带命名空间声明，否则 moddle 会静默丢属性（ADR 0251 现状 #9 / I3）
  expect(stored).toContain('xmlns:cn="https://cndb.example/bpmn"')
  expect(stored).toContain('cn:labelFontSize="18"')
  // 元素级字号只写在被选中的那个元素上
  expect(stored).toMatch(/cn:fontSize="22"/)
});
