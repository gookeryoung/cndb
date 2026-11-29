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

test("只读态用静态 SVG 渲染元素（引擎不可用时的兜底）", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const content = scenePayload([
    { id: "r1", type: "rectangle", x: 20, y: 20, width: 160, height: 90, strokeColor: "#333" },
    { id: "t1", type: "text", x: 40, y: 50, text: `卡片 ${stamp}`, fontSize: 20 },
  ]);
  const docId = await createBoard(request, `只读白板 ${stamp}`, content);
  await openBoard(page, docId);

  // 已发布前的草稿对创建者可见；只读视图按 kind 分派（不是 Markdown 编辑器）
  await expect(page.getByTestId("scene-view")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("scene-badge")).toHaveText("白板");
  // 静态 SVG 以 <img> 渲染：img 上下文不执行脚本（D15）
  await expect(page.getByTestId("scene-image")).toBeVisible();
  await expect(page.getByTestId("scene-meta")).toContainText("2 个元素");
});

test("编辑态加载沙箱引擎并完成握手", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createBoard(request, `编辑白板 ${stamp}`, scenePayload([]));
  await openBoard(page, docId);

  // 切到编辑态：草稿文档默认进编辑，但显式点一次更稳
  const editBtn = page.getByRole("button", { name: "编辑" });
  await editBtn.click();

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
    const res = await apiCall(request, token, "get", `/workspaces/${wid}/documents/${docId}/export?format=${format}`);
    expect(res.status, `${format}: ${JSON.stringify(res.body)}`).toBe(200);
    const contentType = String(res.headers["content-type"] ?? "");
    expect(contentType).toContain(expectType);
    expect(check(typeof res.body === "string" ? res.body : JSON.stringify(res.body))).toBe(true);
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
