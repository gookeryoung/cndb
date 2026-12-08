/** P1 Critical — 新建文档统一弹窗：类别 + 模板同屏（需求 0250，承接 0241）.
 *
 * 覆盖 C1–C6 的用户可见面：
 * 1) 单击「新建」直接开弹窗，不再有下拉 / 「从模板新建」子菜单（0250 C1 / C2）；
 * 2) 默认类别是白板（0250），面板首格是「空白白板」；
 * 3) 0252 起弹窗不收正文（「初始 Markdown 内容」框与「X 是独立体裁」说明都已移除）；
 * 4) 思维导图：提交时生成 mindmap 骨架、落库 markdown；
 * 5) 选中模板就地预览（0252 C4）；
 * 6) 取消后再开，类别复位为白板。
 *
 * 文档建完由 afterEach 通过 API 清理，避免污染并行用例。
 */
import { test, expect } from "../fixtures/auth";
import { getAdminToken, getWorkspaceId, apiCall } from "../helpers/api";

const ANON = ["setup", "chromium-anon"];
const uniq = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

test.describe("新建文档统一弹窗（需求 0250）", () => {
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

  test("新建一次点击开弹窗 + 默认白板 + 弹窗不再收正文（0252）", async ({ page }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    await page.goto(`/w/${wid}/documents`);
    const createBtn = page.getByTestId("doc-create-menu");
    await expect(createBtn).toBeVisible({ timeout: 30_000 });
    // C1：一次点击即开弹窗（0250 之前是先开下拉、再点「新建」）
    await createBtn.click();

    const modal = page.getByTestId("doc-create-modal");
    await expect(modal).toBeVisible({ timeout: 10_000 });
    // C2：模板不再有独立入口
    await expect(page.getByText("从模板新建", { exact: true })).toHaveCount(0);
    await expect(page.getByTestId("from-template-doc")).toHaveCount(0);

    // 默认类别是白板：白板卡片选中、首格是空白白板
    await expect(page.getByTestId("doc-create-type-scene")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("doc-create-blank")).toContainText("空白白板");

    // 0252：弹窗不再收正文，也不再显示体裁长说明
    await expect(page.getByTestId("doc-create-body")).toHaveCount(0);
    await expect(page.getByPlaceholder("初始 Markdown 内容（可选）")).toHaveCount(0);
    await expect(page.getByText(/是独立体裁/)).toHaveCount(0);

    // 切到 Markdown：同样没有正文框（正文由编辑器里写）
    await page.getByTestId("doc-create-type-markdown").click();
    await expect(page.getByTestId("doc-create-body")).toHaveCount(0);
    await expect(page.getByText("可双链 · 可导出")).toBeVisible();
    await page.getByTestId("doc-create-type-scene").click();

    // 真正建一块白板并落库为 scene 体裁
    const title = `e2e白板-${uniq}`;
    await page.getByTestId("doc-create-title").fill(title);
    await page.getByTestId("doc-create-submit").click();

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

  test("白板类别可从内置模板卡片新建（0250 C2 / C5）", async ({ page }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    await page.goto(`/w/${wid}/documents`);
    await page.getByTestId("doc-create-menu").click();
    await expect(page.getByTestId("doc-create-modal")).toBeVisible({ timeout: 10_000 });

    // 白板类别下：搜索框可定位模板，首格仍是空白
    const search = page.getByTestId("doc-create-template-search");
    await expect(search).toBeVisible({ timeout: 10_000 });
    await search.fill("脑暴");
    const firstTemplate = page.locator('[data-testid^="doc-create-template-scene-"]').first();
    if (await firstTemplate.count()) {
      await firstTemplate.click();
      await expect(page.getByTestId("doc-create-selected-template")).toBeVisible();
      // 0252 C4：选中模板就地预览（白板用只读 SVG）
      await expect(page.getByTestId("doc-create-template-preview").locator("img")).toBeVisible();
      await page.getByTestId("doc-create-submit").click();
      await expect(page).toHaveURL(/\/documents\/\d+/, { timeout: 20_000 });
      createdIds.push(Number(/\/documents\/(\d+)/.exec(page.url())?.[1]));

      const token = await getAdminToken(page.request);
      const res = await apiCall(page.request, token, "get", `/workspaces/${wid}/documents/${createdIds[0]}/content`);
      expect((res.body as { content_type: string }).content_type).toBe("scene");
    }
  });

  test("思维导图：提交时生成 mindmap 骨架、落库 markdown、渲染出图（0241 延伸 / 0252）", async ({ page }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    await page.goto(`/w/${wid}/documents`);
    await page.getByTestId("doc-create-menu").click();
    await expect(page.getByTestId("doc-create-modal")).toBeVisible({ timeout: 10_000 });

    const title = `e2e脑图-${uniq}`;
    await page.getByTestId("doc-create-title").fill(title);
    await page.getByTestId("doc-create-type-mindmap").click();

    // 0252：没有正文框，也没有模板库（骨架在提交时生成）
    await expect(page.getByTestId("doc-create-body")).toHaveCount(0);
    await expect(page.getByTestId("doc-create-blank")).toContainText("空白思维导图");
    await expect(page.getByTestId("doc-create-template-search")).toHaveCount(0);

    await page.getByTestId("doc-create-submit").click();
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

  test("取消后再打开，类别复位为白板（C2）", async ({ page }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    await page.goto(`/w/${wid}/documents`);
    await page.getByTestId("doc-create-menu").click();
    await expect(page.getByTestId("doc-create-modal")).toBeVisible({ timeout: 10_000 });

    await page.getByTestId("doc-create-type-bpmn").click();
    await expect(page.getByTestId("doc-create-type-bpmn")).toHaveAttribute("aria-selected", "true");

    await page.getByRole("button", { name: /取\s*消|Cancel/ }).click();

    await page.getByTestId("doc-create-menu").click();
    // 复位：不复用上一次选的流程图
    await expect(page.getByTestId("doc-create-type-scene")).toHaveAttribute("aria-selected", "true", {
      timeout: 10_000,
    });
  });
});
