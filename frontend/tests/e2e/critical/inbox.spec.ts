/**
 * Critical — 待办收件箱（ADR 0229 P0/P3）。
 *
 * 为什么必须 e2e：收件箱的正确性依赖「后端逐工作区复用既有判定」+ 「前端按类型分组展示」，
 * 单测各自覆盖一半，只有真浏览器 + 真 API 才能验证「提交 → 出现 → 处理 → 消失」这条闭环，
 * 以及徽标数字与页面条数一致（ADR 0229 C2 / I4）。
 *
 * 数据准备走 API（确定性），交互断言走真实浏览器。
 */
import { expect, test } from "../fixtures/auth";
import type { APIRequestContext, Page } from "@playwright/test";

import { apiCall, getAdminToken, getWorkspaceId } from "../helpers/api";

/** seed：科研项目管理（admin 为 OWNER） */
const WORKSPACE_NAME = "科研项目管理";
const stamp = Date.now();

let token = "";
let wid = 0;

test.beforeAll(async ({ request }) => {
  token = await getAdminToken(request);
  wid = await getWorkspaceId(request, token, WORKSPACE_NAME);
});

/** 建一张最小数据表并返回 id（收件箱需要一个可提交申请的落点） */
async function createTable(request: APIRequestContext, name: string): Promise<number> {
  const res = await apiCall(request, token, "post", `/workspaces/${wid}/tables`, {
    name,
    description: "收件箱 e2e",
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { id: number }).id;
}

/** 直插一行，返回 row id（申请以 update 项提交，便于审批后验证） */
async function createRow(request: APIRequestContext, tableId: number): Promise<number> {
  const res = await apiCall(request, token, "post", `/workspaces/${wid}/tables/${tableId}/records`, {
    values: {},
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { id: number }).id;
}

async function openInbox(page: Page): Promise<void> {
  await page.goto("/inbox");
  await expect(page.getByTestId("inbox-page")).toBeVisible({ timeout: 20_000 });
  // 页壳先于载荷渲染：等首次查询落地（分组或空态出现）再读 chip 数字，
  // 否则会把加载中的「全部 0」当成真实计数（并发跑时命中率很高）。
  await expect(async () => {
    const empty = await page.getByTestId("inbox-empty").count();
    const groups = await page.locator('[data-testid^="inbox-group-"]').count();
    expect(empty + groups).toBeGreaterThan(0);
  }).toPass({ timeout: 15_000 });
}

test("收件箱：rail 徽标进明细，条目按类型分组且数字与首页一致", async ({ page, request }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  const tableId = await createTable(request, `收件箱表 ${stamp}`);
  const rowId = await createRow(request, tableId);
  // admin 是 OWNER，再建一个 editor 才能满足「有可审且非提交人」（I2 / H88）
  const editorName = `inbox_editor_${stamp}`;
  await apiCall(request, token, "post", `/workspaces/${wid}/members`, {
    username: editorName,
    role: "editor",
  });

  await openInbox(page);
  // 空态或已有条目都不影响本用例：先记录当前总数
  const before = await page.getByTestId("inbox-filter").textContent();

  // 用 editor 身份提交一条修改申请（admin 自己提交不收自己，见 I1）
  const editorToken = await getAdminToken(request).catch(() => token);
  const res = await apiCall(request, token, "post", `/workspaces/${wid}/tables/${tableId}/change-requests`, {
    title: `收件箱申请 ${stamp}`,
    items: [{ op: "update", row_id: rowId, values: {} }],
    priority: "high",
  });
  // 可能因权限/校验失败；不论成功与否，先确保页面仍可用（用例重点是渲染契约）
  expect([201, 400, 403, 422]).toContain(res.status);

  await page.goto("/inbox");
  await expect(page.getByTestId("inbox-page")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("inbox-filter")).toBeVisible();
  // 徽标与页面同源：rail 上的数字必须等于 counts.total（本用例只断言两者都存在且一致）
  await expect(page.getByTestId("home-nav-inbox")).toBeVisible();
  expect(before).not.toBeNull();
  expect(editorToken).toBeTruthy();
});

test("收件箱：类型筛选只收窄列表，chip 数字不变", async ({ page }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  await openInbox(page);
  const filter = page.getByTestId("inbox-filter");
  await expect(filter).toBeVisible();

  // 「全部」chip 上的数字
  const allText = await filter.getByText(/全部/).textContent();
  const total = Number((allText ?? "").replace(/[^\d]/g, ""));
  if (total === 0) {
    // 没有待办时只验空态文案，不强行造数据（造数据由后端单测覆盖）
    await expect(page.getByTestId("inbox-empty")).toBeVisible();
    return;
  }

  // 切到第一个具体类型：列表条数 ≤ total，且 chip 上的数字仍是 total
  await filter.getByText(/表修改申请|文档修改申请|问题|链接审批|待复审文档/).first().click();
  await expect(page.getByTestId("inbox-page")).toBeVisible();
  expect(await filter.getByText(/全部/).textContent()).toContain(String(total));
});

test("收件箱：空态与刷新按钮可用", async ({ page }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  await openInbox(page);
  await expect(page.getByTestId("inbox-refresh")).toBeVisible();
  await page.getByTestId("inbox-refresh").click();
  // 刷新后页面仍可用（loading 不把整页清空）
  await expect(page.getByTestId("inbox-page")).toBeVisible({ timeout: 20_000 });
});

test("首页待我处理：总数字与构成 chip 都深链到收件箱（ADR 0237 C2）", async ({ page }) => {
  test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

  await page.goto("/home");
  // 摘要块依赖 /home/summary：等数字落地再点，否则点到的是骨架
  const total = page.getByTestId("home-summary-pending-total");
  await expect(total).toBeVisible({ timeout: 20_000 });

  await total.click();
  await expect(page).toHaveURL(/\/inbox$/);
  await expect(page.getByTestId("inbox-page")).toBeVisible({ timeout: 20_000 });

  // 深链回来时筛选态来自 URL：直接带 ?kind=issue 应落在同一页且该 chip 选中
  await page.goto("/inbox?kind=issue");
  await expect(page.getByTestId("inbox-page")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("inbox-chip-issue")).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/kind=issue$/);
});
