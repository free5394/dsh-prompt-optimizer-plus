/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 最小 Mustache 子集：只实现 vendor 模板真正用到的语法。
 *
 * 支持：`{{var}}`、`{{{var}}}`、`{{&var}}`、`{{#section}}`、`{{^section}}`、
 * `{{/section}}`、`{{!comment}}`、`{{=<% %>=}}`（换分隔符）、点号路径、数组遍历。
 *
 * 不支持（P0 用不到）：lambda、partial、继承、HTML 转义 —— 这里输出的是提示词正文，
 * 转义只会把 `<` `&` 变成实体，反而破坏正文（上游对字符串模板也是原样直传）。
 *
 * 语义取自上游 `vendor/prompt-optimizer/template/processor.ts` 对数组模板的渲染口径。
 */

import type { ContextSlice } from './context-types'

/** 段函数：拿到段正文与「按当前作用域再渲染一次」的能力，返回原样插入的文本。 */
export type RenderLambda = (text: string, render: (template: string) => string) => string

export type RenderValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | RenderLambda
  | readonly RenderValue[]
  | { readonly [key: string]: RenderValue }

const DEFAULT_DELIMS: readonly [string, string] = ['{{', '}}']

/** 渲染一段模板；未闭合的标签直接报错，不静默吞掉（失败要显性）。 */
export function renderTemplate(template: string, scope: RenderValue): string {
  return renderRange(template, scope, [...DEFAULT_DELIMS]).text
}

interface RenderResult {
  readonly text: string
  /** 模板里下一个字符的位置（相对入参起点）。 */
  readonly end: number
}

function renderRange(template: string, scope: RenderValue, delims: [string, string]): RenderResult {
  let out = ''
  let i = 0

  for (;;) {
    const openAt = template.indexOf(delims[0], i)
    if (openAt < 0) {
      out += template.slice(i)
      return { text: out, end: template.length }
    }
    out += template.slice(i, openAt)

    const tagStart = openAt + delims[0].length
    // 三花括号 `{{{x}}}`：闭合符要多吃一个花括号，否则正文里会残留一个 `}`。
    const triple = template[tagStart] === '{' && delims[0] === '{{'
    const closeAt = template.indexOf(triple ? `}${delims[1]}` : delims[1], tagStart)
    if (closeAt < 0) throw new Error(`模板标签未闭合：${template.slice(openAt, openAt + 40)}`)
    const tag = template.slice(tagStart, closeAt).trim()
    const afterTag = closeAt + (triple ? 1 : 0) + delims[1].length

    if (tag === '') throw new Error(`空标签位于第 ${openAt} 个字符`)

    const sigil = tag[0] ?? ''
    const name = tag.slice(1).trim()

    if (sigil === '#') {
      const section = readSection(template, afterTag, name, delims)
      out += renderSection(section.body, resolve(scope, name), scope, delims)
      i = section.end
      continue
    }
    if (sigil === '^') {
      const section = readSection(template, afterTag, name, delims)
      const value = resolve(scope, name)
      if (isEmpty(value)) {
        out += renderRange(section.body, scope, [...delims]).text
      }
      i = section.end
      continue
    }
    if (sigil === '/') throw new Error(`多余的闭合标签：{{/${name}}}`)
    if (sigil === '=') {
      const set = parseDelimiters(tag)
      if (set) {
        delims[0] = set[0]
        delims[1] = set[1]
        i = afterTag
        continue
      }
    }
    if (sigil === '!') {
      i = afterTag
      continue
    }

    const lookup = triple || sigil === '&' ? name : tag
    out += asText(resolve(scope, lookup))
    i = afterTag
  }
}

interface Section {
  readonly body: string
  readonly end: number
}

/** 读一个 section 的正文；支持同名嵌套。 */
function readSection(
  template: string,
  from: number,
  name: string,
  delims: readonly [string, string],
): Section {
  let depth = 1
  let cursor = from

  for (;;) {
    const openAt = template.indexOf(delims[0], cursor)
    if (openAt < 0) throw new Error(`section 未闭合：{{#${name}}}`)
    const tagStart = openAt + delims[0].length
    // 三花括号 `{{{x}}}`：闭合符要多吃一个花括号，否则正文里会残留一个 `}`。
    const triple = template[tagStart] === '{' && delims[0] === '{{'
    const closeAt = template.indexOf(triple ? `}${delims[1]}` : delims[1], tagStart)
    if (closeAt < 0) throw new Error(`模板标签未闭合：${template.slice(openAt, openAt + 40)}`)
    const tag = template.slice(tagStart, closeAt).trim()
    const afterTag = closeAt + (triple ? 1 : 0) + delims[1].length

    if (tag === `#${name}`) depth++
    else if (tag === `/${name}`) {
      depth--
      if (depth === 0) return { body: template.slice(from, openAt), end: afterTag }
    }
    cursor = afterTag
  }
}

function renderSection(
  body: string,
  value: RenderValue,
  parent: RenderValue,
  delims: readonly [string, string],
): string {
  if (typeof value === 'function') {
    // 段函数（上游的 `helpers.toJson`）：结果按原样插入，不再转义。
    return value(body, (template) => renderRange(template, parent, [...delims]).text)
  }
  if (Array.isArray(value)) {
    return value
      .map((item, index) =>
        renderRange(body, { ...asObject(parent), ...asObject(item), index: index + 1 }, [...delims]).text,
      )
      .join('')
  }
  if (isEmpty(value)) return ''
  if (typeof value === 'object') return renderRange(body, value as RenderValue, [...delims]).text
  return renderRange(body, parent, [...delims]).text
}

function asObject(value: RenderValue): { readonly [key: string]: RenderValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as { readonly [key: string]: RenderValue })
    : {}
}

function isEmpty(value: RenderValue): boolean {
  if (value === null || value === undefined || value === false || value === '') return true
  return Array.isArray(value) && value.length === 0
}

/** 点号路径查找；`.` 指当前上下文。 */
export function resolve(scope: RenderValue, path: string): RenderValue {
  if (path === '.') return scope
  let current: RenderValue = scope
  for (const part of path.split('.')) {
    if (typeof current !== 'object' || current === null || Array.isArray(current)) return undefined
    current = (current as { readonly [key: string]: RenderValue })[part]
  }
  return current
}

function asText(value: RenderValue): string {
  if (value === null || value === undefined || typeof value === 'boolean') return ''
  if (Array.isArray(value)) return value.map(asText).join('')
  return String(value)
}

function parseDelimiters(tag: string): [string, string] | null {
  const body = tag.slice(1).replace(/=\s*$/, '').trim()
  const parts = body.split(/\s+/)
  if (parts.length !== 2 || parts[0] === '' || parts[1] === '') return null
  return [parts[0]!, parts[1]!]
}

/**
 * 把上下文切片 + 草稿折成模板可用的渲染作用域。
 *
 * `location_theme` / `title_text` / `toolsContext` 上游由浏览器上下文与工具列表填充，
 * P0 没有这些来源，一律给空串 —— 让 `{{#x}}` 段落自然不渲染。
 */
export function buildScope(draft: string, context: ContextSlice): RenderValue {
  return {
    helpers: {
      // 上游语义：把段正文渲染后 JSON 序列化（`{{#helpers.toJson}}{{{x}}}{{/helpers.toJson}}`）。
      toJson: (text: string, render: (template: string) => string) => JSON.stringify(render(text)),
    },
    originalPrompt: draft,
    conversationContext: context.included ? context.text : '',
    conversationMessages: context.messages.map((m, i) => ({
      index: i + 1,
      role: m.role,
      roleLabel: m.role.toUpperCase(),
      name: m.name ?? m.roleLabel,
      content: m.content,
      contentPreview: m.contentPreview ?? m.content.slice(0, 200),
      isSelected: true,
      selectedMessage: true,
    })),
    content: draft,
    contentPreview: draft.slice(0, 200),
    contentTooLong: false,
    toolsContext: '',
    location_theme: '',
    title_text: '',
  }
}