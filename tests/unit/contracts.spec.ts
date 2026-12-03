/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 契约源的结构测试：契约一旦漂移，这里先红。
 * 断言只覆盖「形状与边界」，不覆盖业务语义（那属 0002 / 0003 的验收）。
 */
import { describe, expect, it } from 'vitest'

import { CONFIG_DEFAULTS, CONFIG_RANGES } from '../../contracts/config'
import { ERROR_CODES } from '../../contracts/error-codes'
import { ROUTES } from '../../contracts/routes'

const PRD_CONFIG_KEYS = [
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
  it('覆盖 PRD §10 的 14 条，命名统一 E_ 前缀', () => {
    const codes = Object.keys(ERROR_CODES)
    expect(codes).toHaveLength(14)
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
  it('键集合与 PRD §7 的十六键完全一致', () => {
    expect(Object.keys(CONFIG_DEFAULTS).toSorted()).toEqual(PRD_CONFIG_KEYS.toSorted())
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
