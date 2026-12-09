/** 浅色主题：modern / github-light / minimal / ocean / forest / sepia / sakura */

import type { ThemeConfig } from 'antd'

import { commonFont, switchTokens } from './common'

/** 现代（默认浅色） */
export const modernTheme: ThemeConfig = {
  token: {
    // ADR 0265 D8：企业蓝加深到 #1d4ed8（白字 6.70:1）
    colorPrimary: '#1d4ed8',
    borderRadius: 6,
    colorBgBase: '#ffffff',
    colorTextBase: '#1f2937',
    fontFamily: commonFont,
  },
  components: {
    Switch: switchTokens,
    Layout: {
      headerBg: '#ffffff',
      siderBg: '#ffffff',
      // ADR 0236 D6 / H103：折叠条取主题色板，不落回 antd 默认 #002140
      triggerBg: '#ffffff',
      triggerColor: '#1f2937',
      bodyBg: '#f5f7fa',
      headerHeight: 52,
    },
  },
}

/** GitHub Light */
export const githubLightTheme: ThemeConfig = {
  token: {
    colorPrimary: '#0969da',
    borderRadius: 6,
    colorBgBase: '#ffffff',
    colorTextBase: '#1f2328',
    colorBgContainer: '#f6f8fa',
    colorBgElevated: '#ffffff',
    colorTextSecondary: '#59636e',
    fontFamily: commonFont,
  },
  components: {
    Switch: switchTokens,
    Button: {
      defaultBg: '#f6f8fa',
      defaultColor: '#1f2328',
      defaultBorderColor: '#6e7781',
      defaultHoverBg: '#d1d9e0',
    },
    Table: {
      headerBg: '#f6f8fa',
      headerColor: '#59636e',
      rowHoverBg: '#f6f8fa',
      rowSelectedBg: '#ddf4ff',
      borderColor: '#6e7781',
      headerBorderRadius: 0,
    },
    Layout: {
      headerBg: '#ffffff',
      siderBg: '#ffffff',
      // ADR 0236 D6 / H103：折叠条取主题色板，不落回 antd 默认 #002140
      triggerBg: '#ffffff',
      triggerColor: '#1f2328',
      bodyBg: '#f6f8fa',
      headerHeight: 52,
    },
  },
}

/** 极简 — 中性灰、无装饰 */
export const minimalTheme: ThemeConfig = {
  token: {
    colorPrimary: '#525252',
    borderRadius: 6,
    colorBgBase: '#fafafa',
    colorTextBase: '#262626',
    colorBgContainer: '#ffffff',
    colorBgElevated: '#ffffff',
    colorTextSecondary: '#737373',
    fontFamily: commonFont,
  },
  components: {
    Switch: switchTokens,
    Button: {
      defaultBg: '#ffffff',
      defaultColor: '#262626',
      defaultBorderColor: '#d4d4d4',
      defaultHoverBg: '#f5f5f5',
    },
    Table: {
      headerBg: '#fafafa',
      headerColor: '#737373',
      rowHoverBg: '#f5f5f5',
      rowSelectedBg: '#f0f0f0',
      borderColor: '#d4d4d4',
      headerBorderRadius: 0,
    },
    Card: {
      colorBorderSecondary: '#d4d4d4',
    },
    Layout: {
      headerBg: '#ffffff',
      siderBg: '#ffffff',
      // ADR 0236 D6 / H103：折叠条取主题色板，不落回 antd 默认 #002140
      triggerBg: '#ffffff',
      triggerColor: '#262626',
      bodyBg: '#f4f4f4',
      headerHeight: 52,
    },
  },
}

/** 海洋 — 青蓝清爽浅色系 */
export const oceanTheme: ThemeConfig = {
  token: {
    // ADR 0236 D2：原 #0891b2 白字仅 3.68:1，加深到 5.36
    colorPrimary: '#0e7490',
    borderRadius: 6,
    colorBgBase: '#ffffff',
    colorTextBase: '#0f3a45',
    colorBgContainer: '#ffffff',
    colorBgElevated: '#ffffff',
    colorTextSecondary: '#5b7c88',
    fontFamily: commonFont,
  },
  components: {
    Switch: switchTokens,
    Button: {
      defaultBg: '#f0f8fa',
      defaultColor: '#0f3a45',
      defaultBorderColor: '#d1d9e0',
      defaultHoverBg: '#e0f0f5',
    },
    Table: {
      headerBg: '#eef7f9',
      headerColor: '#5b7c88',
      rowHoverBg: '#f0f8fa',
      rowSelectedBg: '#d5f0f6',
      borderColor: '#d1d9e0',
      headerBorderRadius: 0,
    },
    Card: {
      colorBorderSecondary: '#d1d9e0',
    },
    Layout: {
      headerBg: '#ffffff',
      siderBg: '#ffffff',
      // ADR 0236 D6 / H103：折叠条取主题色板，不落回 antd 默认 #002140
      triggerBg: '#ffffff',
      triggerColor: '#0f3a45',
      bodyBg: '#f0f8fa',
      headerHeight: 52,
    },
  },
}

/** 森野 — 翠绿自然浅色系 */
export const forestTheme: ThemeConfig = {
  token: {
    // ADR 0265 D8：青瓷主色 #0f766e（白字 5.47:1）
    colorPrimary: '#0f766e',
    borderRadius: 6,
    colorBgBase: '#ffffff',
    colorTextBase: '#14301b',
    colorBgContainer: '#ffffff',
    colorBgElevated: '#ffffff',
    colorTextSecondary: '#5c7560',
    fontFamily: commonFont,
  },
  components: {
    Switch: switchTokens,
    Button: {
      defaultBg: '#f3f8f4',
      defaultColor: '#14301b',
      defaultBorderColor: '#d1d9e0',
      defaultHoverBg: '#e6f2e9',
    },
    Table: {
      headerBg: '#eef6ef',
      headerColor: '#5c7560',
      rowHoverBg: '#f3f8f4',
      rowSelectedBg: '#d8f0de',
      borderColor: '#d1d9e0',
      headerBorderRadius: 0,
    },
    Card: {
      colorBorderSecondary: '#d1d9e0',
    },
    Layout: {
      headerBg: '#ffffff',
      siderBg: '#ffffff',
      // ADR 0236 D6 / H103：折叠条取主题色板，不落回 antd 默认 #002140
      triggerBg: '#ffffff',
      triggerColor: '#14301b',
      bodyBg: '#f4f8f7',
      headerHeight: 52,
    },
  },
}

/** 纸感 — 米黄纸调，温润护眼 */
export const sepiaTheme: ThemeConfig = {
  token: {
    colorPrimary: '#a16207',
    borderRadius: 6,
    colorBgBase: '#fbf6ea',
    colorTextBase: '#43341f',
    colorBgContainer: '#fbf6ea',
    colorBgElevated: '#fffdf7',
    colorTextSecondary: '#7a6a4d',
    fontFamily: commonFont,
  },
  components: {
    Switch: switchTokens,
    Button: {
      defaultBg: '#f3ecd9',
      defaultColor: '#43341f',
      defaultBorderColor: '#d1d9e0',
      defaultHoverBg: '#ebe0c6',
    },
    Table: {
      headerBg: '#f3ecd9',
      headerColor: '#7a6a4d',
      rowHoverBg: '#f6f0e0',
      rowSelectedBg: '#efe4c8',
      borderColor: '#d1d9e0',
      headerBorderRadius: 0,
    },
    Card: {
      colorBorderSecondary: '#d1d9e0',
    },
    Input: {
      colorBgContainer: '#fffdf7',
    },
    Select: {
      colorBgContainer: '#fffdf7',
    },
    Layout: {
      headerBg: '#fbf6ea',
      siderBg: '#fbf6ea',
      // ADR 0236 D6 / H103：折叠条取主题色板，不落回 antd 默认 #002140
      triggerBg: '#fbf6ea',
      triggerColor: '#43341f',
      bodyBg: '#efe7d2',
      headerHeight: 52,
    },
  },
}

/** 樱粉 — 柔和粉色，轻盈亲和 */
export const sakuraTheme: ThemeConfig = {
  token: {
    colorPrimary: '#db2777',
    borderRadius: 6,
    colorBgBase: '#ffffff',
    colorTextBase: '#3d2230',
    colorBgContainer: '#ffffff',
    colorBgElevated: '#ffffff',
    colorTextSecondary: '#92708a',
    fontFamily: commonFont,
  },
  components: {
    Switch: switchTokens,
    Button: {
      defaultBg: '#fdf3f8',
      defaultColor: '#3d2230',
      defaultBorderColor: '#d1d9e0',
      defaultHoverBg: '#fae7f1',
    },
    Table: {
      headerBg: '#fceff6',
      headerColor: '#92708a',
      rowHoverBg: '#fdf3f8',
      rowSelectedBg: '#f8dceb',
      borderColor: '#d1d9e0',
      headerBorderRadius: 0,
    },
    Card: {
      colorBorderSecondary: '#d1d9e0',
    },
    Layout: {
      headerBg: '#ffffff',
      siderBg: '#ffffff',
      // ADR 0236 D6 / H103：折叠条取主题色板，不落回 antd 默认 #002140
      triggerBg: '#ffffff',
      triggerColor: '#3d2230',
      bodyBg: '#fdf5f9',
      headerHeight: 52,
    },
  },
}
