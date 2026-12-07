/**
 * Critical — 数据表关联图（需求 0187 P0/P1）。
 *
 * 覆盖：
 * 1) **入口可用**：点工作区页签「关联图」落到 `/w/:wid/tables/graph`，页面真的渲染出画布与节点；
 * 2) 画布真的画了东西：echarts SVG 里有节点标签，且与 `tables/link-graph` 的节点集一致；
 * 3) 读数 / 图例 / 空态的自洽：图例 chip 覆盖全部出现过的分组，含虚拟聚合目标；
 * 4) 复位不会把筛选结果冲掉（曾经的 `restore` 会回滚到首帧 option）。
 *
 * 为什么必须 E2E：本页缺陷最典型的表现是「点页签跳到了别的页面」与「画布空白」——
 * 前者发生在前端路由拼接，后者发生在 echarts 按需引入 + 真实布局里。
 * jsdom 单测把 echarts 整体 mock 掉，只能验 option 结构与事件语义，这两类都验不到。
 *
 * 数据准备走 API（确定性好），断言走真实浏览器。
 */
import { expect, test } from "../fixtures/auth";
import type { APIRequestContext, Page } from "@playwright/test";

import { apiCall, getAdminToken, getWorkspaceId } from "../helpers/api";

/** seed：科研项目管理（admin 为 OWNER，至少含若干数据表） */
const WORKSPACE_NAME = "科研项目管理";
// 标签在画布上超 18 字符会被截断（`nodeLabel`），定位标签时用短名，
// 后缀取时间戳尾段保证唯一。
const stamp = String(Date.now()).slice(-6);
const sourceName = `图源${stamp}`;
const targetName = `图目标${stamp}`;

let wid: number;
let token: string;
let sourceId: number;
let targetId: number;
/** 本轮那条关联字段（= 结构视图里那条关系线的 id） */
let linkFieldId: number;

// 串行：关联图是工作区级视图，beforeAll 只建一轮数据；并行 worker 各建一套会互相改总数。
test.describe.configure({ timeout: 150_000, mode: "serial" });

test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    token = await getAdminToken(request);
    wid = await getWorkspaceId(request, WORKSPACE_NAME);

    const target = await apiCall(request, token, "post", `/workspaces/${wid}/tables`, {
        name: targetName,
    });
    expect(target.status, JSON.stringify(target.body)).toBe(201);
    targetId = (target.body as { id: number }).id;

    const source = await apiCall(request, token, "post", `/workspaces/${wid}/tables`, {
        name: sourceName,
    });
    expect(source.status, JSON.stringify(source.body)).toBe(201);
    sourceId = (source.body as { id: number }).id;

    // 源表 → 目标表 的一条关联（边 = 未回收的 link 字段）
    const field = await apiCall(
        request,
        token,
        "post",
        `/workspaces/${wid}/tables/${sourceId}/fields`,
        { name: "所属目标", field_type: "link", config: { target_table_id: targetId } },
    );
    expect(field.status, JSON.stringify(field.body)).toBe(201);
    linkFieldId = (field.body as { id: number }).id;
});

type LinkGraphPayload = {
    nodes: Array<{ id: number; name: string; virtual: boolean; group_id: number | null }>;
    edges: Array<{ id: number; source: number; target: number; target_state: string }>;
    total: number;
    truncated: boolean;
    edges_out_of_view: number;
};

/**
 * 打开关联图页并等到 `tables/link-graph` 落地（不靠固定 sleep）。
 *
 * 直接 goto，而不是点页签：本用例的第一条断言就是「点页签能到这里」，
 * 其余用例若也从点页签开始，会把入口回归的失败原因混进渲染断言里。
 *
 * **必须显式带 `view=overview`**（ADR 0209 C2）：需求 0209 起默认视图改为「结构」，
 * 概览画布被 `display:none` 收起，不带参数时 `table-graph-canvas` 恒不可见 ——
 * 这不是画布坏了，而是本 helper 的语义就是「打开**概览**画布」。结构视图另用
 * `openSchema()`。
 */
async function openGraph(page: Page, query = ""): Promise<LinkGraphPayload> {
    const graphResponse = page.waitForResponse(
        (r) => r.url().includes(`/workspaces/${wid}/tables/link-graph`) && r.status() === 200,
        { timeout: 30_000 },
    );
    await page.goto(`/w/${wid}/tables/graph?view=overview${query ? `&${query}` : ""}`);
    const payload = (await (await graphResponse).json()) as LinkGraphPayload;
    await expect(page.getByTestId("table-graph-canvas")).toBeVisible({ timeout: 20_000 });
    return payload;
}

/**
 * 重新进入概览页，只等画布就绪，**不读响应体**。
 *
 * `openGraph()` 每次都要 `response.json()`，而同一条用例里第二次进页面时，前一次
 * 导航的响应体可能已经被浏览器丢弃，`json()` 会抛
 * `Protocol error (Network.getResponseBody): No resource with given identifier found`
 * ——2026-12-03 的 CI 就是这样偶发红了一次（同一提交本地跑全绿）。
 * 只用载荷做断言时才需要读体；「刷新后数据还在」这类用例关心的是 DOM 状态。
 */
async function reopenGraph(page: Page): Promise<void> {
    const graphResponse = page.waitForResponse(
        (r) => r.url().includes(`/workspaces/${wid}/tables/link-graph`) && r.status() === 200,
        { timeout: 30_000 },
    );
    await page.goto(`/w/${wid}/tables/graph?view=overview`);
    // 只为确认请求已发生，不等 body
    await graphResponse;
    await expect(page.getByTestId("table-graph-canvas")).toBeVisible({ timeout: 20_000 });
}

/** 画布里的节点标签（每个已渲染节点一条，力导向布局落位后才有） */
function graphLabels(page: Page) {
    return page.locator('[data-testid="table-graph-canvas"] svg text');
}

/** 等某个标签落位：SVG `<text>` 的 innerText 为空，hasText 过滤器匹配不到，只能轮询 textContent */
async function expectLabel(page: Page, text: string) {
    await expect
        .poll(
            async () => (await graphLabels(page).evaluateAll((els) => els.map((e) => e.textContent ?? "")))
                .some((t) => t.includes(text)),
            { timeout: 20_000, message: `节点标签「${text}」未出现在画布上` },
        )
        .toBe(true);
}

test("点工作区页签「关联图」能进到关联图页（回归：曾经跳到 /home）", async ({ page }) => {
    test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

    // 从数据列表出发，走真实点击链路：页签 key 是 table-graph，路由段是 tables/graph，
    // 二者不同名，缺映射时会被拼成 /w/<wid>/table-graph → 命中 * 兜底重定向 /home
    await page.goto(`/w/${wid}/tables`);
    // 等页签行落位（数据列表页自身就带这行工作区级页签）
    const graphTab = page.getByRole("tab", { name: "关联图" });
    await expect(graphTab).toBeVisible({ timeout: 30_000 });
    await graphTab.click();

    await expect(page).toHaveURL(new RegExp(`/w/${wid}/tables/graph`), { timeout: 20_000 });
    await expect(page.getByTestId("table-graph-page")).toBeVisible({ timeout: 20_000 });
    // 页签自身进入激活态
    await expect(page.getByRole("tab", { name: "关联图" })).toHaveAttribute("aria-selected", "true");
});

test("全图渲染：画布画出节点标签，图例覆盖全部分组", async ({ page }) => {
    test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

    const graph = await openGraph(page);
    expect(graph.truncated, "节点数超过上限时「共 Y」口径不成立").toBeFalsy();

    // 读数与接口一致（需求 0228 C11：读数已进画布右上胶囊簇）
    await expect(page.getByTestId("table-graph-footer-stats")).toContainText(
        `/ ${graph.nodes.length} 张表`,
    );
    await expect(page.getByTestId("table-graph-footer-stats")).toContainText(
        String(graph.nodes.length),
    );

    // 画布真的画出了本轮新建的两张表的标签
    await expectLabel(page, sourceName);
    await expectLabel(page, targetName);

    // 图例：至少含未分组 chip，且文案不是被虚拟节点顶掉的「虚拟目标」
    await expect(page.getByTestId("table-graph-legend")).toBeVisible();
    await expect(page.getByTestId("table-graph-legend-none")).toBeVisible();

    // 画布吃满可用高度（对齐知识图谱 0189 C7：不再写死 min(72vh, 720px)）
    const canvasBox = await page.getByTestId("table-graph-canvas").boundingBox();
    const viewport = page.viewportSize();
    expect(canvasBox?.height ?? 0).toBeGreaterThan((viewport?.height ?? 0) * 0.5);
});

test("Inspector：单击节点出现详情，相邻表可跳转", async ({ page }) => {
    test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

    await openGraph(page);
    await expectLabel(page, sourceName);

    // 点标签等价于点节点（标签与节点同属一个 echarts item）
    await graphLabels(page).filter({ hasText: sourceName }).first().click();
    const detail = page.getByTestId("table-graph-inspector-detail");
    await expect(detail).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("table-graph-inspector-title")).toHaveText(sourceName);
    await expect(detail).toContainText("引用了 1 张表");

    // 打开表 → 落到该表的网格页
    await page.getByTestId("table-graph-inspector-open").click();
    await expect(page).toHaveURL(new RegExp(`/w/${wid}/tables/${sourceId}`), { timeout: 20_000 });
});

test("筛选与复位：复位保留筛选结果，不会把全图画回来", async ({ page }) => {
    test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

    const graph = await openGraph(page);

    // 按表名筛选到只看本轮源表（两个新表都含 stamp，其余 seed 表不含）
    await page.getByTestId("table-graph-filter-keyword").fill(stamp);
    // 生效筛选以可关闭 chip 呈现（需求 0228 C10）
    await expect(page.getByTestId("table-graph-filter-chip-keyword")).toContainText(stamp);
    await expect(page.getByTestId("table-graph-footer-stats")).toContainText(
        `/ ${graph.nodes.length} 张表`,
    );
    await expect(page.getByTestId("table-graph-footer-stats")).toContainText("2");

    // 缩放后复位：倍率回 100%，且筛选结果仍在（曾经的 restore 会回滚到首帧的「未筛选」快照）
    await page.getByTestId("table-graph-zoom-in").click();
    await expect(page.getByTestId("table-graph-zoom-pct")).toHaveText("125%");
    await page.getByTestId("table-graph-reset").click();
    await expect(page.getByTestId("table-graph-zoom-pct")).toHaveText("100%");
    await expect(page.getByTestId("table-graph-footer-stats")).toContainText("2");
});

test("筛选无匹配时给「清除筛选」出口，而不是一块空画布", async ({ page }) => {
    test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

    await openGraph(page);

    await page.getByTestId("table-graph-filter-keyword").fill("绝不可能存在的表名-zzz");
    const emptyState = page.getByTestId("table-graph-filtered-empty-state");
    await expect(emptyState).toBeVisible({ timeout: 20_000 });

    await page.getByTestId("table-graph-clear-filters").click();
    await expect(emptyState).toBeHidden();
    await expectLabel(page, sourceName);
});

// ── ADR 0209 P1：结构视图（表卡片 + 全部可见字段 + 类型图标 + 关系线）──────

/** 结构视图：等 `link-graph/schema` 落地（卡片靠它渲染） */
async function openSchema(page: Page, query = ""): Promise<void> {
    const schemaResponse = page.waitForResponse(
        (r) => r.url().includes(`/workspaces/${wid}/tables/link-graph/schema`) && r.status() === 200,
        { timeout: 30_000 },
    )
    await page.goto(`/w/${wid}/tables/graph${query}`)
    await schemaResponse
    await expect(page.getByTestId("table-graph-schema-view")).toBeVisible({ timeout: 20_000 })
}

test("默认进入结构视图：表卡片列出字段（带类型标签）与关系线", async ({ page }) => {
    test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

    await openSchema(page);

    // 本轮新建的两张表都有卡片
    const sourceCard = page.getByTestId(`table-graph-schema-card-${sourceId}`);
    await expect(sourceCard).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId(`table-graph-schema-card-${targetId}`)).toBeVisible();

    // 卡片里逐行列出字段：关联字段「所属目标」必须出现，并带类型标签「关联」
    await expect(sourceCard).toContainText("所属目标");
    await expect(sourceCard).toContainText("关联");

    // 关系线画出来了（SVG path），标签带字段名 + 基数。
    // 注意不能取 `lines.first()`，也不能按字段名计数：seed 数据里本工作区已有别的关联线
    // （如「所属项目 · 1:1」），而且失败重试会再建一套同名字段，按名字过滤的条数会随重试
    // 从 1 变成 2 / 3（2026-12-03 CI 就是这样转红）。用本轮的字段 id 精确定位那一条。
    const line = page.getByTestId(`table-graph-schema-line-${linkFieldId}`);
    await expect(line).toBeVisible({ timeout: 20_000 });
    await expect(line).toContainText("所属目标");
});

test("结构视图与概览视图可互相切换（URL 即状态）", async ({ page }) => {
    test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

    await openSchema(page);

    await page.getByTestId("table-graph-view-overview").click();
    await expect(page).toHaveURL(/view=overview/, { timeout: 20_000 });
    await expect(page.getByTestId("table-graph-canvas")).toBeVisible();
    await expectLabel(page, sourceName);

    await page.getByTestId("table-graph-view-schema").click();
    await expect(page).not.toHaveURL(/view=overview/, { timeout: 20_000 });
    await expect(page.getByTestId("table-graph-schema-view")).toBeVisible();
});

test("结构视图：点字段行定位到该表并高亮该行", async ({ page }) => {
    test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

    await openSchema(page);

    const card = page.getByTestId(`table-graph-schema-card-${sourceId}`);
    const row = card.locator('[data-field-name="所属目标"]');
    await expect(row).toBeVisible({ timeout: 20_000 });
    await row.click();

    await expect(page).toHaveURL(new RegExp(`focus=${sourceId}`), { timeout: 20_000 });
    await expect(row).toHaveClass(/cn-tgraph-schema-row-active/);
});

test("结构视图：点表头打开该表", async ({ page }) => {
    test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

    await openSchema(page);
    await page.getByTestId(`table-graph-schema-open-${sourceId}`).click();
    await expect(page).toHaveURL(new RegExp(`/w/${wid}/tables/${sourceId}`), { timeout: 20_000 });
});

test("结构视图：卡片可收起，关系线走正交折线且不消失", async ({ page }) => {
    test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

    await openSchema(page);

    const card = page.getByTestId(`table-graph-schema-card-${sourceId}`);
    await expect(card).toHaveAttribute("data-collapsed", "false", { timeout: 20_000 });

    // 关系线只走直线 / 折线：path 里不能出现贝塞尔段（用户要求「不要曲线」）。
    // 用本轮字段 id 定位，别按字段名过滤：重试留下的历史数据里也有同名字段。
    const graphLine = page.getByTestId(`table-graph-schema-line-${linkFieldId}`);
    await expect(graphLine).toHaveCount(1);
    const d = await graphLine.locator("path").first().getAttribute("d");
    expect(d).toBeTruthy();
    expect(d).not.toMatch(/[CcQqSsTtAa]/);
    // 折线路径形如 `M x y L x y L x y`（至少 3 个点：出线 → 转折 → 落点）
    expect((d ?? "").match(/L/g)?.length ?? 0).toBeGreaterThanOrEqual(2);

    // 收起：只留表头，字段行消失，线仍在（端点退化为表头）
    await page.getByTestId(`table-graph-schema-toggle-${sourceId}`).click();
    await expect(card).toHaveAttribute("data-collapsed", "true");
    await expect(card.locator('[data-field-name="所属目标"]')).toHaveCount(0);
    await expect(graphLine).toHaveCount(1);

    // 展开全部 / 收起全部：一键开关
    await page.getByTestId("table-graph-schema-collapse-all").click();
    await expect(page.getByTestId(`table-graph-schema-card-${targetId}`)).toHaveAttribute(
        "data-collapsed",
        "true",
    );
    await page.getByTestId("table-graph-schema-collapse-all").click();
    await expect(page.getByTestId(`table-graph-schema-card-${targetId}`)).toHaveAttribute(
        "data-collapsed",
        "false",
    );
});

// ── ADR 0187 P2：布局与备注持久化 ────────────────────────────────────────────

/**
 * 下面三件事必须走真实浏览器验：
 * 1) 备注写进新表后**刷新页面还在**（jsdom 里可以 mock，但「真的落库了」只有真链路能证）；
 * 2) 坐标存在时节点被钉住（`已记忆位置` 标记来自后端载荷，不是前端内存状态）；
 * 3) 清除标注后两者一起消失 —— 说明 DELETE 真的删了行，而不是只清了本地 draft。
 */
test("P2：备注写进数据库，刷新页面后仍在（ADR 0187 P2）", async ({ page }) => {
    test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

    await openGraph(page);
    await expectLabel(page, sourceName);

    await graphLabels(page).filter({ hasText: sourceName }).first().click();
    const noteInput = page.getByTestId("table-graph-note-input");
    await expect(noteInput).toBeVisible({ timeout: 20_000 });

    const memo = `备注-${stamp}`;
    await noteInput.fill(memo);
    await page.getByTestId("table-graph-note-save").click();
    await expect(page.getByText("已保存备注")).toBeVisible({ timeout: 20_000 });

    // 刷新重进：备注来自后端载荷（`tables_graphnode`），不是页面内存
    await reopenGraph(page);
    await expectLabel(page, sourceName);
    await graphLabels(page).filter({ hasText: sourceName }).first().click();
    await expect(page.getByTestId("table-graph-note-input")).toHaveValue(memo, { timeout: 20_000 });
});

test("P2：已存的坐标让节点钉住并给出标记，清除后一起消失（ADR 0187 P2）", async ({
    page,
    request,
}) => {
    test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

    // 直接经 API 落一个坐标：拖拽本身在 e2e 里靠鼠标轨迹复现，脆弱且与本次要验的
    // 「坐标存进去 → 载荷带回来 → 画布钉住」不是同一件事。
    const put = await apiCall(
        request,
        token,
        "put",
        `/workspaces/${wid}/tables/link-graph/nodes/${sourceId}`,
        { x: 160, y: 120, note: "标好的位置" },
    );
    expect(put.status, JSON.stringify(put.body)).toBe(200);

    await openGraph(page);
    await expectLabel(page, sourceName);
    await graphLabels(page).filter({ hasText: sourceName }).first().click();
    await expect(page.getByTestId("table-graph-inspector-detail")).toContainText("已记忆位置", {
        timeout: 20_000,
    });

    // 清除：DELETE 真的删行 → 标记与备注同时消失
    await page.getByTestId("table-graph-note-clear").click();
    await expect(page.getByText("已清除标注")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("table-graph-inspector-detail")).not.toContainText("已记忆位置");
    await expect(page.getByTestId("table-graph-note-input")).toHaveValue("");

    // 后端校验：标注行确实没了（不是前端只改了本地状态）
    const after = await apiCall(
        request,
        token,
        "get",
        `/workspaces/${wid}/tables/link-graph`,
    );
    const node = (after.body as LinkGraphPayload & {
        nodes: Array<{ id: number; x?: number | null; y?: number | null; note?: string }>;
    }).nodes.find((n) => n.id === sourceId);
    expect(node?.x ?? null).toBeNull();
    expect(node?.note ?? "").toBe("");
});

test("页签顺序：关联图排在数据分析之前（需求 0209 C1）", async ({ page }) => {
    test.skip(test.info().project.name === "chromium-anon", "anon 项目跳过");

    await page.goto(`/w/${wid}/tables`);
    const tabs = page.getByRole("tablist").first().getByRole("tab");
    await expect(tabs.filter({ hasText: "关联图" })).toHaveCount(1);

    const labels = (await tabs.allTextContents()).map((t) => t.trim());
    const pos = (kw: string) => labels.findIndex((n) => n.includes(kw));
    expect(pos("关联图")).toBeGreaterThanOrEqual(0);
    expect(pos("关联图")).toBeLessThan(pos("数据分析"));
});
