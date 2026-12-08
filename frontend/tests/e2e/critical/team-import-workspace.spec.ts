/** P1 Critical — 团队「迁入工作区」（ADR 0239）.
 *
 * 覆盖：团队页「迁入工作区」入口 → 选个人工作区 → 预检影响 → 确认 → 团队工作区列表
 * 出现该工作区；且工作区 URL（id）不变（I1：只改归属，不是复制）。
 *
 * 团队用 API 建（admin 即 owner），个人工作区用 API 建；全程用 admin 登录态。
 * 仅 chromium-authed 项目。
 */
import { test, expect } from "../fixtures/auth";
import { getAdminToken, apiCall } from "../helpers/api";

const ANON = ["setup", "chromium-anon"];
const uniq = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

test.describe("团队迁入工作区（ADR 0239）", () => {
  let teamId = 0
  let workspaceId = 0
  const workspaceName = `e2e待迁入-${uniq}`
  const teamName = `e2e目标团队-${uniq}`

  test.beforeEach(async ({ request }) => {
    const token = await getAdminToken(request)
    const teamResp = await apiCall(request, token, "post", "/teams", { name: teamName })
    expect(teamResp.status).toBe(201)
    teamId = (teamResp.body as { id: number }).id

    const wsResp = await apiCall(request, token, "post", "/workspaces", { name: workspaceName })
    expect(wsResp.status).toBe(201)
    workspaceId = (wsResp.body as { id: number }).id
  })

  test.afterEach(async ({ request }) => {
    const token = await getAdminToken(request)
    if (workspaceId) await apiCall(request, token, "delete", `/workspaces/${workspaceId}`)
    if (teamId) await apiCall(request, token, "delete", `/teams/${teamId}`)
  })

  test("从团队页迁入个人工作区：列表出现且工作区 id 不变", async ({ page }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过")

    await page.goto(`/teams/${teamId}?section=workspaces`)
    await page.getByTestId("team-import-workspace").click()

    // 弹窗内选中候选（候选只列「本人为 owner 且不在本团队」的工作区）
    await page.getByTestId(`team-import-candidate-${workspaceId}`).click()
    // 预检必须展示「迁入影响」（C7：迁入后团队成员可见范围要说清）
    await expect(page.getByTestId("team-import-preview")).toContainText("迁入影响")

    await page.getByTestId("team-import-submit").click()

    // 列表出现该工作区，且链接仍指向原 id（迁入不是复制）
    const row = page.locator(`a[href="/w/${workspaceId}"]`)
    await expect(row).toBeVisible()
    await expect(row).toHaveText(workspaceName)

    // 归属已变更：接口口径同步
    const token = await getAdminToken(page.request)
    const teamWs = await apiCall(page.request, token, "get", `/teams/${teamId}/workspaces`)
    const ids = (teamWs.body as Array<{ id: number }>).map(it => it.id)
    expect(ids).toContain(workspaceId)
  })
})
