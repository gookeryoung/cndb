/** 界面视觉基线 v2 —— 两档线色与折叠条主题色（ADR 0236 §8）.
 *
 * 为什么需要这层 e2e：`theme.test.ts` 验的是 **token 派生结果**（`lineColors()` 返回什么、
 * `Layout.triggerBg` 是否等于 `siderBg`），但抓不到「某处 CSS 手写 `border: 1px solid #e5e7eb`
 * 绕过 token」这类退化 —— 那时单测全绿、页面已经回到线框稿。只有读浏览器计算样式才能发现。
 *
 * 三条断言对应 ADR 0236 的三个设计决定：
 *  1. 卡片 / 方盒边框 = **结构档**（`--cn-border`，浅色 `#d1d9e0` 系）
 *  2. 输入 / 选择框边框 = **控件档**（`--cn-border-control`，浅色 `#6e7781`）—— 两档必须不同
 *  3. `.ant-layout-sider-trigger` 计算底色 = 侧栏底色（H103）—— 此前从未声明，
 *     10 套主题上都落回 antd 默认 `#002140`
 *
 * 两套主题各跑一遍（浅色 `modern` / 深色 `oled`）：只看一套会漏掉深色分支的硬编码。
 */

import { test, expect, type Page } from "../fixtures/auth"

const ANON = ["setup", "chromium-anon"]
const WID = 1

/** 打开个人设置 → 主题分页。等待 lazy chunk 挂载后再点 tab（同 typography.spec.ts）。 */
const openThemeTab = async (page: Page) => {
  await page.getByTestId("user-menu-trigger").click()
  await page.getByRole("menuitem", { name: "个人设置" }).click()
  await expect(page.getByRole("dialog")).toBeVisible({ timeout: 15_000 })
  const themeTab = page.getByRole("tab", { name: "主题" })
  await expect(themeTab).toBeVisible()
  await themeTab.click()
}

/** 切到指定主题并等 html 上的主题标记落地。 */
const applyTheme = async (page: Page, mode: string) => {
  await openThemeTab(page)
  const card = page.locator(`[data-theme-card="${mode}"]`)
  await expect(card).toBeVisible()
  await card.click()
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("cndb_theme")))
    .toBe(mode)
  // 关掉弹窗，让断言跑在真实页面上而不是遮罩下
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toBeHidden()
}

/** 读元素计算边框色；找不到元素返回 null，由调用方决定是否跳过。 */
const borderColorOf = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel)
    return el ? getComputedStyle(el).borderTopColor : null
  }, selector)

/** `rgb(r, g, b)` → `#rrggbb`，便于和 token 值直接比对。 */
const toHex = (rgb: string) => {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(rgb)
  if (!m) return rgb
  return (
    "#" +
    [m[1], m[2], m[3]]
      .map((n) => Number(n).toString(16).padStart(2, "0"))
      .join("")
  )
}

test.describe("视觉基线 v2：两档线色与折叠条", () => {
  for (const mode of ["modern", "oled"]) {
    test(`主题 ${mode}：结构档 / 控件档线色分档且折叠条取侧栏底色`, async ({ page }) => {
      test.skip(ANON.includes(test.info().project.name), "anon 项目跳过")

      await page.goto(`/w/${WID}/tables`)
      await page.waitForURL(/\/tables$/)

      await applyTheme(page, mode)
      // 主题切换会重渲染 antd 的 cssinjs 样式，等一帧再读计算值
      await page.waitForTimeout(300)

      // ── 1. 两档线色都必须等于对应 CSS 变量，且两者不相等 ──────────────
      const vars = await page.evaluate(() => {
        const cs = getComputedStyle(document.documentElement)
        const body = getComputedStyle(document.body)
        const pick = (name: string) =>
          cs.getPropertyValue(name).trim() || body.getPropertyValue(name).trim()
        return {
          structural: pick("--cn-border"),
          control: pick("--cn-border-control"),
        }
      })
      expect(vars.structural, "结构档变量应已下发").toMatch(/^#[0-9a-f]{6}$/i)
      expect(vars.control, "控件档变量应已下发").toMatch(/^#[0-9a-f]{6}$/i)
      expect(
        vars.structural.toLowerCase(),
        "两档线色不能相同，否则等于退回 ADR 0236 之前的单档",
      ).not.toBe(vars.control.toLowerCase())

      // ── 2. 输入框边框走控件档（antd 的 colorBorder 语义）──────────────
      const inputBorder = await borderColorOf(page, ".ant-input")
      if (inputBorder) {
        expect(
          toHex(inputBorder).toLowerCase(),
          `输入框边框应取控件档 ${vars.control}，实际 ${toHex(inputBorder)}` +
            `（若相等则说明某处 CSS 硬编码了线色，绕过了 token）`,
        ).toBe(vars.control.toLowerCase())
      }

      // ── 3. 卡片 / 表格分割线走结构档 ────────────────────────────────
      const cardBorder = await borderColorOf(page, ".ant-card")
      if (cardBorder) {
        expect(
          toHex(cardBorder).toLowerCase(),
          `卡片边框应取结构档 ${vars.structural}，实际 ${toHex(cardBorder)}`,
        ).toBe(vars.structural.toLowerCase())
      }

      // ── 4. H103：折叠条底色必须等于侧栏底色，不得落回 antd #002140 ────
      const trigger = await page.evaluate(() => {
        const el = document.querySelector(".ant-layout-sider-trigger")
        const sider = document.querySelector(".ant-layout-sider")
        if (!el || !sider) return null
        return {
          triggerBg: getComputedStyle(el).backgroundColor,
          siderBg: getComputedStyle(sider).backgroundColor,
        }
      })
      if (trigger) {
        console.log(`[diag ${mode}] trigger=${trigger.triggerBg} sider=${trigger.siderBg}`)
        expect(
          toHex(trigger.triggerBg).toLowerCase(),
          "折叠条底色必须等于侧栏底色（H103）",
        ).toBe(toHex(trigger.siderBg).toLowerCase())
        expect(
          toHex(trigger.triggerBg).toLowerCase(),
          "折叠条不得落回 antd 默认 #002140",
        ).not.toBe("#002140")
      }
    })
  }

  test("切回默认主题，不污染后续用例", async ({ page }) => {
    test.skip(ANON.includes(test.info().project.name), "anon 项目跳过")

    await page.goto(`/w/${WID}/tables`)
    await page.waitForURL(/\/tables$/)
    await applyTheme(page, "modern")

    const current = await page.evaluate(() => localStorage.getItem("cndb_theme"))
    expect(current).toBe("modern")
  })
})
