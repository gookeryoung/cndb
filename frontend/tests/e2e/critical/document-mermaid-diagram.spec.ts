/**
 * Critical — 正文里的 Mermaid 图块（需求 0212 / ADR 0212 P3）。
 *
 * 为什么必须 E2E：Mermaid 依赖真实 SVG 布局（`getBBox` / `getComputedTextLength`），
 * jsdom 里渲染必然失败，单测只能验「白名单判定 + 降级不阻断整篇」
 * （见 `components/Document/MermaidBlock.test.tsx` / `MarkdownPreview.mermaid.test.tsx`）。
 * 这里断言的是「真的画出来了、白名单外的真的不给画、坏语法真的只坏一块」。
 *
 * 覆盖：
 * 1) ```mermaid 围栏渲染成 SVG，不再当代码块；
 * 2) 白名单外的图类型给占位，不加载引擎；
 * 3) 坏语法单块降级，同篇其它正文照常显示。
 */
import { expect, test } from "../fixtures/auth";
import type { APIRequestContext, Page } from "@playwright/test";

import { apiCall, getAdminToken, getWorkspaceId } from "../helpers/api";

/** seed：科研项目管理（admin 为 OWNER） */
const WORKSPACE_NAME = "科研项目管理";
const stamp = Date.now();

let wid: number;
let token: string;

test.describe.configure({ timeout: 120_000, mode: "serial" });

const FLOWCHART = "flowchart TD\n  A[发起] --> B{评审}\n  B -->|通过| C[归档]\n";

test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
  token = await getAdminToken(request);
  wid = await getWorkspaceId(request, WORKSPACE_NAME);
});

/** 建一篇 Markdown 文档并直接写正文（确定性，不走编辑器输入） */
async function createDoc(
  request: APIRequestContext,
  title: string,
  content: string,
): Promise<number> {
  const res = await apiCall(request, token, "post", `/workspaces/${wid}/documents`, {
    title,
    content,
    content_type: "markdown",
    status: "published",
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { id: number }).id;
}

async function openDoc(page: Page, docId: number): Promise<void> {
  await page.goto(`/w/${wid}/documents/${docId}`);
  await expect(page.getByTestId("doc-page")).toBeVisible({ timeout: 30_000 });
  const viewBtn = page.getByTestId("doc-mode-switch").getByRole("button", { name: "查看" });
  if (await viewBtn.isVisible().catch(() => false)) await viewBtn.click();
}

test("mermaid 围栏渲染成 SVG，不再是代码块", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createDoc(request, `Mermaid 流程图 ${stamp}`, `前文\n\n\`\`\`mermaid\n${FLOWCHART}\`\`\`\n\n后文\n`);
  await openDoc(page, docId);

  const block = page.getByTestId("cn-mermaid-block");
  await expect(block).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("cn-mermaid-badge")).toHaveText("Mermaid · 流程图");
  // 真引擎：块里出现 Mermaid 生成的 svg，且带节点标签
  const svg = block.getByTestId("cn-mermaid-svg").locator("svg");
  await expect(svg.first()).toBeVisible({ timeout: 30_000 });
  await expect(block).toContainText("评审", { timeout: 30_000 });

  // 图块之外照常是 Markdown
  await expect(page.getByText("前文")).toBeVisible();
  await expect(page.getByText("后文")).toBeVisible();
});

test("白名单外的图类型给占位，不渲染", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createDoc(
    request,
    `Mermaid 饼图 ${stamp}`,
    "```mermaid\npie\n  \"甲\": 1\n  \"乙\": 2\n```\n",
  );
  await openDoc(page, docId);

  await expect(page.getByTestId("cn-mermaid-unsupported")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("cn-mermaid-svg")).toHaveCount(0);
});

test("坏语法只坏一块，同篇其它正文照常", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const docId = await createDoc(
    request,
    `Mermaid 坏语法 ${stamp}`,
    "正文照常\n\n```mermaid\nflowchart TD\n  A -->\n```\n",
  );
  await openDoc(page, docId);

  await expect(page.getByTestId("cn-mermaid-failed")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("正文照常")).toBeVisible();
});
