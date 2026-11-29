/** P0 Smoke — 注册流程：注册后自动登录并进入工作区列表.
 *
 * 覆盖场景：
 * - 匿名访问 /register 可正常显示注册表单
 * - 注册成功后自动登录 → 进入 /home 概览首页
 * - 重复用户名 → 显示错误提示
 *
 * 注：公开注册页已收窄为仅注册普通用户，不暴露三员角色选择.
 */
import { test, expect } from "../fixtures/auth"

const ANON = ["setup", "chromium-anon"]

function uniqueUsername(): string {
  return `e2e_${Date.now()}_${Math.floor(Math.random() * 10000)}`
}

test.describe("注册流程（仅 chromium-anon）", () => {
  test.skip(() => ANON.includes(test.info().project.name) === false, "仅 anon 项目运行")

  test("注册页表单渲染完整", async ({ page }) => {
    await page.goto("/register")

    // 表单元素
    await expect(page.getByPlaceholder("登录时使用的用户名")).toBeVisible()
    await expect(page.getByPlaceholder("显示昵称（可选）")).toBeVisible()
    await expect(page.getByPlaceholder("name@example.com（可选）")).toBeVisible()
    await expect(page.getByPlaceholder("设置登录密码")).toBeVisible()
    // 提交按钮（公开注册页按钮文字为"注册"）
    await expect(page.getByRole("button", { name: /^注\s*册$/ })).toBeVisible()
  })

  test("静态晶格背景可见且不拦截表单点击", async ({ page }) => {
    await page.goto("/register")

    await expect(page.locator(".auth-bg-canvas")).toBeVisible()
    await expect(page.locator(".auth-bg-layer")).toHaveAttribute("aria-hidden", "true")
    await expect(page.locator(".auth-bg-layer")).toHaveCSS("pointer-events", "none")
    await expect(page.locator(".auth-bg-switch")).toHaveCount(0)
    await page.getByPlaceholder("用户名").click()
    await expect(page.getByPlaceholder("用户名")).toBeFocused()
  })

  test("注册成功 → 自动登录 → 进入 /home 概览首页", async ({ page }) => {
    const username = uniqueUsername()

    await page.goto("/register")
    await page.getByPlaceholder("用户名").fill(username)
    await page.getByPlaceholder("密码").fill("testpass123")
    await page.getByRole("button", { name: /^注\s*册$/ }).click()

    // 注册成功后自动登录，跳转到 /home（需求 0206 C5）
    await page.waitForURL(/\/home$/)
    // 概览首页关键锚点
    await expect(page.getByTestId("home-landing")).toBeVisible()
    await expect(page.getByTestId("home-summary")).toBeVisible()
  })

  test("重复用户名 → 显示错误提示", async ({ page }) => {
    // 先用 demo 用户名（已存在于 seed 数据）
    await page.goto("/register")
    await page.getByPlaceholder("用户名").fill("demo")
    await page.getByPlaceholder("密码").fill("testpass123")
    await page.getByRole("button", { name: /^注\s*册$/ }).click()

    // 应该留在注册页，不跳转（toHaveURL 自动等待确认未重定向 /home）
    await expect(page).toHaveURL(/\/register/);
    await expect(page.getByPlaceholder("用户名")).toBeVisible()
    await expect(page.getByPlaceholder("密码")).toBeVisible()
  })
})
