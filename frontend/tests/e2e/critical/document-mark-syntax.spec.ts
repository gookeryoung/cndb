/** P1 Critical — Markdown 高亮标记 `==高亮==`（需求 0247）
 *
 * 覆盖：查看态把 `==文本==` 渲染为 `mark.cn-md-mark`、代码内视为字面量、
 * 与查找命中同时存在时两层结构成立。
 */
import { test, expect } from "../fixtures/auth";
import { getAdminToken, getWorkspaceId, apiCall } from "../helpers/api";

const ANON = ["setup", "chromium-anon"];
const uniq = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

test.describe("Markdown 高亮标记（需求 0247）", () => {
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

  test("查看态渲染高亮，代码内为字面量", async ({ page, request }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    const token = await getAdminToken(request);
    const title = `e2e高亮标记-${uniq}`;
    const content = [
      `# ${title}`,
      "",
      "前 ==重点内容== 后",
      "",
      "行内代码 `==码==` 保持字面量",
      "",
      "```ts",
      'const x = "==内=="',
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

    // 草稿默认进入编辑态：切到查看
    await page.getByTestId("doc-mode-switch").getByRole("button", { name: /查\s*看/ }).click();
    await expect(page.getByTestId("doc-view-mode")).toBeVisible({ timeout: 10_000 });

    // 只有正文那处是高亮；行内代码与围栏代码块里的是字面量
    const marks = page.locator(".doc-md-preview mark.cn-md-mark");
    await expect(marks).toHaveCount(1);
    await expect(marks.first()).toHaveText("重点内容");
    await expect(page.locator(".doc-md-preview")).toContainText("前 重点内容 后");
    await expect(page.locator(".doc-md-preview")).toContainText("==码==");
    await expect(page.locator(".cn-codeblock")).toContainText("==内==");

    // 与查找高亮共存：查找 mark 嵌在标记 mark 之内（ADR 0247 D6）
    await page.keyboard.press("ControlOrMeta+f");
    await page.getByTestId("doc-find-input").fill("重点");
    await expect(page.getByTestId("doc-find-count")).toHaveText("1/1");
    await expect(page.locator(".doc-md-preview mark.cn-md-mark mark.cn-md-hit")).toHaveCount(1);
  });
});
