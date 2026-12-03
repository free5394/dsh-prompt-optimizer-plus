/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 引擎门面（规格 0002 §3.2）：把目录、装配、上下文、路由、调用与归一化串成一条流。
 *
 * 本层只做接线与配置读取，不自己判定业务语义：
 * - 每次 `optimizeStream` 重新读配置（AC-0002-29：两次调用之间改设置立即生效）；
 * - 不抛异常，失败一律以 `ErrorEvent` 终止（§3.2）；
 * - 不产出 `ReadyEvent`（0003 的传输层在首帧产出）。
 */

import type { Config } from '../../../contracts/config'
import { assemble } from './assemble'
import { catalog as defaultCatalog, type Catalog, type TemplateLang } from './catalog'
import { collectContext, createSessionReader, type DeriveMessagesSession } from './context'
import { EMPTY_CONTEXT } from './context-types'
import { invokeOptimization, type EngineEvent, type LlmCall, type LlmChunk } from './invoke'
import {
  computeMaxTokens,
  planRoute,
  resolveReasoningEffort,
  routeInfo,
  type ModelCatalog,
  type SessionModel,
} from './route'

/** 宿主面：只需要这三块能力，避免引擎 import 任何 DSH 内部模块。 */
export interface EngineHost {
  readonly llm: { stream(options: LlmCall): AsyncIterable<LlmChunk> }
  readonly models: ModelCatalog
  /** 按请求的 sessionId 解析会话当前模型；不可读时返回 null（规格 0002 §3.2）。 */
  readonly sessionModel?: (sessionId: string | undefined) => SessionModel | null
}

/** 引擎依赖。`readConfig` 每次调用现读，禁止构造期缓存。 */
export interface EngineDeps {
  readonly ctx: EngineHost
  readonly readConfig: () => Config
  /** 模板语言（0005 规定由 uiLocale 派生）；缺省中文。 */
  readonly readTemplateLanguage?: () => TemplateLang
  /** 按请求的 sessionId 取会话；不可读时返回 undefined，上下文收集走 unavailable 降级。 */
  readonly readSession?: (sessionId: string | undefined) => DeriveMessagesSession | undefined
  /** 诊断日志；默认不进日志正文（AC-0002-28）。 */
  readonly log?: (message: string) => void
  readonly templates?: Catalog
}

/** 引擎事件别名（路由层消费；`ReadyEvent` 由传输层产出）。 */
export type { EngineEvent } from './invoke'

export interface Engine {
  listTemplates(): ReturnType<Catalog['listTemplates']>
  optimizeStream(
    req: { draft: string; templateId?: string; sessionId?: string },
    signal: AbortSignal,
  ): AsyncIterable<EngineEvent>
}

/** 按 `Mode` 属性选择模板家族；`mode` 已由设置页固化，这里只读不判。 */
const MODE_OF: Readonly<Record<Config['mode'], 'system' | 'user'>> = {
  system: 'system',
  user: 'user',
}

export function createEngine(deps: EngineDeps): Engine {
  const templates = deps.templates ?? defaultCatalog
  const log = deps.log ?? (() => {})

  return {
    listTemplates: () => templates.listTemplates(),

    async *optimizeStream(req, signal) {
      const config = deps.readConfig()
      const lang = deps.readTemplateLanguage?.() ?? 'zh'

      const plan = planRoute({
        settings: {
          useCustomModel: config.useCustomModel,
          provider: config.provider,
          model: config.model,
          fallbackProvider: config.fallbackProvider,
          fallbackModel: config.fallbackModel,
        },
        catalog: deps.ctx.models,
      })

      if (plan.candidates.length === 0) {
        if (plan.degraded && plan.degradedReason !== null) {
          log(`路由降级：${plan.degradedReason}`)
        }
        yield { type: 'error', code: 'E_NO_ROUTE', message: '没有可用的模型路由' }
        return
      }

      const reader = deps.readSession
        ? createSessionReader(deps.readSession(req.sessionId))
        : undefined
      const primary = plan.candidates[0]!
      const slice = collectContext({
        enabled: config.includeContext,
        routeProvider: primary.provider,
        draft: req.draft,
        reader,
        log,
      })

      const assembly = assemble(
        {
          draft: req.draft,
          mode: MODE_OF[config.mode],
          templateId: req.templateId ?? config.templateId,
          lang,
          context: slice,
        },
        templates,
      )

      const inputChars = assembly.messages.reduce((sum, m) => sum + m.content.length, 0)
      const maxTokens = computeMaxTokens(
        inputChars,
        deps.ctx.models.contextWindow(primary.provider, primary.model),
        config.autoMaxTokens,
        config.maxTokens,
      )

      const reasoningEffort =
        resolveReasoningEffort(
          config.reasoningEffort,
          deps.ctx.models,
          deps.ctx.sessionModel?.(req.sessionId) ?? null,
          primary.provider,
          primary.model,
        ) ?? undefined

      log(`调用：provider=${primary.provider} model=${primary.model} 输入 ${inputChars} 字符`)

      yield* invokeOptimization(
        { stream: (call) => deps.ctx.llm.stream(call) },
        {
          candidates: plan.candidates,
          messages: assembly.messages,
          route: routeInfo(plan, primary),
          temperature: config.temperature,
          maxTokens,
          reasoningEffort,
          timeoutMs: config.timeoutSeconds * 1_000,
          signal,
        },
      )
    },
  }
}

/** 空上下文占位，供 0003 在传输层直接引用，避免各处 new 一个同形状对象。 */
export { EMPTY_CONTEXT }