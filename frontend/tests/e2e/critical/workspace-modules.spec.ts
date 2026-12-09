/**
 * Critical — 工作区功能模块勾选与导航门控（ADR 0080 / 需求 0081 导航形态 / ADR 0211）。
 *
 * 覆盖用户拍板的验收链路：
 * 1) 仅勾「文档」的工作区：落地 /documents，顶栏一级导航不含数据表，
 *    二级页签不含数据分析 / 数据同步，文档质量检查在文档区胶囊页签；
 * 2) 未开放段（/tables、/analytics）自动重定向到落地段；
 * 3) 设置页取消「文档」后仅剩数据表 → 访问 /documents 自动重定向到 /tables；
 * 4) 已移除的设计模块：`modules` 含 `design` 的写请求返回 422（ADR 0211 D6）。
 *
 * 为什么必须 E2E：门控重定向 / 导航集合 / 落地段依赖真实路由与后端 modules 字段，
 * jsdom 单测无法覆盖真实导航链路。
 */
import { expect, test } from "../fixtures/auth";
import type { APIRequestContext } from "@playwright/test";

import { apiCall, getAdminToken } from "../helpers/api";

test.describe.configure({ timeout: 90_000 });

let wid: number;
let token: string;
const stamp = Date.now();

test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
  token = await getAdminToken(request);
  const created = await apiCall(request, token, "post", "/workspaces", {
    name: `模块勾选回归 ${stamp}`,
    modules: ["tables", "documents"],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  wid = (created.body as { id: number }).id;
});

test.afterAll(async ({ request }: { request: APIRequestContext }) => {
  if (wid) await apiCall(request, token, "delete", `/workspaces/${wid}`).catch(() => undefined);
});

test.describe("工作区模块勾选与导航门控", () => {
  test("双模块工作区：导航按模块收敛，文档段质量检查在胶囊页签", async ({ page }) => {
    await page.goto(`/w/${wid}`);
    // **先等应用外壳就绪，再断言 URL**（2026-12 CI shard 4 flaky 修复）：
    // 冷启动（无缓存）时文档页 chunk 未到货，重定向还没发生，直接断言 URL 会
    // 落在 5s 默认超时上；重试时 chunk 已进 HTTP 缓存所以必过——这正是
    // 「首次失败、retry 通过」的成因。锚在外壳可见上，URL 只是它的结果。
    const nav = page.getByTestId("ws-module-nav");
    await expect(nav).toBeVisible({ timeout: 30_000 });
    // 落地段 = 第一个可用模块：tables → documents，默认秩序落数据表
    await expect(page).toHaveURL(new RegExp(`/w/${wid}/tables`), { timeout: 30_000 });
    await expect(nav.getByTestId("ws-nav-tables")).toBeVisible();
    await expect(nav.getByTestId("ws-nav-documents")).toBeVisible();
    await expect(nav.getByTestId("ws-nav-settings")).toBeVisible();
    // 设计模块已移除（ADR 0211）：一级导航不再有该入口
    await expect(nav.getByTestId("ws-nav-design")).toHaveCount(0);

    // 切到文档段：数据表派生页签收敛，质量检查由文档区胶囊页签承载
    await nav.getByTestId("ws-nav-documents").click();
    await expect(page).toHaveURL(new RegExp(`/w/${wid}/documents`));
    await expect(page.getByTestId("document-tab-pipelines")).toBeVisible();
    await expect(page.getByRole("tab", { name: /数据分析/ })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: /数据同步/ })).toHaveCount(0);
  });

  test("仅勾文档的工作区：/tables 自动重定向到 /documents", async ({ page, request }) => {
    const created = await apiCall(request, token, "post", "/workspaces", {
      name: `仅文档回归 ${stamp}`,
      modules: ["documents"],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const docOnlyWid = (created.body as { id: number }).id;
    try {
      await page.goto(`/w/${docOnlyWid}/tables`);
      await expect(page).toHaveURL(new RegExp(`/w/${docOnlyWid}/documents`));
      // 顶栏一级导航按模块收敛：数据表不渲染
      await expect(page.getByTestId("ws-nav-tables")).toHaveCount(0);
    } finally {
      await apiCall(request, token, "delete", `/workspaces/${docOnlyWid}`).catch(() => undefined);
    }
  });

  test("设置页取消「文档」后，未开放段重定向到 /tables", async ({ page }) => {
    await page.goto(`/w/${wid}/settings`);
    const docCard = page.getByTestId("module-card-documents");
    await expect(docCard).toBeVisible({ timeout: 20_000 });
    await expect(docCard).toHaveAttribute("data-checked", "true");

    // **等 PATCH 真正完成再断言导航**（2026-12-06 CI shard 4 flaky 修复）。
    // 原写法点完卡片就断言 data-checked="false"、点保存后只等 toast：
    // 机器慢时（同一 shard 排队 + 前面用例拖慢）点击/保存的时序会错位，
    // 表现为「已点但属性没变」或「toast 已出但服务端 modules 还是旧值」。
    // 现在把断言锚在**网络层**：点击后必有一次状态变更，保存后必有一次 PATCH 成功。
    await docCard.click();
    await expect(docCard).toHaveAttribute("data-checked", "false");

    const patched = page.waitForResponse(
      (r) => r.url().includes(`/workspaces/${wid}`) && r.request().method() === "PATCH",
      { timeout: 20_000 },
    );
    await page.getByRole("button", { name: /保存设置/ }).click();
    const resp = await patched;
    expect(resp.status(), "PATCH 工作区应成功").toBe(200);
    // 直接核对服务端返回的模块集合，不依赖前端缓存刷新的快慢
    expect((await resp.json() as { modules: string[] }).modules).not.toContain("documents");
    await expect(page.getByText("设置已保存")).toBeVisible({ timeout: 20_000 });

    // 保存后访问文档段：已不开放，自动重定向到数据表
    await page.goto(`/w/${wid}/documents`);
    await expect(page).toHaveURL(new RegExp(`/w/${wid}/tables`));
  });

  test("已移除的设计模块：modules 含 design 的写请求返回 422", async ({ request }) => {
    const resp = await apiCall(request, token, "post", "/workspaces", {
      name: `已移除模块回归 ${stamp}`,
      modules: ["tables", "design"],
    });
    expect(resp.status).toBe(422);
  });
});
