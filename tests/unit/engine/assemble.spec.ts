/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 规格 0002 的装配断言：AC-0002-04（模板语言）、AC-0002-05（optimize 不渲染）、
 * AC-0002-06（context 变体展开）、AC-0002-07（user-optimize 替换与条件段），
 * 外加渲染器本身的边界（分隔符切换、嵌套段、未闭合报错）。
 */

import { describe, expect, it } from 'vitest'
import { assemble, contextVariantOf } from '../../../src/host/engine/assemble'
import type { ContextSlice } from '../../../src/host/engine/context-types'
import { catalog } from '../../../src/host/engine/catalog'
import { renderTemplate } from '../../../src/host/engine/render'

const DRAFT = '帮我把这段需求写清楚：做一个每日复盘的小工具'

function slice(overrides: Partial<ContextSlice> = {}): ContextSlice {
  return {
    included: true,
    messages: [
      { role: 'user', content: '先看下我们的接口文档', name: 'USER', roleLabel: 'USER', index: 1, contentPreview: '先看下我们的接口文档' },
      { role: 'user', content: '字段叫 draft 和 sessionId', name: 'USER', roleLabel: 'USER', index: 2, contentPreview: '字段叫 draft 和 sessionId' },
    ],
    text: 'USER: 先看下我们的接口文档\n\nUSER: 字段叫 draft 和 sessionId',
    cutBy: null,
    withheldBy: null,
    ...overrides,
  }
}

describe('AC-0002-04 模板语言', () => {
  it('zh 取中文正文、en 取英文正文，与输出语言无关', () => {
    const zh = assemble({ draft: DRAFT, mode: 'system', lang: 'zh' })
    const en = assemble({ draft: DRAFT, mode: 'system', lang: 'en' })
    expect(zh.messages[0]?.content).toContain('提示词')
    expect(en.messages[0]?.content).not.toContain('提示词')
    expect(zh.messages[0]?.content).not.toBe(en.messages[0]?.content)
  })
})

describe('AC-0002-05 optimize 字符串形态不渲染', () => {
  it('正文里的 {{...}} 原样保留，草稿作为 raw user 消息追加', () => {
    const out = assemble({ draft: DRAFT, mode: 'system', templateId: 'user-prompt-planning', lang: 'zh' })
    // 跨 mode 的 id 回退到 optimize 缺省，正文仍是未渲染的字符串
    expect(out.family).toBe('optimize')
    expect(out.templateFallback).toBe(true)
    expect(out.messages).toHaveLength(2)
    expect(out.messages[0]?.role).toBe('system')
    expect(out.messages[0]?.content).toContain('{{')
    expect(out.messages[1]).toEqual({ role: 'user', content: DRAFT })
  })

  it('缺省 optimize 模板同样不渲染', () => {
    const out = assemble({ draft: DRAFT, mode: 'system', lang: 'zh' })
    expect(out.templateId).toBe('general-optimize')
    expect(out.messages[0]?.content).toBe(catalog.get('general-optimize')!.content.zh)
  })
})

describe('AC-0002-06 context 变体展开', () => {
  it('有上下文时切到 context 变体，循环展开 N 段并带上草稿', () => {
    const out = assemble({
      draft: DRAFT,
      mode: 'user',
      templateId: 'user-prompt-basic',
      lang: 'zh',
      context: slice(),
    })
    expect(out.templateId).toBe(contextVariantOf('user-prompt-basic'))
    const all = out.messages.map((m) => m.content).join('\n')
    expect(all).not.toContain('{{#conversationMessages}}')
    expect(all).not.toContain('{{/conversationMessages}}')
    expect(all).toContain('先看下我们的接口文档')
    expect(all).toContain('字段叫 draft 和 sessionId')
    expect(all).toContain(DRAFT)
  })

  it('没有上下文时不切变体', () => {
    const out = assemble({ draft: DRAFT, mode: 'user', templateId: 'user-prompt-basic', lang: 'zh' })
    expect(out.templateId).toBe('user-prompt-basic')
  })

  it('变体不存在时退回基模板', () => {
    const out = assemble({
      draft: DRAFT,
      mode: 'system',
      templateId: 'soul-hermes-compose',
      lang: 'zh',
      context: slice(),
    })
    expect(out.templateId).toBe('soul-hermes-compose')
  })
})

describe('AC-0002-07 user-optimize 替换与条件段', () => {
  it('草稿替换进 {{{originalPrompt}}}，且只在证据消息里出现一次', () => {
    const out = assemble({ draft: DRAFT, mode: 'user', lang: 'zh' })
    const all = out.messages.map((m) => m.content).join('\n')
    expect(all).toContain(DRAFT)
    expect(all).not.toContain('{{{originalPrompt}}}')
    expect(all.split(DRAFT)).toHaveLength(2)
    // 证据正文是 JSON 字段，替换后仍可解析
    const json = /\{[^{}]*"originalPrompt": "([^"]*)"/.exec(all)
    expect(json).not.toBeNull()
  })

  it('分隔符切换段按字面保留（上游「变量保留」指令依赖它）', () => {
    const out = assemble({ draft: DRAFT, mode: 'user', templateId: 'user-prompt-planning', lang: 'zh' })
    const all = out.messages.map((m) => m.content).join('\n')
    // 分隔符指令本身被消费掉，被它保护的占位符按字面留下
    expect(all).toContain('{{location_theme}}')
    expect(all).not.toContain('{{=<% %>=}}')
    expect(all).not.toContain('<%={{ }}=%>')
  })

  it('上下文为空时反向段生效', () => {
    const empty = assemble({ draft: DRAFT, mode: 'user', lang: 'zh' })
    expect(empty.messages[0]!.content).not.toContain('{{^conversationContext}}')
  })
})

describe('渲染器边界', () => {
  it('数组循环、派生序号与嵌套对象', () => {
    const text = renderTemplate('{{#items}}{{index}}:{{name}} {{/items}}', {
      items: [{ name: 'a' }, { name: 'b' }],
    })
    expect(text).toBe('1:a 2:b ')
  })

  it('反向段与假值', () => {
    expect(renderTemplate('{{^x}}空{{/x}}', { x: [] })).toBe('空')
    expect(renderTemplate('{{^x}}空{{/x}}', { x: '有' })).toBe('')
    expect(renderTemplate('{{x}}', { x: null })).toBe('')
  })

  it('分隔符切换后旧符号当字面量', () => {
    expect(renderTemplate('{{=<% %>=}}{{keep}}<%name%>', { keep: 'NO', name: 'YES' })).toBe('{{keep}}YES')
  })

  it('未闭合的段显式报错', () => {
    expect(() => renderTemplate('{{#a}}x', { a: true })).toThrow(/未闭合/)
  })

  it('深层段可嵌套同名', () => {
    expect(renderTemplate('{{#a}}{{#a}}inner{{/a}}{{/a}}', { a: { a: true } })).toBe('inner')
  })
})