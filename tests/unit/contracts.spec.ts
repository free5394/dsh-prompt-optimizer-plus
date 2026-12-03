/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 契约源的结构测试：契约一旦漂移，这里先红。
 * 断言只覆盖「形状与边界」，不覆盖业务语义（那属 0002 / 0003 的验收）。
 */
import { describe, expect, it } from 'vitest'

import { CONFIG_DEFAULTS, CONFIG_META, CONFIG_RANGES } from '../../contracts/config'
import { ERROR_CODES } from '../../contracts/error-codes'
import { EVENT_FIELDS } from '../../contracts/ndjson-events'
import type { MetaEvent, ServerEventType } from '../../contracts/ndjson-events'
import { ROUTES, ROUTE_META } from '../../contracts/routes'

const CONFIG_KEYS_EXPECTED = [
  'mode',
  'templateId',
  'outputLanguage',
  'useCustomModel',
  'provider',
  'model',
  'fallbackProvider',
  'fallbackModel',
  'includeContext',
  'temperature',
  'maxTokens',
  'autoMaxTokens',
  'timeoutSeconds',
  'reasoningEffort',
  'shortcutEnabled',
  'debugLog',
]

describe('错误码契约', () => {
  it('覆盖 PRD §10 的 16 条，命名统一 E_ 前缀', () => {
    const codes = Object.keys(ERROR_CODES)
    expect(codes).toHaveLength(16)
    for (const code of codes) expect(code.startsWith('E_')).toBe(true)
  })

  it('每条都有 HTTP 状态，且落在 4xx/5xx 区间', () => {
    for (const [code, spec] of Object.entries(ERROR_CODES)) {
      const statuses = Array.isArray(spec.status) ? spec.status : [spec.status]
      for (const status of statuses) {
        expect(status, `${code} 的状态码`).toBeGreaterThanOrEqual(400)
        expect(status, `${code} 的状态码`).toBeLessThan(600)
      }
    }
  })
})

describe('配置契约', () => {
  it('键集合与规格 0005 的十六键完全一致', () => {
    expect(Object.keys(CONFIG_DEFAULTS).toSorted()).toEqual(CONFIG_KEYS_EXPECTED.toSorted())
  })

  it('默认值落在声明的区间内', () => {
    expect(CONFIG_DEFAULTS.temperature).toBeGreaterThanOrEqual(CONFIG_RANGES.temperature.min)
    expect(CONFIG_DEFAULTS.temperature).toBeLessThanOrEqual(CONFIG_RANGES.temperature.max)
    expect(CONFIG_DEFAULTS.maxTokens).toBeGreaterThanOrEqual(CONFIG_RANGES.maxTokens.min)
    expect(CONFIG_DEFAULTS.maxTokens).toBeLessThanOrEqual(CONFIG_RANGES.maxTokens.max)
    expect(CONFIG_DEFAULTS.timeoutSeconds).toBeGreaterThanOrEqual(CONFIG_RANGES.timeoutSeconds.min)
    expect(CONFIG_DEFAULTS.timeoutSeconds).toBeLessThanOrEqual(CONFIG_RANGES.timeoutSeconds.max)
  })

  it('独立模型对默认为空，避免默认就偏离会话路由', () => {
    expect(CONFIG_DEFAULTS.useCustomModel).toBe(false)
    expect(CONFIG_DEFAULTS.provider).toBe('')
    expect(CONFIG_DEFAULTS.model).toBe('')
  })
})

describe('路由契约', () => {
  it('三条路由都挂在包名前缀下', () => {
    const routes = Object.values(ROUTES)
    expect(routes).toHaveLength(3)
    for (const route of routes) expect(route.startsWith('/prompt-optimizer-plus/')).toBe(true)
  })

  it('optimize 与 cancel、templates 不重名', () => {
    expect(new Set(Object.values(ROUTES)).size).toBe(3)
  })
})

describe('事件契约', () => {
  it('meta 事件把「模型路由降级」与「模板回落」分成两个字段', () => {
    // 两者含义不同（GLOSSARY：回退/降级专指模型路由），混成一个布尔值会让
    // 客户端无法区分「模型换了」和「模板换了」，也说不清到底降级了什么。
    const degraded: MetaEvent = {
      type: 'meta',
      provider: 'deepseek',
      model: 'deepseek-chat',
      route: { source: 'fallback', degraded: true, degradedReason: 'fallback-used' },
    }
    const fallback: MetaEvent = { ...degraded, route: { source: 'settings' }, templateFallback: true }

    expect(degraded.route.degraded).toBe(true)
    expect(degraded.route.degradedReason).toBe('fallback-used')
    expect(degraded.templateFallback).toBeUndefined()
    expect(fallback.templateFallback).toBe(true)
    expect(fallback.route.degraded).toBeUndefined()
  })

  it('五类事件都有可判别的 type', () => {
    const types: ServerEventType[] = ['ready', 'meta', 'delta', 'done', 'error']
    expect(new Set(types).size).toBe(5)
  })
})

describe('错误码契约', () => {
  it('只有码与状态，没有文案字段：文案归界面层', () => {
    for (const spec of Object.values(ERROR_CODES)) {
      expect(Object.keys(spec)).toEqual(['status'])
    }
  })
})

describe('文档生成源与契约同源', () => {
  it('每个配置键都有设置页文案与释义，否则生成文档会缺列', () => {
    expect(Object.keys(CONFIG_META).toSorted()).toEqual(Object.keys(CONFIG_DEFAULTS).toSorted())
    for (const meta of Object.values(CONFIG_META)) {
      expect(meta.label.length).toBeGreaterThan(0)
      expect(meta.hint.length).toBeGreaterThan(0)
    }
  })

  it('每条路由都有方法、请求体与响应体描述', () => {
    expect(Object.keys(ROUTE_META).toSorted()).toEqual(Object.keys(ROUTES).toSorted())
    for (const meta of Object.values(ROUTE_META)) {
      expect(['GET', 'POST']).toContain(meta.method)
      expect(meta.summary.length).toBeGreaterThan(0)
    }
  })

  it('事件字段表覆盖五类事件，且文档不会漏掉新事件', () => {
    expect(Object.keys(EVENT_FIELDS).toSorted()).toEqual(
      ['ready', 'meta', 'delta', 'done', 'error'].toSorted(),
    )
    // ready 只有 type；其余事件至少一个载荷字段。
    expect(EVENT_FIELDS.ready).toEqual([])
    for (const type of ['meta', 'delta', 'done', 'error'] as const) {
      expect(EVENT_FIELDS[type].length).toBeGreaterThan(0)
    }
  })
})
