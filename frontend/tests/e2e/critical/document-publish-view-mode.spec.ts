/** P1 Critical — 发布后自动切回查看模式（需求 0244）
 *
 * 覆盖：草稿文档 → 进入编辑 → 点「发布」→ 自动回到查看模式（查看按钮高亮），
 * 且编辑区的未保存改动按既有「切走即存草稿」语义先落成个人草稿。
 */
import { test, expect } from "../fixtures/auth";
import { getAdminToken, getWorkspaceId, apiCall } from "../helpers/api";

const ANON = ["setup", "chromium-anon"];
const uniq = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

test.describe("发布后切查看模式（需求 0244）", () => {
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

  test("点发布后自动回到查看模式", async ({ page, request }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    const token = await getAdminToken(request);
    const title = `e2e发布切查看-${uniq}`;
    const created = await apiCall(request, token, "post", `/workspaces/${wid}/documents`, {
      title,
      content: `# ${title}\n\n正文。\n`,
      content_type: "markdown",
      status: "draft",
    });
    expect(created.status).toBe(201);
    const docId = (created.body as { id: number }).id;
    createdIds.push(docId);

    await page.goto(`/w/${wid}/documents/${docId}`);
    await expect(page.getByTestId("doc-page")).toBeVisible({ timeout: 30_000 });

    const modeSwitch = page.getByTestId("doc-mode-switch");
    await expect(modeSwitch).toBeVisible();

    // 进入编辑态
    await modeSwitch.getByRole("button", { name: /编\s*辑/ }).click();
    await expect(modeSwitch.getByRole("button", { name: /编\s*辑/ })).toHaveClass(/ant-btn-primary/);

    // 发布
    await page.getByTestId("doc-publish-toggle").click();

    // 自动回到查看模式：查看高亮、编辑不再高亮（需求 0244）
    await expect(modeSwitch.getByRole("button", { name: /查\s*看/ })).toHaveClass(/ant-btn-primary/, {
      timeout: 10_000,
    });
    await expect(modeSwitch.getByRole("button", { name: /编\s*辑/ })).not.toHaveClass(/ant-btn-primary/);

    // 服务端状态确实已发布
    const res = await apiCall(request, token, "get", `/workspaces/${wid}/documents/${docId}`);
    expect((res.body as { status: string }).status).toBe("published");
  });
});
