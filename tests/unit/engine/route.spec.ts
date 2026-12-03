/**
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it } from 'vitest'
import type {
  ModelCatalog,
  ModelPair,
  RouteCandidate,
  RoutePlan,
  RouteSettings,
  SessionModel,
} from '../../../src/host/engine/route'
import {
  computeMaxTokens,
  nextFallback,
  planRoute,
  resolveReasoningEffort,
  routeInfo,
} from '../../../src/host/engine/route'

const HOST_PAIR: ModelPair = { provider: 'host', model: 'host-model' }

interface CatalogOptions {
  readonly defaultRoute?: ModelPair | null
  readonly unavailable?: readonly string[]
  readonly nonText?: readonly string[]
  readonly windows?: Readonly<Record<string, number | null>>
  readonly efforts?: Readonly<Record<string, readonly string[]>>
}

function pairKey(provider: string, model: string): string {
  return `${provider}/${model}`
}

function catalogOf(options: CatalogOptions = {}): ModelCatalog {
  const unavailable = new Set(options.unavailable ?? [])
  const nonText = new Set(options.nonText ?? [])
  return {
    defaultRoute: () => options.defaultRoute ?? null,
    isAvailable: (provider, model) => !unavailable.has(pairKey(provider, model)),
    isTextModel: (provider, model) => !nonText.has(pairKey(provider, model)),
    contextWindow: (provider, model) => options.windows?.[pairKey(provider, model)] ?? null,
    reasoningEfforts: (provider, model) => options.efforts?.[pairKey(provider, model)] ?? [],
  }
}

function settingsOf(overrides: Partial<RouteSettings> = {}): RouteSettings {
  return {
    useCustomModel: false,
    provider: '',
    model: '',
    fallbackProvider: '',
    fallbackModel: '',
    ...overrides,
  }
}

function sessionOf(current: ModelPair | null, effort: string | null): SessionModel {
  return { current: () => current, reasoningEffort: () => effort }
}

function candidateAt(plan: RoutePlan, index: number): RouteCandidate {
  const candidate = plan.candidates[index]
  if (candidate === undefined) throw new Error(`缺少候选 ${index}`)
  return candidate
}

describe('AC-0002-13 设置级独立模型对', () => {
  it('启用且可用时优先作为设置级候选', () => {
    const plan = planRoute({
      settings: settingsOf({ useCustomModel: true, provider: 'custom', model: 'model-a' }),
      catalog: catalogOf({ defaultRoute: HOST_PAIR }),
    })
    expect(plan.candidates).toEqual([{ provider: 'custom', model: 'model-a', source: 'settings' }])
    expect(plan.degraded).toBe(false)
    expect(plan.degradedReason).toBeNull()
    expect(plan.omittedParams).toEqual([])
  })

  it('设置级候选在前、回退对在后', () => {
    const plan = planRoute({
      settings: settingsOf({
        useCustomModel: true,
        provider: 'custom',
        model: 'model-a',
        fallbackProvider: 'backup',
        fallbackModel: 'model-b',
      }),
      catalog: catalogOf({ defaultRoute: HOST_PAIR }),
    })
    expect(plan.candidates.map((item) => item.source)).toEqual(['settings', 'fallback'])
    expect(candidateAt(plan, 1)).toEqual({
      provider: 'backup',
      model: 'model-b',
      source: 'fallback',
    })
  })

  it('omitTemperature 只产生 temperature 这一项', () => {
    const plan = planRoute({
      settings: settingsOf({ useCustomModel: true, provider: 'custom', model: 'model-a' }),
      catalog: catalogOf({ defaultRoute: HOST_PAIR }),
      omitTemperature: true,
    })
    expect(plan.omittedParams).toEqual(['temperature'])
  })
})

describe('AC-0002-14 宿主默认模型', () => {
  it('未启用设置级时使用宿主默认', () => {
    const plan = planRoute({
      settings: settingsOf({ provider: 'custom', model: 'model-a' }),
      catalog: catalogOf({ defaultRoute: HOST_PAIR }),
    })
    expect(plan.candidates).toEqual([{ provider: 'host', model: 'host-model', source: 'default' }])
    expect(plan.degraded).toBe(false)
    expect(plan.degradedReason).toBeNull()
  })

  it('启用设置级但两栏都为空时回落到宿主默认且不算降级', () => {
    const plan = planRoute({
      settings: settingsOf({ useCustomModel: true }),
      catalog: catalogOf({ defaultRoute: HOST_PAIR }),
    })
    expect(candidateAt(plan, 0).source).toBe('default')
    expect(plan.degraded).toBe(false)
  })

  it('宿主默认缺失时产出空候选并标记降级', () => {
    const plan = planRoute({
      settings: settingsOf({ useCustomModel: true, provider: 'custom', model: 'model-a' }),
      catalog: catalogOf({ defaultRoute: null, unavailable: ['custom/model-a'] }),
    })
    expect(plan.candidates).toEqual([])
    expect(plan.degraded).toBe(true)
    expect(plan.degradedReason).toBe('settings-model-unavailable')
  })

  it('宿主默认模型对不完整时视为不可用', () => {
    const plan = planRoute({
      settings: settingsOf(),
      catalog: catalogOf({ defaultRoute: { provider: '', model: '' } }),
    })
    expect(plan.candidates).toHaveLength(0)
    expect(plan.degraded).toBe(true)
  })

  it('宿主默认路径同样追加回退对', () => {
    const plan = planRoute({
      settings: settingsOf({ fallbackProvider: 'backup', fallbackModel: 'model-b' }),
      catalog: catalogOf({ defaultRoute: HOST_PAIR }),
    })
    expect(plan.candidates.map((item) => item.source)).toEqual(['default', 'fallback'])
  })
})

describe('AC-0002-15 半对与不可用降级', () => {
  it('只有 provider 的半对配置视为不可用并继续回退', () => {
    const plan = planRoute({
      settings: settingsOf({ useCustomModel: true, provider: 'custom' }),
      catalog: catalogOf({ defaultRoute: HOST_PAIR }),
    })
    expect(plan.candidates).toEqual([{ provider: 'host', model: 'host-model', source: 'default' }])
    expect(plan.degraded).toBe(true)
    expect(plan.degradedReason).toBe('settings-model-unavailable')
  })

  it('只有 model 的半对配置同样视为不可用', () => {
    const plan = planRoute({
      settings: settingsOf({ useCustomModel: true, model: 'model-a' }),
      catalog: catalogOf({ defaultRoute: HOST_PAIR }),
    })
    expect(candidateAt(plan, 0).source).toBe('default')
    expect(plan.degradedReason).toBe('settings-model-unavailable')
  })

  it('设置级模型不可用时跳过并标注原因', () => {
    const plan = planRoute({
      settings: settingsOf({ useCustomModel: true, provider: 'custom', model: 'model-a' }),
      catalog: catalogOf({
        defaultRoute: HOST_PAIR,
        unavailable: ['custom/model-a'],
      }),
    })
    expect(candidateAt(plan, 0).source).toBe('default')
    expect(plan.degraded).toBe(true)
    expect(plan.degradedReason).toBe('settings-model-unavailable')
  })

  it('两级都不可用时 candidates 为空，调用方据此映射 E_NO_ROUTE', () => {
    const plan = planRoute({
      settings: settingsOf({ useCustomModel: true, provider: 'custom', model: 'model-a' }),
      catalog: catalogOf({
        defaultRoute: HOST_PAIR,
        unavailable: ['custom/model-a', 'host/host-model'],
      }),
    })
    expect(plan.candidates).toHaveLength(0)
    expect(plan.degraded).toBe(true)
    expect(plan.degradedReason).not.toBeNull()
  })

  it('完全没有配置时候选为空', () => {
    const plan = planRoute({
      settings: settingsOf(),
      catalog: catalogOf({ defaultRoute: null }),
    })
    expect(plan.candidates).toHaveLength(0)
    expect(plan.degraded).toBe(true)
  })

  it('回退对半对或不可用时不进入候选', () => {
    const half = planRoute({
      settings: settingsOf({
        useCustomModel: true,
        provider: 'custom',
        model: 'model-a',
        fallbackProvider: 'backup',
      }),
      catalog: catalogOf({ defaultRoute: HOST_PAIR }),
    })
    expect(half.candidates).toHaveLength(1)

    const unavailable = planRoute({
      settings: settingsOf({
        useCustomModel: true,
        provider: 'custom',
        model: 'model-a',
        fallbackProvider: 'backup',
        fallbackModel: 'model-b',
      }),
      catalog: catalogOf({
        defaultRoute: HOST_PAIR,
        unavailable: ['backup/model-b'],
      }),
    })
    expect(unavailable.candidates.map((item) => item.source)).toEqual(['settings'])
  })
})

describe('AC-0002-16 非文本模型', () => {
  it('设置级非文本模型被跳过并标注 non-text-model', () => {
    const plan = planRoute({
      settings: settingsOf({ useCustomModel: true, provider: 'image', model: 'vision' }),
      catalog: catalogOf({ defaultRoute: HOST_PAIR, nonText: ['image/vision'] }),
    })
    expect(candidateAt(plan, 0).source).toBe('default')
    expect(plan.degraded).toBe(true)
    expect(plan.degradedReason).toBe('non-text-model')
  })

  it('宿主默认非文本且无其他候选时产出空候选', () => {
    const plan = planRoute({
      settings: settingsOf(),
      catalog: catalogOf({ defaultRoute: HOST_PAIR, nonText: ['host/host-model'] }),
    })
    expect(plan.candidates).toHaveLength(0)
    expect(plan.degradedReason).toBe('non-text-model')
  })

  it('能力字段缺失视为未知并允许尝试', () => {
    // 假目录的 isTextModel 默认返回 true，代表 inputModalities 缺失的宿主模型。
    const plan = planRoute({
      settings: settingsOf(),
      catalog: catalogOf({ defaultRoute: HOST_PAIR }),
    })
    expect(candidateAt(plan, 0)).toEqual({
      provider: 'host',
      model: 'host-model',
      source: 'default',
    })
  })

  it('回退对非文本时跳过但不影响主候选', () => {
    const plan = planRoute({
      settings: settingsOf({
        useCustomModel: true,
        provider: 'custom',
        model: 'model-a',
        fallbackProvider: 'image',
        fallbackModel: 'vision',
      }),
      catalog: catalogOf({ defaultRoute: HOST_PAIR, nonText: ['image/vision'] }),
    })
    expect(plan.candidates.map((item) => item.source)).toEqual(['settings'])
    expect(plan.degraded).toBe(false)
  })
})

describe('AC-0002-17 零正文回退一次', () => {
  const settings = settingsOf({
    useCustomModel: true,
    provider: 'custom',
    model: 'model-a',
    fallbackProvider: 'backup',
    fallbackModel: 'model-b',
  })
  const plan = planRoute({ settings, catalog: catalogOf({ defaultRoute: HOST_PAIR }) })
  const primary = candidateAt(plan, 0)
  const fallback = candidateAt(plan, 1)

  it('仅 empty（零正文）返回 fallback 候选', () => {
    expect(nextFallback(plan, primary, 'empty')).toEqual(fallback)
  })

  it('已产出正文不触发回退', () => {
    expect(nextFallback(plan, primary, 'text')).toBeNull()
  })

  it('鉴权、限流、5xx、超时、tool-call 等失败不触发回退', () => {
    expect(nextFallback(plan, primary, 'failed')).toBeNull()
  })

  it('回退候选已使用时不再回退', () => {
    expect(nextFallback(plan, fallback, 'empty')).toBeNull()
  })

  it('没有回退对时不回退', () => {
    const onlyPrimary = planRoute({
      settings: settingsOf({ useCustomModel: true, provider: 'custom', model: 'model-a' }),
      catalog: catalogOf({ defaultRoute: HOST_PAIR }),
    })
    expect(nextFallback(onlyPrimary, candidateAt(onlyPrimary, 0), 'empty')).toBeNull()
  })

  it('回退生效时 meta.route 标记 fallback-used', () => {
    expect(routeInfo(plan, fallback)).toEqual({
      source: 'fallback',
      degraded: true,
      degradedReason: 'fallback-used',
    })
  })

  it('主路由正常时 meta.route 不带 degraded 字段', () => {
    expect(routeInfo(plan, primary)).toEqual({ source: 'settings' })
  })

  it('设置级降级后使用默认模型时 meta.route 携带原因', () => {
    const degradedPlan = planRoute({
      settings: settingsOf({ useCustomModel: true, provider: 'custom' }),
      catalog: catalogOf({ defaultRoute: HOST_PAIR }),
    })
    expect(routeInfo(degradedPlan, candidateAt(degradedPlan, 0))).toEqual({
      source: 'default',
      degraded: true,
      degradedReason: 'settings-model-unavailable',
    })
  })

  it('omittedParams 随 meta.route 下发', () => {
    const omittedPlan = planRoute({
      settings,
      catalog: catalogOf({ defaultRoute: HOST_PAIR }),
      omitTemperature: true,
    })
    expect(routeInfo(omittedPlan, candidateAt(omittedPlan, 0))).toEqual({
      source: 'settings',
      omittedParams: ['temperature'],
    })
  })
})

describe('AC-0002-18 推理档', () => {
  it('lowest 取模型支持的最低档', () => {
    const catalog = catalogOf({ efforts: { 'host/host-model': ['low', 'medium', 'high'] } })
    expect(resolveReasoningEffort('lowest', catalog, null, 'host', 'host-model')).toBe('low')
  })

  it('session 档可读且模型支持时使用会话档', () => {
    const catalog = catalogOf({ efforts: { 'host/host-model': ['low', 'high'] } })
    const session = sessionOf(HOST_PAIR, 'high')
    expect(resolveReasoningEffort('session', catalog, session, 'host', 'host-model')).toBe('high')
  })

  it('session 不可读时回落 lowest', () => {
    const catalog = catalogOf({ efforts: { 'host/host-model': ['low', 'high'] } })
    expect(resolveReasoningEffort('session', catalog, null, 'host', 'host-model')).toBe('low')
  })

  it('会话档不被模型支持时回落 lowest', () => {
    const catalog = catalogOf({ efforts: { 'host/host-model': ['low', 'high'] } })
    const session = sessionOf(HOST_PAIR, 'extreme')
    expect(resolveReasoningEffort('session', catalog, session, 'host', 'host-model')).toBe('low')
  })

  it('会话当前模型与路由候选不一致时回落 lowest', () => {
    const catalog = catalogOf({ efforts: { 'host/host-model': ['low', 'high'] } })
    const session = sessionOf({ provider: 'other', model: 'other-model' }, 'high')
    expect(resolveReasoningEffort('session', catalog, session, 'host', 'host-model')).toBe('low')
  })

  it('模型不支持推理时不传该参数', () => {
    expect(resolveReasoningEffort('lowest', catalogOf(), null, 'host', 'host-model')).toBeNull()
  })
})

describe('AC-0002-19 maxTokens 预算', () => {
  it('40k 输入按公式得到 24096', () => {
    expect(computeMaxTokens(40_000, 128_000, true, 8192)).toBe(24_096)
  })

  it('200k 输入封顶 32768', () => {
    expect(computeMaxTokens(200_000, 128_000, true, 8192)).toBe(32_768)
  })

  it('窗口未知时使用配置值', () => {
    expect(computeMaxTokens(200_000, null, true, 8192)).toBe(8192)
  })

  it('autoMaxTokens 关闭时使用配置值', () => {
    expect(computeMaxTokens(200_000, 128_000, false, 8192)).toBe(8192)
  })

  it('窗口上限低于 32768 时取窗口的一半', () => {
    expect(computeMaxTokens(40_000, 40_000, true, 8192)).toBe(20_000)
  })

  it('极小输入仍保底 4096', () => {
    expect(computeMaxTokens(0, 128_000, true, 8192)).toBe(4096)
    expect(computeMaxTokens(-10, 128_000, true, 8192)).toBe(4096)
  })
})
