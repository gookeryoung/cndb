/** P1 Critical — 查看模式的查找与命中高亮（需求 0245）
 *
 * 覆盖：查看态 Ctrl+F 打开查找条（无替换区）→ 输入查询串 → 预览区出现 mark 命中，
 * 计数与命中数一致；代码块内的同形文本不被包裹；「下一个」标出当前命中项。
 */
import { test, expect } from "../fixtures/auth";
import { getAdminToken, getWorkspaceId, apiCall } from "../helpers/api";

const ANON = ["setup", "chromium-anon"];
const uniq = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

test.describe("查看态查找与命中高亮（需求 0245）", () => {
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

  test("查看态查找：命中高亮 + 计数 + 无替换区", async ({ page, request }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    const token = await getAdminToken(request);
    const title = `e2e查看态查找-${uniq}`;
    // 代码块里同样含「正文」，用来验证插件跳过 pre / code 子树
    const content = `# ${title}\n\n正文段落，正文再出现一次。\n\n\`\`\`ts\nconst 正文 = 1\n\`\`\`\n`;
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

    // 切到查看态（草稿文档默认进入编辑态）
    await page.getByTestId("doc-mode-switch").getByRole("button", { name: /查\s*看/ }).click();
    await expect(page.getByTestId("doc-view-mode")).toBeVisible({ timeout: 10_000 });

    // 查看态 Ctrl+F 打开查找条（此前会落到浏览器原生查找条）
    await page.keyboard.press("ControlOrMeta+f");
    const bar = page.getByTestId("doc-find-bar");
    await expect(bar).toBeVisible();
    // 只查不替换：替换输入框与两个按钮整体不渲染
    await expect(page.getByTestId("doc-find-replacement")).toHaveCount(0);
    await expect(page.getByTestId("doc-find-replace")).toHaveCount(0);
    await expect(page.getByTestId("doc-find-replace-all")).toHaveCount(0);

    await page.getByTestId("doc-find-input").fill("正文");
    await expect(page.getByTestId("doc-find-count")).toHaveText("1/2");

    // 命中处包 mark；代码块里的「正文」不参与
    const hits = page.locator('.doc-md-preview mark.cn-md-hit');
    await expect(hits).toHaveCount(2);
    await expect(page.locator(".cn-codeblock")).toContainText("const 正文 = 1");

    // 「下一个」标出当前命中项（DOM 顺序第 1 处）
    await page.getByTestId("doc-find-next").click();
    await expect(page.locator('.doc-md-preview mark[data-current="true"]')).toHaveCount(1);
    await expect(page.getByTestId("doc-find-count")).toHaveText("1/2");
    await page.getByTestId("doc-find-next").click();
    await expect(page.getByTestId("doc-find-count")).toHaveText("2/2");

    // 无结果时命中归零
    await page.getByTestId("doc-find-input").fill("不存在的词");
    await expect(page.getByTestId("doc-find-count")).toHaveText("无结果");
    await expect(hits).toHaveCount(0);
  });
});
