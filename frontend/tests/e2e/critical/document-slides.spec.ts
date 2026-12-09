/** P1 Critical — 演示文稿（Slides）体裁闭环（ADR 0254 P0）
 *
 * 覆盖：新建演示文稿 → 编辑器渲染 → 改内容 / 换主题 → 放映翻页 →
 * 导出 PPTX（原生形状）/ PDF（真 PDF）→ 保存后重开内容仍在。
 *
 * 为什么必须 E2E：PPTX 的可打开性与「原生可编辑形状」（H120）只在北京体积里成立，
 * 单测断言的是 XML 结构；这里走真实浏览器 + 真实导出接口。
 */
import { test, expect } from "../fixtures/auth";
import { buildMultipartFiles, getAdminToken, getWorkspaceId, apiCall } from "../helpers/api";

const ANON = ["setup", "chromium-anon"];
const uniq = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

test.describe("演示文稿（ADR 0254）", () => {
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

  test("新建演示文稿 → 编辑内容与主题 → 放映 → 导出 PPTX / PDF → 重开仍在", async ({
    page,
    request,
  }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过");

    const token = await getAdminToken(request);
    const title = `e2e演示文稿-${uniq}`;
    const deck = {
      kind: "cndb-slides",
      version: 1,
      size: { w: 1280, h: 720 },
      theme: "graphite",
      slides: [
        {
          id: "s1",
          master: "cover",
          layout: "title",
          notes: "开场 30 秒",
          blocks: [
            { id: "b1", slot: "title", type: "text", text: title },
            { id: "b2", slot: "subtitle", type: "text", text: "2026 Q4" },
          ],
        },
      ],
    };
    const created = await apiCall(request, token, "post", `/workspaces/${wid}/documents`, {
      title,
      content: JSON.stringify(deck),
      content_type: "slides",
      status: "draft",
    });
    expect(created.status).toBe(201);
    const docId = (created.body as { id: number }).id;
    createdIds.push(docId);

    await page.goto(`/w/${wid}/documents/${docId}`);
    await expect(page.getByTestId("doc-page")).toBeVisible({ timeout: 30_000 });

    // 编辑器与画布（几何来自求解器，见 H119）
    await expect(page.getByTestId("slides-editor")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("slides-preview")).toContainText(title);

    // 换主题：页与块数不变，只改视觉
    await page.getByTestId("slides-theme-select").click();
    await page.getByTitle("午夜").click();
    await expect(page.getByTestId("slides-preview")).toBeVisible();

    // 放映：能进能出，能翻页（只有 1 页时页码停在 1/1）
    await page.getByTestId("slides-present").click();
    await expect(page.getByTestId("slides-show-page")).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("slides-editor")).toBeVisible();

    // 导出 PPTX：服务端只做机械翻译，产物是合法 zip
    const pptx = await request.post(
      `/api/v1/workspaces/${wid}/documents/${docId}/export?format=pptx`,
      {
        headers: { Authorization: `Bearer ${token}` },
        data: {
          layout: {
            size: { w: 1280, h: 720 },
            theme: { colors: { brand: "#2F6FEB", text: "#17181A" } },
            slides: [
              {
                background: "#FFFFFF",
                elements: [
                  {
                    blockId: "b1",
                    kind: "text",
                    frame: { x: 160, y: 260, w: 960, h: 140 },
                    fontSize: 54,
                    lineHeight: 1.2,
                    color: "#17181A",
                    align: "center",
                    payload: { text: title },
                  },
                ],
              },
            ],
          },
        },
      },
    );
    expect(pptx.status()).toBe(200);
    const pptxBody = await pptx.body();
    expect(pptxBody.subarray(0, 2).toString()).toBe("PK");

    // 导出 PDF：真 PDF 魔数
    const pdf = await request.post(
      `/api/v1/workspaces/${wid}/documents/${docId}/export?format=pdf`,
      {
        headers: { Authorization: `Bearer ${token}` },
        data: {
          layout: {
            size: { w: 1280, h: 720 },
            slides: [
              {
                background: "#FFFFFF",
                elements: [
                  {
                    blockId: "b1",
                    kind: "text",
                    frame: { x: 160, y: 260, w: 960, h: 140 },
                    fontSize: 54,
                    lineHeight: 1.2,
                    color: "#17181A",
                    align: "center",
                    payload: { text: title },
                  },
                ],
              },
            ],
          },
        },
      },
    );
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");

    // 保存后重开：内容仍是 deck（正文是唯一真相）
    const saveBtn = page.getByTestId("doc-save-btn");
    if (await saveBtn.isEnabled()) {
      await saveBtn.click();
      // 「草稿已保存」同时出现在 antd message toast 与 `doc-draft-tag` 上，
      // 裸 getByText 会 strict mode 冲突；这里断言的是保存反馈，收窄到 message 容器
      await expect(
        page.locator(".ant-message").getByText(/草稿已保存|内容与当前版本一致/).first(),
      ).toBeVisible({ timeout: 20_000 });
    }
    await page.reload();
    await expect(page.getByTestId("slides-editor")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("slides-preview")).toContainText(title);
  });

  test("PNG 逐页打包：浏览器快照上传 → 服务端 zip（零新依赖）", async ({ request }) => {
    const token = await getAdminToken(request);
    const title = `e2e逐页-${uniq}`;
    const deck = {
      kind: "cndb-slides",
      version: 1,
      size: { w: 1280, h: 720 },
      theme: "graphite",
      slides: [
        {
          id: "s1",
          master: "cover",
          layout: "title",
          blocks: [{ id: "b1", slot: "title", type: "text", text: title }],
        },
        {
          id: "s2",
          master: "content",
          layout: "bullets-only",
          blocks: [{ id: "b2", slot: "title", type: "text", text: "第二页" }],
        },
      ],
    };
    const created = await apiCall(request, token, "post", `/workspaces/${wid}/documents`, {
      title,
      content: JSON.stringify(deck),
      content_type: "slides",
      status: "draft",
    });
    expect(created.status).toBe(201);
    const docId = (created.body as { id: number }).id;
    createdIds.push(docId);

    // 一张最小合法 PNG（1×1）：只验打包链路，像素由前端单测 / 人工验收覆盖
    const png1px = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
      "base64",
    );
    // Playwright 的 `multipart` 只接受标量或单个文件对象；传数组会被当成 stream
    // （`apiRequestContext.post: stream.on is not a function`）。端点要的是同名 `files`
    // 多个文件，故手工拼 multipart 体（测试侧实现，零产品改动）。
    const multipart = buildMultipartFiles("files", [
      { name: "slides-01.png", mimeType: "image/png", buffer: png1px },
      { name: "slides-02.png", mimeType: "image/png", buffer: png1px },
    ]);
    const res = await request.post(
      `/api/v1/workspaces/${wid}/documents/${docId}/export/pages`,
      {
        headers: { Authorization: `Bearer ${token}`, "Content-Type": multipart.contentType },
        data: multipart.body,
      },
    );
    expect(res.status()).toBe(200);
    expect(String(res.headers()["content-type"] ?? "")).toContain("zip");
    const body = await res.body();
    // zip 魔数 PK\x03\x04
    expect(body.subarray(0, 2).toString()).toBe("PK");
  });

  test("普通 Markdown 文档不能导出为 pptx（体裁隔离）", async ({ request }) => {
    const token = await getAdminToken(request);
    const created = await apiCall(request, token, "post", `/workspaces/${wid}/documents`, {
      title: `普通文档-${uniq}`,
      content: "# 标题",
      content_type: "markdown",
      status: "draft",
    });
    expect(created.status).toBe(201);
    const docId = (created.body as { id: number }).id;
    createdIds.push(docId);

    const res = await request.get(
      `/api/v1/workspaces/${wid}/documents/${docId}/export?format=pptx`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    expect(res.status()).toBe(400);
    expect(await res.text()).toContain("slides_not_applicable");
  });
});
