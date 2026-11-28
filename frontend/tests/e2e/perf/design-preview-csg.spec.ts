/** 设计预览求值性能基准（需求 0194 C6）—— @perf 观察期.
 *
 * 与 `design-assembly-open.spec.ts` 的分工：
 * - 那条测「打开编辑器」的整链路，夹具是 200 × 10 个 `box`（纯图元、几乎不做 CSG），
 *   因此**测不出布尔求值的瓶颈**（实测现状 205 ms，优化前后几乎一样）；
 * - 本条专门压布尔：20 个「板 + 8 通孔」实例（每实例 1 个 difference × 9 子体，
 *   fn=64），实测现状 48.7 s、LOD 后 1.6 s、LOD + 形状去重后 89 ms。
 *
 * 断言（3 次中位数）：
 * - 3D 首帧（canvas 可见）≤ 1500 ms（沿用 0086 C9 口径）
 * - CSG 全量替换完成（`design-preview-loading` 消失且宿主无 `data-eval-failed`）≤ 3000 ms
 * - 单次长任务 ≤ 200 ms（沿用）
 *
 * 手动：pnpm e2e --project=chromium-authed tests/e2e/perf/design-preview-csg.spec.ts --workers=1
 */

import { test, expect } from "../fixtures/auth";
import type { APIRequestContext } from "@playwright/test";
import { getAdminToken } from "../helpers/api";

const ANON = ["setup", "chromium-anon"];
const WID = 1;

const CANVAS_LIMIT_MS = 1500;
const CSG_LIMIT_MS = 3000;
const LONGTASK_LIMIT_MS = 200;
const RUNS = 3;
/** 实例数量：20 个已能把现状推到 48.7 s，同时不至于让优化后路径失去意义 */
const INSTANCES = Number(process.env.PERF_INSTANCES ?? 20);

async function authHeaders(request: APIRequestContext) {
  const token = await getAdminToken(request);
  return { Authorization: `Bearer ${token}` };
}

/** 零件：200×120×12 的板，减 8 个 fn=64 的通孔（工程件最常见的布尔形态） */
function partContent(): string {
  const holes = [
    [-80, -40], [-80, 40], [-30, -40], [-30, 40],
    [30, -40], [30, 40], [80, -40], [80, 40],
  ];
  const lines = [
    "param w = 200",
    "param h = 120",
    "param t = 12",
    "param d = 10",
    "param fnn = 64",
    "difference {",
    "  box(size = [w, h, t])",
  ];
  for (const [x, y] of holes) {
    lines.push(`  translate([${x}, ${y}, -1]) cyl(d = d, h = t + 2, fn = fnn)`);
  }
  lines.push("}");
  return lines.join("\n");
}

/** 装配：N 个零件实例按网格排布（每实例一个独立位姿 → 完整节点 JSON 各不相同） */
function assemblyContent(fileKey: string): string {
  const lines: string[] = [];
  for (let i = 0; i < INSTANCES; i += 1) {
    const x = (i % 10) * 260;
    const y = Math.floor(i / 10) * 160;
    lines.push(`translate([${x}, ${y}, 0]) use "${fileKey}" as p${i}`);
  }
  return lines.join("\n");
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

interface OpenMetrics {
  canvasMs: number;
  csgMs: number;
  maxLongTaskMs: number;
}

test.describe("性能基准：布尔重模型预览求值（需求 0194 C6）", () => {
  test("20 × 板 8 孔：首帧 / CSG 完成 / 长任务三阈值", { tag: "@perf" }, async ({ page, request }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");
    test.setTimeout(240_000);

    const stamp = Date.now();
    const partKey = `perf_plate_${stamp}`;
    const partTitle = `性能板件 ${stamp}`;
    const asmTitle = `性能布尔装配 ${stamp}`;
    const ids: number[] = [];

    const partRes = await request.post(`/api/v1/workspaces/${WID}/designs`, {
      headers: await authHeaders(request),
      data: { title: partTitle, content: partContent(), kind: "part", file_key: partKey },
    });
    expect(partRes.ok(), `零件创建失败: ${await partRes.text()}`).toBeTruthy();
    ids.push(((await partRes.json()) as { id: number }).id);

    const asmRes = await request.post(`/api/v1/workspaces/${WID}/designs`, {
      headers: await authHeaders(request),
      data: { title: asmTitle, content: assemblyContent(partKey), kind: "assembly" },
    });
    expect(asmRes.ok(), `装配创建失败: ${await asmRes.text()}`).toBeTruthy();
    const asmId = ((await asmRes.json()) as { id: number }).id;
    ids.push(asmId);

    try {
      await page.addInitScript(() => {
        (window as unknown as { __longTasks: Array<{ d: number; t: number }> }).__longTasks = [];
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            (window as unknown as { __longTasks: Array<{ d: number; t: number }> }).__longTasks.push({
              d: entry.duration,
              t: entry.startTime,
            });
          }
        });
        observer.observe({ type: "longtask", buffered: true });
      });

      // 预热：落地编辑器 chunk（不计入指标）
      await page.goto(`/w/${WID}/design`);
      await page.waitForURL(/\/w\/1\/design\/\d+$/, { timeout: 30_000 });
      await expect(page.getByTestId("sider-designs")).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(2200);

      const runs: OpenMetrics[] = [];
      for (let i = 0; i < RUNS; i += 1) {
        const t0 = await page.evaluate(() => performance.now());
        await page.goto(`/w/${WID}/design/${asmId}`);
        // 首帧：画布挂载（骨架已铺出）
        await expect(page.getByTestId("design-preview-canvas")).toBeVisible({ timeout: 30_000 });
        const canvasMs = Math.round((await page.evaluate(() => performance.now())) - t0);

        // CSG 全量替换完成：载入层消失（0192 C5 语义 = 首帧；这里等 Worker 收口）
        await expect(page.getByTestId("design-preview-loading")).toHaveCount(0, { timeout: 60_000 });
        // 状态条不再显示「计算中…」才算几何全部就位
        await expect(page.getByTestId("design-statusbar")).not.toContainText("计算中", { timeout: 60_000 });
        // 需求 0194 C3：这一档几何不该出现求值失败（共面退化会置 data-eval-failed）
        await expect(page.getByTestId("design-preview-host")).not.toHaveAttribute("data-eval-failed", /\d+/);
        const csgMs = Math.round((await page.evaluate(() => performance.now())) - t0);

        const maxLongTaskMs = await page.evaluate(({ since }) => {
          const tasks = (window as unknown as { __longTasks: Array<{ d: number; t: number }> })
            .__longTasks.filter((item) => item.t >= since);
          return tasks.length ? Math.max(...tasks.map((item) => item.d)) : 0;
        }, { since: t0 });
        runs.push({ canvasMs, csgMs, maxLongTaskMs });
        // 每次之间回列表，避免命中同一次挂载
        await page.goto(`/w/${WID}/design`);
        await page.waitForTimeout(600);
      }

      const med = {
        canvas: median(runs.map((r) => r.canvasMs)),
        csg: median(runs.map((r) => r.csgMs)),
        longTask: median(runs.map((r) => r.maxLongTaskMs)),
      };
      const detail = runs
        .map((r, i) => `run${i + 1}: canvas=${r.canvasMs}ms csg=${r.csgMs}ms longTask=${Math.round(r.maxLongTaskMs)}ms`)
        .join("; ");
      const summary = `中位数 canvas=${med.canvas}ms csg=${med.csg}ms longTask=${Math.round(med.longTask)}ms`;
      console.log(`[perf design-preview-csg] ${summary} | ${detail}`);

      expect(med.canvas, `${summary} | ${detail}`).toBeLessThan(CANVAS_LIMIT_MS);
      expect(med.csg, `${summary} | ${detail}`).toBeLessThan(CSG_LIMIT_MS);
      expect(med.longTask, `${summary} | ${detail}`).toBeLessThan(LONGTASK_LIMIT_MS);
    } finally {
      for (const id of ids.reverse()) {
        await request
          .delete(`/api/v1/workspaces/${WID}/designs/${id}`, { headers: await authHeaders(request) })
          .catch(() => undefined);
      }
    }
  });
});
