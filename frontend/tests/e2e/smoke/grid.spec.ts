/** P0 Smoke — Grid 表格渲染与基础操作（仅 chromium-authed）. */
import { test, expect } from "../fixtures/auth";
import type { Page } from "@playwright/test";

import { getTableId, getWorkspaceId } from "../helpers/api";

const ANON = ["setup", "chromium-anon"];
/** seed 数据里固定存在的表（examples/datasets/工作区-某企业销售管理） */
const WORKSPACE_NAME = "某企业销售管理";
const TABLE_NAME = "员工表";

/**
 * 直达目标表页：**经 API 解析 wid / tid，不靠 UI 逐级点击**。
 *
 * 旧实现是「`/` → `/w` → 点第一个工作区行 → 点侧栏『员工表』」四段跳转，两个隐患：
 * 1. 点的是「第一个」工作区行，而列表顺序由 `sortWorkspaces`（pinned / 自定义排序 / id）
 *    决定 —— 一旦 seed 或偏好变化，点的就不是「某企业销售管理」，『员工表』根本不在侧栏；
 * 2. 四段跳转各自等渲染，shard 并发下累计超过 30s 用例超时（2026-12-05 CI 实测
 *    `1 flaky`：首跑 30.1s 超时、重试通过）。
 *
 * 与 `tests/e2e/perf/grid-lcp.spec.ts::gotoGrid` 同一口径：URL 由 API 解析，页面只加载一次。
 * 本文件只验「表页渲染与数据」，入口链路（页签 / 侧栏）由 navigation.spec.ts 与
 * workspace.spec.ts 负责，两类断言不再混在一条用例里。
 */
async function gotoGrid(page: Page) {
  const wid = await getWorkspaceId(page.request, WORKSPACE_NAME);
  const tid = await getTableId(page.request, wid, TABLE_NAME);
  await page.goto(`/w/${wid}/tables/${tid}`);
  await expect(page.getByRole("button", { name: /新增行/ })).toBeVisible({ timeout: 20_000 });
}

test.describe("Grid 表格", () => {
  test("Grid 骨架：工具栏 + Antd Table", async ({ page }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");
    await gotoGrid(page);

    // 表级面包屑已取消（2026-11-03）：表上下文只保留工作区级页签 + 工具栏
    await expect(page.getByTestId("table-crumb")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /新增行/ })).toBeVisible();

    // Antd Table
    await expect(page.locator(".ant-table")).toBeVisible();
  });

  test("员工表有 5 条 seed 记录", async ({ page }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");
    await gotoGrid(page);

    // 分页 showTotal 渲染信号（虚拟滚动下行 DOM 不固定为 tr.ant-table-row）。
    // 总数不锁死 5：row-crud.spec.ts 与本文件跨文件并行，其 CRUD 窗口内总数
    // 会瞬时为 6；精确计数断言由同文件串行执行的 row-crud 用例持有。
    await expect(page.getByText(/共 \d+ 条/)).toBeVisible();
    // 5 条 seed 姓名逐行可见 —— 比单一计数更确定性地证明 seed 完整（可查出缺行）
    for (const name of ["张三", "李四", "王五", "赵六", "钱七"]) {
      await expect(page.getByText(name).first()).toBeVisible();
    }
  });
});
