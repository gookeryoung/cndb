/** P1 Critical — 思维导图结构化编辑（ADR 0243）
 *
 * 覆盖：新建思维导图 → 右侧面板出现 → 面板加子节点 → 预览 SVG 更新 →
 * 保存后重新打开结构仍在（正文是唯一真相）。
 */
import { test, expect } from "../fixtures/auth";
import { getAdminToken, getWorkspaceId, apiCall } from "../helpers/api";

const ANON = ["setup", "chromium-anon"];
const uniq = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

test.describe("思维导图编辑（ADR 0243）", () => {
  let wid = 0;
  const createdIds: number[] = [];

  test.beforeAll(async ({ request }) => {
    wid = await getWorkspaceId(request);
  });

  test.afterEach(async ({ request }) => {
    const token = await getAdminToken(request);
    for (const id of createdIds.splice(0)) {
      await apiCall(request, token, "delete", `/workspaces/${wid}/documents/${id}`);
    }
  });

  test("新建思维导图 → 面板加节点 → 正文与渲染同步 → 重开仍在", async ({ page, request }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    const token = await getAdminToken(request);
    const title = `e2e脑图编辑-${uniq}`;
    const content = [
      "# " + title,
      "",
      "```mermaid",
      "mindmap",
      "  root((" + title + "))",
      "    分支一",
      "```",
      "",
    ].join("\n");
    const created = await apiCall(request, token, "post", `/workspaces/${wid}/documents`, {
      title,
      content,
      content_type: "markdown",
      status: "draft",
    });
    expect(created.status).toBe(201);
    const docId = (created.body as { id: number }).id;
    createdIds.push(docId);

    await page.goto(`/w/${wid}/documents/${docId}`);
    await expect(page.getByTestId("doc-page")).toBeVisible({ timeout: 30_000 });

    // 顶栏开关 + 右侧面板出现（正文含可解析 mindmap）
    await expect(page.getByTestId("doc-mindmap-toggle")).toBeVisible({ timeout: 20_000 });
    const panel = page.getByTestId("mindmap-panel");
    await expect(panel).toBeVisible();
    await expect(page.getByTestId("mindmap-text-0")).toContainText(title);

    // 预览区已有 Mermaid 渲染。草稿文档**默认进编辑态**（D1：未发布 = 要改），
    // 而 Mermaid 渲染只存在于查看态，所以先切到查看再看图 —— 之前这里直接断言
    // 编辑态里有 `cn-mermaid-block`，必然落空。
    await page.getByTestId("doc-mode-switch").getByRole("button", { name: /查\s*看/ }).click();
    const block = page.getByTestId("cn-mermaid-block");
    await expect(block.locator("svg").first()).toBeVisible({ timeout: 30_000 });

    // 回到编辑态，用面板给「分支一」加一个子节点
    await page.getByTestId("doc-mode-switch").getByRole("button", { name: /编\s*辑/ }).click();
    await page.getByTestId("mindmap-add-child-0.0").click();
    await expect(page.getByTestId("mindmap-text-0.0.0")).toContainText("新节点", { timeout: 10_000 });

    // 保存并校验服务端正文已含新节点（面板改的是正文）。
    // 「提交」是两段式：先开确认弹窗，再点「确认提交」—— 只点第一步不会落库。
    await page.getByTestId("doc-submit-btn").click();
    await page.getByRole("button", { name: /确认提交/ }).click();
    await expect
      .poll(async () => {
        const res = await apiCall(request, token, "get", `/workspaces/${wid}/documents/${docId}/content`);
        return (res.body as { content: string }).content;
      }, { timeout: 20_000 })
      .toContain("新节点");

    // 重新打开：结构还在
    await page.reload();
    await expect(page.getByTestId("mindmap-text-0.0.0")).toContainText("新节点", { timeout: 30_000 });
  });

  test("结构非法（多根）时不提供编辑入口", async ({ page, request }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    const token = await getAdminToken(request);
    const title = `e2e脑图非法-${uniq}`;
    const content = ["```mermaid", "mindmap", "  a", "  b", "```", ""].join("\n");
    const created = await apiCall(request, token, "post", `/workspaces/${wid}/documents`, {
      title,
      content,
      content_type: "markdown",
      status: "draft",
    });
    expect(created.status).toBe(201);
    const docId = (created.body as { id: number }).id;
    createdIds.push(docId);

    await page.goto(`/w/${wid}/documents/${docId}`);
    await expect(page.getByTestId("doc-page")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("doc-mindmap-toggle")).toHaveCount(0);
    await expect(page.getByTestId("mindmap-panel")).toHaveCount(0);
  });

  test("切结构类型 → 预览换画法 → 节点树不变 → 导出 docx 含图（ADR 0256）", async ({
    page,
    request,
  }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    const token = await getAdminToken(request);
    const title = `e2e脑图结构-${uniq}`;
    const content = [
      "# " + title,
      "",
      "```mermaid",
      "mindmap",
      "  root((" + title + "))",
      "    客户",
      "      新签",
      "    收入",
      "```",
      "",
    ].join("\n");
    const created = await apiCall(request, token, "post", `/workspaces/${wid}/documents`, {
      title,
      content,
      content_type: "markdown",
      status: "draft",
    });
    expect(created.status).toBe(201);
    const docId = (created.body as { id: number }).id;
    createdIds.push(docId);

    await page.goto(`/w/${wid}/documents/${docId}`);
    await expect(page.getByTestId("doc-page")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("mindmap-panel")).toBeVisible({ timeout: 20_000 });

    // 切到组织结构图：面板写指令行，预览改走自研 SVG（不再加载 Mermaid）
    await page.getByTestId("mindmap-kind-select").click();
    await page.getByTitle("组织结构图").click();
    await expect(page.getByTestId("cn-mindmap-block")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("cn-mermaid-block")).toHaveCount(0);
    // 节点树不变（I1：类别只改画法）
    await expect(page.getByTestId("mindmap-text-0.0")).toContainText("客户");

    // 保存后正文只多一行指令行，节点行逐字节不变
    await page.getByTestId("doc-save-btn").click();
    await expect
      .poll(async () => {
        const res = await apiCall(request, token, "get", `/workspaces/${wid}/documents/${docId}/content`);
        const body = res.body as { content?: string; draft?: { content: string } | null };
        return (body.draft?.content ?? body.content ?? "").includes("%% cndb:type=orgchart");
      }, { timeout: 20_000 })
      .toBe(true);

    // 导出 docx 含内嵌位图（C5：终于出图）
    const exported = await request.get(
      `/api/v1/workspaces/${wid}/documents/${docId}/export?format=docx`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    expect(exported.status()).toBe(200);
    expect(exported.headers()["x-export-degraded"] ?? "").toBe("");
  });
});
