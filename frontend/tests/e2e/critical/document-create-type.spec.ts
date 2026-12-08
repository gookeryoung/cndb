/** P1 Critical — 新建文档在弹窗内选体裁（需求 0241）.
 *
 * 覆盖 C1–C5 的用户可见面：
 * 1) 「新建」下拉顶层不再并列「新建白板 / 新建流程图」（C3）；
 * 2) 弹窗默认选中 Markdown（C2），有「初始 Markdown 内容」框；
 * 3) 切到白板：正文框消失、体裁说明出现（C5），创建后进入白板页；
 * 4) 取消后再开，体裁复位为 Markdown（C2）。
 *
 * 文档建完由 afterEach 通过 API 清理，避免污染并行用例。
 */
import { test, expect } from "../fixtures/auth";
import { getAdminToken, getWorkspaceId, apiCall } from "../helpers/api";

const ANON = ["setup", "chromium-anon"];
const uniq = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

test.describe("新建文档体裁选择（需求 0241）", () => {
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

  test("新建菜单收敛 + 弹窗默认 Markdown + 切白板隐藏正文框", async ({ page }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    await page.goto(`/w/${wid}/documents`);
    const menuBtn = page.getByTestId("doc-create-menu");
    await expect(menuBtn).toBeVisible({ timeout: 30_000 });
    await menuBtn.click();

    // C3：顶层只留一个建文档动作，白板 / 流程图不再是顶层菜单项
    await expect(page.getByTestId("doc-create-menu-doc")).toBeVisible();
    await expect(page.getByText("新建白板", { exact: true })).toHaveCount(0);
    await expect(page.getByText("新建流程图（BPMN）", { exact: true })).toHaveCount(0);

    // C2：开弹窗即默认 Markdown，正文框在
    await page.getByTestId("doc-create-menu-doc").click();
    const modal = page.getByTestId("doc-create-modal");
    await expect(modal).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("doc-create-type-markdown")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByPlaceholder("初始 Markdown 内容（可选）")).toBeVisible();

    // C5：切到白板 → 正文框消失、说明出现
    await page.getByTestId("doc-create-type-scene").click();
    await expect(page.getByPlaceholder("初始 Markdown 内容（可选）")).toHaveCount(0);
    await expect(page.getByText("白板是独立体裁")).toBeVisible();

    // 真正建一块白板并落库为 scene 体裁
    const title = `e2e白板-${uniq}`;
    await page.getByTestId("doc-create-title").fill(title);
    await page.getByRole("button", { name: /确\s*定|OK/ }).click();

    // 创建后直接进编辑器（白板页）
    await expect(page).toHaveURL(/\/documents\/\d+/, { timeout: 20_000 });
    const docId = Number(/\/documents\/(\d+)/.exec(page.url())?.[1]);
    expect(docId).toBeGreaterThan(0);
    createdIds.push(docId);

    const token = await getAdminToken(page.request);
    const res = await apiCall(page.request, token, "get", `/workspaces/${wid}/documents/${docId}/content`);
    expect(res.status).toBe(200);
    expect((res.body as { content_type: string }).content_type).toBe("scene");
  });

  test("思维导图：预填 mindmap 骨架、落库 markdown、渲染出图（需求 0241 延伸）", async ({ page }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    await page.goto(`/w/${wid}/documents`);
    await page.getByTestId("doc-create-menu").click();
    await page.getByTestId("doc-create-menu-doc").click();
    await expect(page.getByTestId("doc-create-modal")).toBeVisible({ timeout: 10_000 });

    const title = `e2e脑图-${uniq}`;
    await page.getByTestId("doc-create-title").fill(title);
    await page.getByTestId("doc-create-type-mindmap").click();

    // 正文框仍在（思维导图就是 Markdown），且已预填 mindmap 骨架
    const body = page.getByPlaceholder(/思维导图骨架/);
    await expect(body).toBeVisible();
    await expect(body).toHaveValue(/mindmap/);

    await page.getByRole("button", { name: /确\s*定|OK/ }).click();
    await expect(page).toHaveURL(/\/documents\/\d+/, { timeout: 20_000 });
    const docId = Number(/\/documents\/(\d+)/.exec(page.url())?.[1]);
    createdIds.push(docId);

    // 不是独立体裁：落库 content_type 是 markdown，正文含 mindmap 围栏
    const token = await getAdminToken(page.request);
    const res = await apiCall(page.request, token, "get", `/workspaces/${wid}/documents/${docId}/content`);
    expect(res.status).toBe(200);
    const payload = res.body as { content_type: string; content: string };
    expect(payload.content_type).toBe("markdown");
    expect(payload.content).toContain("mindmap");

    // 只读预览里 Mermaid 应把 mindmap 渲染成 SVG，并标出「思维导图」（不是显示源码块）。
    // 草稿新建后默认进编辑态，Mermaid 只在查看态渲染，先切过去。
    await page.getByTestId("doc-mode-switch").getByRole("button", { name: /查\s*看/ }).click();
    const block = page.getByTestId("cn-mermaid-block");
    await expect(block).toBeVisible({ timeout: 30_000 });
    await expect(block.getByTestId("cn-mermaid-badge")).toContainText("思维导图");
    await expect(block.locator("svg").first()).toBeVisible({ timeout: 30_000 });
  });

  test("取消后再打开，体裁复位为 Markdown（C2）", async ({ page }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    await page.goto(`/w/${wid}/documents`);
    await page.getByTestId("doc-create-menu").click();
    await page.getByTestId("doc-create-menu-doc").click();
    await expect(page.getByTestId("doc-create-modal")).toBeVisible({ timeout: 10_000 });

    await page.getByTestId("doc-create-type-bpmn").click();
    await expect(page.getByTestId("doc-create-type-bpmn")).toHaveAttribute("aria-checked", "true");

    await page.getByRole("button", { name: /取\s*消|Cancel/ }).click();
    await expect(page.getByTestId("doc-create-modal")).toHaveCount(0);

    await page.getByTestId("doc-create-menu").click();
    await page.getByTestId("doc-create-menu-doc").click();
    // 复位：不复用上一次选的白板 / 流程图
    await expect(page.getByTestId("doc-create-type-markdown")).toHaveAttribute("aria-checked", "true", {
      timeout: 10_000,
    });
  });
});
