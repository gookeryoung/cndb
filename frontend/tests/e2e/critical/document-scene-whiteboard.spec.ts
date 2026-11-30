/**
 * Critical — 白板（场景）编辑链路（需求 0203 / ADR 0203 P2b）。
 *
 * 为什么必须 E2E：白板编辑态是一个 `sandbox` iframe 里的真实引擎，
 * jsdom 单测既跑不动引擎（需要 canvas / WebGL 上下文）也验不到
 * `postMessage` 跨窗口安全边界。这里断言的是「真的能画、真的能存、真的能读回」。
 *
 * 覆盖：
 * 1) 新建白板 → 进入编辑态 → 引擎握手成功（iframe 里出现引擎 DOM）；
 * 2) 通过宿主 API 直接落一版场景 → 只读预览渲染出元素（静态 SVG 兜底链路）；
 * 3) 三态导出（SVG / PNG / 场景 JSON）返回正确类型与魔数；
 * 4) 引擎内部版本号（Excalidraw 的 2）不会污染内部 schema（保存不被拒）。
 *
 * 数据准备走 API（确定性），交互断言走真实浏览器。
 */
import { expect, test } from "../fixtures/auth";
import type { APIRequestContext, Page } from "@playwright/test";

import { apiCall, getAdminToken, getWorkspaceId } from "../helpers/api";

/** seed：科研项目管理（admin 为 OWNER） */
const WORKSPACE_NAME = "科研项目管理";
const stamp = Date.now();
const boardTitle = `白板 ${stamp}`;

let wid: number;
let token: string;

test.describe.configure({ timeout: 150_000, mode: "serial" });

/** 一份最小的合法场景（与后端 schema v1 对齐） */
function scenePayload(elements: unknown[]): string {
  return JSON.stringify({
    type: "excalidraw",
    version: 1,
    source: "e2e",
    elements,
    appState: { viewBackgroundColor: "#ffffff" },
  });
}

test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
  token = await getAdminToken(request);
  wid = await getWorkspaceId(request, WORKSPACE_NAME);
});

/** 新建白板并返回 id */
async function createBoard(request: APIRequestContext, title: string, content?: string): Promise<number> {
  const res = await apiCall(request, token, "post", `/workspaces/${wid}/documents`, {
    title,
    content: content ?? scenePayload([]),
    content_type: "scene",
    status: "draft",
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { id: number }).id;
}

async function openBoard(page: Page, docId: number): Promise<void> {
  await page.goto(`/w/${wid}/documents/${docId}`);
  await expect(page.getByTestId("doc-page")).toBeVisible({ timeout: 30_000 });
}


/** 在引擎里画一个矩形（真实鼠标：点工具栏 → 在画布空白处拖拽） */
async function drawRectangle(page: Page): Promise<void> {
  const frame = page.frameLocator('[data-testid="scene-edit-frame"]');
  await expect(frame.locator(".excalidraw").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(600);
  const button = await frame.locator('[data-testid="toolbar-rectangle"]').boundingBox();
  if (!button) throw new Error("工具栏矩形按钮不可见");
  await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
  await page.waitForTimeout(200);
  const canvas = await frame.locator("canvas").first().boundingBox();
  if (!canvas) throw new Error("画布不可见");
  // 从右下角拖到更右下：避开左上角的工具栏与形状面板，否则 pointerdown 会落在按钮上
  await page.mouse.move(canvas.x + canvas.width - 220, canvas.y + canvas.height - 220);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width - 80, canvas.y + canvas.height - 100, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
}

/** 读服务端草稿 / 版本里的元素数 */
async function serverElementCount(request: APIRequestContext, docId: number): Promise<number> {
  const res = await apiCall(request, token, "get", `/workspaces/${wid}/documents/${docId}/content`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const body = res.body as { draft?: { content: string } | null; content: string };
  const parsed = JSON.parse(body.draft?.content ?? body.content) as { elements?: unknown[] };
  return (parsed.elements ?? []).length;
}

test("只读态用静态 SVG 渲染元素（不加载引擎）", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const content = scenePayload([
    { id: "r1", type: "rectangle", x: 20, y: 20, width: 160, height: 90, strokeColor: "#333" },
    { id: "t1", type: "text", x: 40, y: 50, text: `卡片 ${stamp}`, fontSize: 20 },
  ]);
  const docId = await createBoard(request, `只读白板 ${stamp}`, content);
  await openBoard(page, docId);

  // 草稿白板默认进编辑态，查看态要点「查看」才进（与 Markdown 同口径）。
  // 2026-11-30 之前这条用例是靠「8s 超时误降级」意外通过的：引擎被误判不可用 →
  // 宿主切成只读兜底 → scene-view 出现。修掉超时误判后必须显式切查看。
  await page.getByTestId("doc-mode-switch").getByRole("button", { name: "查看" }).click();

  await expect(page.getByTestId("scene-view")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("scene-badge")).toHaveText("白板");
  // 静态 SVG 以 <img> 渲染：img 上下文不执行脚本（D15）
  await expect(page.getByTestId("scene-image")).toBeVisible();
  await expect(page.getByTestId("scene-meta")).toContainText("2 个元素");
  // 查看态不该有引擎 iframe（零引擎依赖是 P2a 的核心收益）
  await expect(page.getByTestId("scene-edit-frame")).toHaveCount(0);
});

test("编辑态加载沙箱引擎并完成握手", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createBoard(request, `编辑白板 ${stamp}`, scenePayload([]));
  await openBoard(page, docId);

  // 草稿文档默认就进编辑态：这里不再点「编辑」（顶栏的并排查看按钮 aria-label 也含
  // 「编辑」，按 role+name 会命中两个元素）
  const frameEl = page.getByTestId("scene-edit-frame");
  await expect(frameEl).toBeVisible({ timeout: 20_000 });

  // sandbox 必须只给 allow-scripts（不给 allow-same-origin），否则沙箱形同虚设
  await expect(frameEl).toHaveAttribute("sandbox", "allow-scripts");

  // 握手成功：加载遮罩消失 + iframe 内出现引擎容器
  await expect(page.getByTestId("scene-edit-loading")).toBeHidden({ timeout: 30_000 });
  const frame = page.frameLocator('[data-testid="scene-edit-frame"]');
  await expect(frame.locator(".excalidraw").first()).toBeVisible({ timeout: 30_000 });
});

test("三态导出返回正确类型与魔数", async ({ request }) => {
  const content = scenePayload([
    { id: "e1", type: "ellipse", x: 0, y: 0, width: 120, height: 60, strokeColor: "#2266cc" },
  ]);
  const docId = await createBoard(request, `导出白板 ${stamp}`, content);

  for (const [format, expectType, check] of [
    ["svg", "image/svg+xml", (body: string) => body.startsWith("<svg")],
    ["scene", "application/json", (body: string) => JSON.parse(body).version === 1],
  ] as const) {
    // 导出要读响应头，apiCall 只返回 status/body，这里直连 request
    const res = await request.get(`/api/v1/workspaces/${wid}/documents/${docId}/export?format=${format}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status(), `${format}: ${res.status()}`).toBe(200);
    expect(String(res.headers()["content-type"] ?? "")).toContain(expectType);
    expect(check(await res.text())).toBe(true);
  }

  // PNG 是二进制：apiCall 会尝试 JSON 解析（二进制拿不到 body），
  // 这里用 request 直连相对路径（baseURL 由 playwright 配置注入），只读字节与头
  const pngRes = await request.get(`/api/v1/workspaces/${wid}/documents/${docId}/export?format=png`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(pngRes.status()).toBe(200);
  expect(pngRes.headers()["content-type"]).toBe("image/png");
  const bytes = await pngRes.body();
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
});

test("引擎文件版本（2）不污染内部 schema：保存不被拒", async ({ request }) => {
  // 用户从 excalidraw.com 导入一个 version:2 的文件 → 归一化为 1 → 后续保存必须成功
  const docId = await createBoard(request, `版本归一 ${stamp}`, scenePayload([]));
  const engineStyle = JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: "https://excalidraw.com",
    elements: [{ id: "a", type: "rectangle", x: 0, y: 0, width: 40, height: 40 }],
    appState: { viewBackgroundColor: "#fff" },
    files: {},
  });

  // 写路径权威校验：version 2 必须被拒（内部 schema 只认 1）
  const rejected = await apiCall(request, token, "put", `/workspaces/${wid}/documents/${docId}/content`, {
    content: engineStyle,
  });
  expect(rejected.status, JSON.stringify(rejected.body)).toBe(400);
  expect(JSON.stringify(rejected.body)).toContain("scene_version_unsupported");

  // 归一化后（子应用做的事）必须通过
  const normalized = JSON.stringify({
    type: "excalidraw",
    version: 1,
    source: "cndb:scene-app",
    elements: [{ id: "a", type: "rectangle", x: 0, y: 0, width: 40, height: 40 }],
    appState: { viewBackgroundColor: "#fff" },
    source_version: 2,
  });
  const accepted = await apiCall(request, token, "put", `/workspaces/${wid}/documents/${docId}/content`, {
    content: normalized,
  });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
});

test("画图 → 保存 → 刷新：改动不丢且不误报引擎不可用", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createBoard(request, `保存往返 ${stamp}`, scenePayload([]));
  await openBoard(page, docId);
  await drawRectangle(page);

  // 打开白板不等于有改动：引擎挂载 / 程序化 init 都会触发 onChange，
  // 不把「净变化」作为判据的话，一进编辑器就显示「未保存」
  const dirtyTag = page.getByTestId("scene-dirty-tag");
  await expect(dirtyTag).toBeVisible({ timeout: 20_000 });

  // 有引擎改动时保存按钮必须可用（只比 content state 的话永远是灰的）
  const saveBtn = page.getByTestId("doc-save-btn");
  await expect(saveBtn).toBeEnabled({ timeout: 20_000 });
  await saveBtn.click();
  await expect(page.getByText(/草稿已保存|内容与当前版本一致/)).toBeVisible({ timeout: 20_000 });
  await expect(dirtyTag).toHaveText("已同步", { timeout: 20_000 });
  expect(await serverElementCount(request, docId)).toBe(1);

  // 引擎已握手却仍被 8s 超时降级，是这一轮最刺眼的误报
  await page.waitForTimeout(9_000);
  await expect(page.getByTestId("scene-engine-failed")).toHaveCount(0);
  await expect(page.getByTestId("scene-edit")).toHaveCount(1);

  // 刷新后仍然能看到刚画的元素
  await page.reload();
  await expect(page.getByTestId("doc-page")).toBeVisible({ timeout: 30_000 });
  const meta = page.getByTestId("scene-meta").or(page.getByTestId("scene-edit-meta"));
  await expect(meta.first()).toContainText("1 个元素", { timeout: 30_000 });
});

test("编辑后直接切查看：先落草稿再卸载编辑器", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createBoard(request, `切查看 ${stamp}`, scenePayload([]));
  await openBoard(page, docId);
  await drawRectangle(page);
  await expect(page.getByTestId("doc-save-btn")).toBeEnabled({ timeout: 20_000 });

  await page.getByTestId("doc-mode-switch").getByRole("button", { name: "查看" }).click();

  // 只读视图必须展示编辑后的画布（切走会卸载 iframe，取正文必须在卸载前完成）
  await expect(page.getByTestId("scene-view")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("scene-meta")).toContainText("1 个元素", { timeout: 20_000 });
  expect(await serverElementCount(request, docId)).toBe(1);
});

test("引擎降级后「重试」能回到编辑器（不是只能刷新）", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createBoard(request, `重试 ${stamp}`, scenePayload([]));
  await openBoard(page, docId);
  const frame = page.frameLocator('[data-testid="scene-edit-frame"]');
  await expect(frame.locator(".excalidraw").first()).toBeVisible({ timeout: 30_000 });

  // 模拟引擎自报错误（真实路径：子应用 post({type:'error'})）
  await page.evaluate(() => {
    const target = document.querySelector('[data-testid="scene-edit-frame"]') as HTMLIFrameElement;
    window.dispatchEvent(
      new MessageEvent("message", { data: { type: "error", message: "引擎崩溃（测试注入）" }, source: target.contentWindow }),
    );
  });
  await expect(page.getByTestId("scene-engine-failed")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/你的数据没有丢失/)).toBeVisible();

  await page.getByTestId("scene-engine-retry").click();
  // 降级视图里必须还能点重试：宿主页面若把整个编辑器换掉，按钮就随之消失了
  await expect(page.getByTestId("scene-edit")).toBeVisible({ timeout: 30_000 });
  await expect(frame.locator(".excalidraw").first()).toBeVisible({ timeout: 30_000 });
});
