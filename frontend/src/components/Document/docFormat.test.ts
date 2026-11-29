/** 文档格式映射表测试（ADR 0025）：形状 + 配色唯一、原件族判定、未知回退. */

import { describe, expect, it } from 'vitest'
import {
  DOC_ASSET_CONTENT_TYPES,
  DOC_FORMAT_META,
  DOC_SCENE_CONTENT_TYPE,
  docKindOf,
  formatMeta,
  isAssetContentType,
  isSceneContentType,
  isUnknownContentType,
} from './docFormat'

describe('docFormat 格式映射', () => {
  it('每种格式都有标签 / 图标 / 配色，且配色不与其它格式重复', () => {
    const colors = Object.values(DOC_FORMAT_META).map(meta => meta.color)
    // 文件夹色与格式色可并列，但各格式之间必须互不相同
    const docColors = colors.filter((_, idx) => Object.keys(DOC_FORMAT_META)[idx] !== 'folder')
    expect(new Set(docColors).size).toBe(docColors.length)
    for (const [key, meta] of Object.entries(DOC_FORMAT_META)) {
      expect(meta.label, key).toBeTruthy()
      expect(meta.Icon, key).toBeTruthy()
      expect(meta.color, key).toBeTruthy()
    }
  })

  it('原件族格式（pdf / image / xlsx / pptx）标记为只读', () => {
    for (const type of DOC_ASSET_CONTENT_TYPES) {
      expect(formatMeta(type).asset).toBe(true)
      expect(isAssetContentType(type)).toBe(true)
    }
    expect(formatMeta('markdown').asset).toBe(false)
    expect(isAssetContentType('markdown')).toBe(false)
    expect(isAssetContentType()).toBe(false)
  })

  it('文件夹优先走文件夹图标（即使 content_type 异常）', () => {
    expect(formatMeta('pdf', true).label).toBe('文件夹')
  })

  it('未知 / 空 content_type fail-safe 为只读兜底（ADR 0203 I2）', () => {
    // 关键不变量：未知体裁**不可**被当作可编辑 Markdown 打开——
    // 否则后端先上、前端未更新时会把新体裁的数据写毁。
    for (const value of [undefined, null, '', 'unknown-format', 'some-future-kind']) {
      const meta = formatMeta(value)
      expect(meta.label).toBe('未知格式')
      expect(meta.asset).toBe(true) // asset=true 即「只读」
      expect(meta.kind).toBe('unknown')
      expect(isUnknownContentType(value)).toBe(true)
      expect(docKindOf(value)).toBe('unknown')
    }
  })

  it('大小写不敏感', () => {
    expect(formatMeta('PDF').label).toBe('PDF')
    expect(isAssetContentType('IMAGE')).toBe(true)
  })
})

describe('docFormat 体裁判定（ADR 0203 I1）', () => {
  it('四类 kind 与后端 kinds.kind_of 同口径', () => {
    expect(docKindOf('markdown')).toBe('text')
    expect(docKindOf(DOC_SCENE_CONTENT_TYPE)).toBe('scene')
    expect(docKindOf('pdf')).toBe('asset')
    expect(docKindOf('xlsx', true)).toBe('folder')
  })

  it('文件夹恒为 folder（即使 content_type 是 scene）', () => {
    expect(docKindOf('scene', true)).toBe('folder')
  })

  it('大小写与空白归一', () => {
    expect(docKindOf('  SCENE  ')).toBe('scene')
    expect(docKindOf('IMAGE')).toBe('asset')
  })

  it('场景是白板且不是原件族（可编辑体裁，不走阅读器）', () => {
    expect(isSceneContentType('scene')).toBe(true)
    expect(isSceneContentType('markdown')).toBe(false)
    expect(isAssetContentType('scene')).toBe(false)
    const meta = formatMeta('scene')
    expect(meta.label).toBe('白板')
    expect(meta.kind).toBe('scene')
    expect(DOC_ASSET_CONTENT_TYPES).not.toContain('scene')
  })

  it('每个格式条目都带 kind，且与 docKindOf 一致', () => {
    for (const [key, meta] of Object.entries(DOC_FORMAT_META)) {
      expect(meta.kind, key).toBe(docKindOf(key, key === 'folder'))
    }
  })
})
