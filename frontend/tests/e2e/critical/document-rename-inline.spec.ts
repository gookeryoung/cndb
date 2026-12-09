/**
 * Critical — 文档重命名就地化与入口可见（需求 0197）。
 *
 * 覆盖：
 * 1) 列表行悬停铅笔 → 就地输入框改名 → Enter 提交，左树与列表同步新标题；
 * 2) `F2` 对聚焦行进入就地编辑（不弹 Modal）；
 * 3) 行右键菜单「重命名」走同一条就地路径；
 * 4) 勾选两篇 → 批量栏「重命名」→ 规则预览 → 提交，两篇标题同时变化。
 *
 * 为什么必须 E2E：改名入口与焦点行为由真实浏览器布局（hover / 右键 / 键盘）决定，
 * jsdom 单测只能验证载荷与组件结构。
 */
import { expect, test } from "../fixtures/auth";
import type { APIRequestContext } from "@playwright/test";

import { apiCall, getAdminToken } from "../helpers/api";

const stamp = Date.now();

test.describe.configure({ timeout: 120_000 });

let wsId: number;
let token: string;

/** 独立的专属工作区（不复用 seed 工作区）：
 *
 * 本文件含 4 条重命名用例，每条都建文档并断言列表行 / 左树同步更新。
 * 原先共用 seed 的「科研项目管理」，而 8+ 个 critical spec 都落在该工作区上：
 * CI 并行（4 worker）时其它用例的写入会触发本页 `['documents', wid]` 失效重拉，
 * 把编辑态与断言窗口冲掉——表现为「输入框已隐藏、行标题仍是旧值」的 flaky
 * （实测并行约 2%、串行 61/61 全过）。改为本文件独占一个工作区后，用例之间
 * 与文件之间都没有共享写入面。 */
test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
  token = await getAdminToken(request);
  const created = await apiCall(request, token, "post", "/workspaces", {
    name: `重命名回归 ${stamp}`,
    modules: ["tables", "documents"],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  wsId = (created.body as { id: number }).id;
});

test.afterAll(async ({ request }: { request: APIRequestContext }) => {
  if (wsId) await apiCall(request, token, "delete", `/workspaces/${wsId}`).catch(() => undefined);
});

async function createDoc(request: APIRequestContext, title: string): Promise<number> {
  const created = await apiCall(request, token, "post", `/workspaces/${wsId}/documents`, {
    title,
    content: `# ${title}\n\n重命名 e2e 正文。\n`,
    status: "published",
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return (created.body as { id: number }).id;
}

async function openList(page: import("@playwright/test").Page): Promise<void> {
  await page.goto(`/w/${wsId}/documents`);
  await expect(page.getByTestId("doc-list")).toBeVisible({ timeout: 20_000 });
}

test("悬停铅笔就地改名：Enter 提交后列表与左树同步", async ({ page }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");
  const title = `就地改名 ${stamp}`;
  const docId = await createDoc(page.request, title);
  await openList(page);

  const row = page.getByTestId(`doc-row-${docId}`);
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.hover();
  await page.getByTestId(`doc-row-rename-btn-${docId}`).click();

  const input = page.getByTestId("doc-rename-input");
  await expect(input).toBeVisible();
  await expect(input).toHaveValue(title);
  await input.fill(`${title}-v2`);
  await input.press("Enter");

  // 就地编辑框消失，行与左树都是新标题
  await expect(input).toBeHidden({ timeout: 10_000 });
  await expect(row).toContainText(`${title}-v2`);
  await expect(page.getByTestId(`doc-tree-doc-${docId}`)).toContainText(`${title}-v2`);
});

test("F2 与右键菜单：同样进入就地编辑，不弹 Modal", async ({ page }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");
  const title = `F2改名 ${stamp}`;
  const docId = await createDoc(page.request, title);
  await openList(page);

  const row = page.getByTestId(`doc-row-${docId}`);
  await expect(row).toBeVisible({ timeout: 20_000 });

  // 勾选框不触发跳转，焦点留在行内 → F2 落到该行
  await page.getByTestId(`doc-select-${docId}`).click();
  await page.keyboard.press("F2");
  const input = page.getByTestId("doc-rename-input");
  await expect(input).toBeVisible();
  // 就地编辑：没有标题为「重命名「…」」的弹窗
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await input.press("Escape");
  await expect(input).toBeHidden();

  // 右键菜单走同一条就地路径并可提交
  await row.click({ button: "right" });
  await page.getByTestId(`doc-row-rename-${docId}`).click();
  const again = page.getByTestId("doc-rename-input");
  await expect(again).toBeVisible();
  await again.fill(`${title}-v2`);
  await again.press("Enter");
  await expect(again).toBeHidden({ timeout: 10_000 });
  await expect(row).toContainText(`${title}-v2`);
});

test("勾选两篇 → 批量重命名（前缀规则 + 预览）", async ({ page }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");
  const a = await createDoc(page.request, `批量甲 ${stamp}`);
  const b = await createDoc(page.request, `批量乙 ${stamp}`);
  await openList(page);

  await expect(page.getByTestId(`doc-row-${a}`)).toBeVisible({ timeout: 20_000 });
  await page.getByTestId(`doc-select-${a}`).click();
  await page.getByTestId(`doc-select-${b}`).click();
  await page.getByTestId("doc-batch-rename").click();

  const preview = page.getByTestId("doc-batch-rename-preview");
  await expect(preview).toBeVisible();
  await page.getByTestId("doc-batch-rename-value").fill("Q4-");
  await expect(preview).toContainText(`Q4-批量甲 ${stamp}`);

  await page.getByRole("dialog").getByRole("button", { name: /^重\s*命\s*名$/ }).click();
  await expect(page.getByTestId(`doc-row-${a}`)).toContainText(`Q4-批量甲 ${stamp}`, { timeout: 15_000 });
  await expect(page.getByTestId(`doc-row-${b}`)).toContainText(`Q4-批量乙 ${stamp}`);
});
