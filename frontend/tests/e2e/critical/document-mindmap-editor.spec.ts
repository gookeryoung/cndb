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

    // 预览区已有 Mermaid 渲染
    const block = page.getByTestId("cn-mermaid-block");
    await expect(block.locator("svg").first()).toBeVisible({ timeout: 30_000 });

    // 进入编辑模式，用面板给「分支一」加一个子节点
    await page.getByRole("button", { name: /编辑/ }).first().click();
    await page.getByTestId("mindmap-add-child-0.0").click();
    await expect(page.getByTestId("mindmap-text-0.0.0")).toContainText("新节点", { timeout: 10_000 });

    // 保存并校验服务端正文已含新节点（面板改的是正文）
    await page.getByTestId("doc-submit-btn").click();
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
});
