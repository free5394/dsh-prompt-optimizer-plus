/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 宿主半区入口（规格 0002 §3.2、规格 0003 §3、规格 0005 §3.1）。
 *
 * 这里是引擎/路由与 DSH 运行时之间唯一的接线点：
 * - 宿主服务全部经 `ctx.get(name)` 懒读，并收窄成本文件内的窄接口 —— 本文件不 import
 *   任何 DSH 内部包，唯一硬依赖是 `llm`（ADR-0002）；
 * - 配置用 schemastery 声明、逐字段 `.volatile()`；`readConfig()` 每次现读 cell，
 *   禁止构造期缓存（规格 0005 §3.1，AC-0005-04）；
 * - `ctx.llm.resolveModelInfo()` 是异步的，先预取成缓存，`ModelCatalog` 才能同步回答
 *   能力问题（规格 0002 §8 v4）。
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  CONFIG_DEFAULTS,
  CONFIG_META,
  CONFIG_RANGES,
  type Config as Settings,
  type OutputLanguage,
  type ReasoningEffortSetting,
  type TemplateMode,
} from '../../contracts/config'
import { createEngine } from './engine'
import type { LlmCall, LlmChunk, LlmUsage } from './engine/invoke'
import type { ModelCatalog, ModelPair, SessionModel } from './engine/route'
import { createRoutes, registerRoutes, type RouteCarrier } from './routes'
import type { ConnectionGate } from './trust'

// ---------------------------------------------------------------------------
// 配置：schemastery 声明 + 逐字段 volatile cell
// ---------------------------------------------------------------------------

/**
 * 与 `@deepseek-ai/cosmokit` 的 `Volatile<T>` 同构的最小读取面。
 * 本仓库不直接依赖 cosmokit，用结构类型即可让宿主传入的 cell 通过。
 */
export interface ConfigCell<T> {
  get(): T
}

/**
 * 宿主收到的配置形状：每个字段是一个可热更新的 cell（十六键与
 * `CONFIG_DEFAULTS` 一一对应）。逻辑值由 `readConfig()` 每次现取。
 */
export interface Config {
  mode: ConfigCell<string>
  templateId: ConfigCell<string>
  outputLanguage: ConfigCell<string>
  useCustomModel: ConfigCell<boolean>
  provider: ConfigCell<string>
  model: ConfigCell<string>
  fallbackProvider: ConfigCell<string>
  fallbackModel: ConfigCell<string>
  includeContext: ConfigCell<boolean>
  temperature: ConfigCell<number>
  maxTokens: ConfigCell<number>
  autoMaxTokens: ConfigCell<boolean>
  timeoutSeconds: ConfigCell<number>
  reasoningEffort: ConfigCell<string>
  shortcutEnabled: ConfigCell<boolean>
  debugLog: ConfigCell<boolean>
}

/**
 * 设置页与宿主共用的 16 键 schema（规格 0005 §3.1）：
 * 每字段 `.default(CONFIG_DEFAULTS[k])`、数值 `.min/.max(CONFIG_RANGES[k])`、
 * 末位 `.volatile()`；枚举一律声明为宽松 `string`，非法值由 `readConfig()` 归一化。
 */
export const Config = z.object({
  mode: z
    .string()
    .default(CONFIG_DEFAULTS.mode)
    .description(CONFIG_META.mode.hint)
    .volatile(),
  templateId: z
    .string()
    .default(CONFIG_DEFAULTS.templateId)
    .description(CONFIG_META.templateId.hint)
    .volatile(),
  outputLanguage: z
    .string()
    .default(CONFIG_DEFAULTS.outputLanguage)
    .description(CONFIG_META.outputLanguage.hint)
    .volatile(),
  useCustomModel: z
    .boolean()
    .default(CONFIG_DEFAULTS.useCustomModel)
    .description(CONFIG_META.useCustomModel.hint)
    .volatile(),
  provider: z
    .string()
    .default(CONFIG_DEFAULTS.provider)
    .description(CONFIG_META.provider.hint)
    .volatile(),
  model: z
    .string()
    .default(CONFIG_DEFAULTS.model)
    .description(CONFIG_META.model.hint)
    .volatile(),
  fallbackProvider: z
    .string()
    .default(CONFIG_DEFAULTS.fallbackProvider)
    .description(CONFIG_META.fallbackProvider.hint)
    .volatile(),
  fallbackModel: z
    .string()
    .default(CONFIG_DEFAULTS.fallbackModel)
    .description(CONFIG_META.fallbackModel.hint)
    .volatile(),
  includeContext: z
    .boolean()
    .default(CONFIG_DEFAULTS.includeContext)
    .description(CONFIG_META.includeContext.hint)
    .volatile(),
  temperature: z
    .number()
    .default(CONFIG_DEFAULTS.temperature)
    .min(CONFIG_RANGES.temperature.min)
    .max(CONFIG_RANGES.temperature.max)
    .description(CONFIG_META.temperature.hint)
    .volatile(),
  maxTokens: z
    .number()
    .default(CONFIG_DEFAULTS.maxTokens)
    .min(CONFIG_RANGES.maxTokens.min)
    .max(CONFIG_RANGES.maxTokens.max)
    .description(CONFIG_META.maxTokens.hint)
    .volatile(),
  autoMaxTokens: z
    .boolean()
    .default(CONFIG_DEFAULTS.autoMaxTokens)
    .description(CONFIG_META.autoMaxTokens.hint)
    .volatile(),
  timeoutSeconds: z
    .number()
    .default(CONFIG_DEFAULTS.timeoutSeconds)
    .min(CONFIG_RANGES.timeoutSeconds.min)
    .max(CONFIG_RANGES.timeoutSeconds.max)
    .description(CONFIG_META.timeoutSeconds.hint)
    .volatile(),
  reasoningEffort: z
    .string()
    .default(CONFIG_DEFAULTS.reasoningEffort)
    .description(CONFIG_META.reasoningEffort.hint)
    .volatile(),
  shortcutEnabled: z
    .boolean()
    .default(CONFIG_DEFAULTS.shortcutEnabled)
    .description(CONFIG_META.shortcutEnabled.hint)
    .volatile(),
  debugLog: z
    .boolean()
    .default(CONFIG_DEFAULTS.debugLog)
    .description(CONFIG_META.debugLog.hint)
    .volatile(),
})

const MODES: readonly TemplateMode[] = ['system', 'user']
const OUTPUT_LANGUAGES: readonly OutputLanguage[] = ['auto', 'zh', 'en']
const REASONING_EFFORTS: readonly ReasoningEffortSetting[] = ['lowest', 'session']

function oneOf<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

/**
 * 把 volatile cell 读成一次性逻辑值。每次调用都 `.get()`，因此设置改动对下一次
 * 请求立即生效（AC-0005-04）；非法枚举与越界数值回落到默认值（ADR-0002）。
 */
function cellText(cell: ConfigCell<string>, fallback: string): string {
  const value = cell.get()
  return typeof value === 'string' ? value : fallback
}

function cellNumber(
  cell: ConfigCell<number>,
  fallback: number,
  range: { readonly min: number; readonly max: number },
): number {
  const value = cell.get()
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return value < range.min || value > range.max ? fallback : value
}

function cellFlag(cell: ConfigCell<boolean>, fallback: boolean): boolean {
  const value = cell.get()
  return typeof value === 'boolean' ? value : fallback
}

function readConfig(config: Config): Settings {
  return {
    mode: oneOf(cellText(config.mode, CONFIG_DEFAULTS.mode), MODES, CONFIG_DEFAULTS.mode),
    templateId: cellText(config.templateId, CONFIG_DEFAULTS.templateId),
    outputLanguage: oneOf(
      cellText(config.outputLanguage, CONFIG_DEFAULTS.outputLanguage),
      OUTPUT_LANGUAGES,
      CONFIG_DEFAULTS.outputLanguage,
    ),
    useCustomModel: cellFlag(config.useCustomModel, CONFIG_DEFAULTS.useCustomModel),
    provider: cellText(config.provider, CONFIG_DEFAULTS.provider),
    model: cellText(config.model, CONFIG_DEFAULTS.model),
    fallbackProvider: cellText(config.fallbackProvider, CONFIG_DEFAULTS.fallbackProvider),
    fallbackModel: cellText(config.fallbackModel, CONFIG_DEFAULTS.fallbackModel),
    includeContext: cellFlag(config.includeContext, CONFIG_DEFAULTS.includeContext),
    temperature: cellNumber(config.temperature, CONFIG_DEFAULTS.temperature, CONFIG_RANGES.temperature),
    maxTokens: cellNumber(config.maxTokens, CONFIG_DEFAULTS.maxTokens, CONFIG_RANGES.maxTokens),
    autoMaxTokens: cellFlag(config.autoMaxTokens, CONFIG_DEFAULTS.autoMaxTokens),
    timeoutSeconds: cellNumber(
      config.timeoutSeconds,
      CONFIG_DEFAULTS.timeoutSeconds,
      CONFIG_RANGES.timeoutSeconds,
    ),
    reasoningEffort: oneOf(
      cellText(config.reasoningEffort, CONFIG_DEFAULTS.reasoningEffort),
      REASONING_EFFORTS,
      CONFIG_DEFAULTS.reasoningEffort,
    ),
    shortcutEnabled: cellFlag(config.shortcutEnabled, CONFIG_DEFAULTS.shortcutEnabled),
    debugLog: cellFlag(config.debugLog, CONFIG_DEFAULTS.debugLog),
  }
}

// ---------------------------------------------------------------------------
// 宿主窄接口（全部经 ctx.get 懒读，结构对齐 DSH 0.2.2-rc.5）
// ---------------------------------------------------------------------------

interface HostProviderInfo {
  readonly id: string
  readonly name: string
}

interface HostModelInfo {
  readonly provider: string
  readonly id: string
  readonly name: string
  /** 缺失表示未知、按可试处理；显式不含 `text` 才算非文本模型。 */
  readonly inputModalities?: readonly string[]
}

interface HostResolvedModelInfo extends HostModelInfo {
  readonly context?: { readonly contextWindow: number }
  readonly reasoning?: { readonly efforts: readonly { readonly id: string }[] }
}

interface HostTokenUsage {
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly cacheReadTokens?: number
  readonly cacheWriteTokens?: number
}

interface HostLlmFailure {
  readonly message?: string
  readonly code?: string
  readonly status?: number
}

type HostFinishReason =
  | { readonly kind: 'stop' }
  | { readonly kind: 'tool-calls' }
  | { readonly kind: 'max-tokens' }
  | { readonly kind: 'aborted'; readonly failure?: HostLlmFailure }
  | { readonly kind: 'error'; readonly failure?: HostLlmFailure }

interface HostStreamChunk {
  readonly type: string
  readonly text?: string
  readonly usage?: HostTokenUsage
  readonly reason?: HostFinishReason
}

interface HostRequestUserInput {
  readonly role: 'user'
  readonly content: readonly { readonly type: 'text'; readonly text: string }[]
}

interface HostGenerateOptions {
  readonly provider: string
  readonly model: string
  readonly messages: readonly HostRequestUserInput[]
  readonly system?: string
  readonly temperature?: number
  readonly maxTokens?: number
  readonly reasoningEffort?: string
  readonly signal: AbortSignal
}

/** `ctx.llm` 的最小面（LlmRuntime 的子集）。 */
interface HostLlm {
  listProviders(): readonly HostProviderInfo[]
  listModels(provider: string): Promise<readonly HostModelInfo[]>
  resolveModelInfo(provider: string, model: string, signal?: AbortSignal): Promise<HostResolvedModelInfo>
  stream(options: HostGenerateOptions): AsyncIterable<HostStreamChunk>
}

interface HostModelSelection {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

interface HostDefaultModel {
  currentSelection(): HostModelSelection
}

interface HostAgent {
  readonly model: {
    current(): HostModelSelection | undefined
  }
}

interface HostAgentRegistry {
  get(sessionId: string): HostAgent | undefined
}

interface HostSession {
  deriveMessages(): readonly unknown[]
}

interface HostSessionStore {
  get(sessionId: string): HostSession | undefined
}

interface HostConnection {
  requestRejection(request: {
    readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>
  }): 401 | 403 | undefined
}

// ---------------------------------------------------------------------------
// 模型能力缓存：异步预取，同步回答
// ---------------------------------------------------------------------------

interface ModelCapability {
  readonly text: boolean
  readonly contextWindow: number | null
  readonly efforts: readonly string[]
}

const UNKNOWN_CAPABILITY: ModelCapability = { text: true, contextWindow: null, efforts: [] }

function pairKey(provider: string, model: string): string {
  return `${provider}\u0000${model}`
}

function capabilityOf(info: HostResolvedModelInfo): ModelCapability {
  const window = info.context?.contextWindow
  const modalities = info.inputModalities
  return {
    text: modalities === undefined ? true : modalities.includes('text'),
    contextWindow: typeof window === 'number' && Number.isFinite(window) ? window : null,
    efforts: info.reasoning?.efforts.map((effort) => effort.id) ?? [],
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 把 `ctx.llm` 的异步模型元数据预取成 `ModelCatalog` 的同步回答面。
 *
 * 缓存未热时一律按「未知 = 可试」回答（乐观），避免宿主清单还没就绪就把请求判成
 * 无路由；缓存热了以后，清单里没有的 provider/model 才算不可用。
 */
class ModelCache implements ModelCatalog {
  readonly #llm: HostLlm
  readonly #readDefault: () => ModelPair | null
  readonly #warn: (line: string) => void
  #entries: ReadonlyMap<string, ModelCapability> = new Map()
  #refreshing: Promise<void> | null = null
  #warm = false

  constructor(llm: HostLlm, readDefault: () => ModelPair | null, warn: (line: string) => void) {
    this.#llm = llm
    this.#readDefault = readDefault
    this.#warn = warn
  }

  defaultRoute(): ModelPair | null {
    return this.#readDefault()
  }

  isAvailable(provider: string, model: string): boolean {
    if (this.#entries.has(pairKey(provider, model))) return true
    if (this.#warm) return false
    this.warmUp()
    return true
  }

  isTextModel(provider: string, model: string): boolean {
    return this.#capability(provider, model).text
  }

  contextWindow(provider: string, model: string): number | null {
    return this.#capability(provider, model).contextWindow
  }

  reasoningEfforts(provider: string, model: string): readonly string[] {
    return this.#capability(provider, model).efforts
  }

  /** 幂等触发一次预取；失败只告警，缓存保持未知态。 */
  warmUp(): void {
    if (this.#refreshing !== null) return
    this.#refreshing = this.#refresh().finally(() => {
      this.#refreshing = null
    })
  }

  async #refresh(): Promise<void> {
    let providers: readonly HostProviderInfo[]
    try {
      providers = this.#llm.listProviders()
    } catch (error) {
      this.#warn(`模型清单读取失败：${describe(error)}`)
      return
    }

    const next = new Map<string, ModelCapability>()
    let resolved = 0
    for (const provider of providers) {
      let models: readonly HostModelInfo[]
      try {
        models = await this.#llm.listModels(provider.id)
      } catch (error) {
        this.#warn(`provider ${provider.id} 的模型清单读取失败：${describe(error)}`)
        continue
      }
      const entries = await Promise.all(
        models.map(async (model): Promise<readonly [string, ModelCapability]> => {
          try {
            const info = await this.#llm.resolveModelInfo(provider.id, model.id)
            resolved += 1
            return [pairKey(provider.id, model.id), capabilityOf(info)] as const
          } catch {
            return [pairKey(provider.id, model.id), UNKNOWN_CAPABILITY] as const
          }
        }),
      )
      for (const [key, capability] of entries) next.set(key, capability)
    }

    if (resolved === 0) return
    this.#entries = next
    this.#warm = true
  }

  #capability(provider: string, model: string): ModelCapability {
    const known = this.#entries.get(pairKey(provider, model))
    if (known !== undefined) return known
    this.warmUp()
    return UNKNOWN_CAPABILITY
  }
}

// ---------------------------------------------------------------------------
// 消息与流映射：引擎的 RequestMessage / LlmChunk ↔ 宿主的 GenerateOptions / StreamChunk
// ---------------------------------------------------------------------------

/**
 * 引擎的 `role:'system'` 折成 `GenerateOptions.system`（多条按空行拼接），
 * `role:'user'` 折成 `RequestUserInput`（`source` 缺省，避免 import 宿主的消息工厂）。
 */
function toGenerateOptions(call: LlmCall): HostGenerateOptions {
  const system: string[] = []
  const messages: HostRequestUserInput[] = []
  for (const message of call.messages) {
    if (message.role === 'system') {
      system.push(message.content)
      continue
    }
    messages.push({ role: 'user', content: [{ type: 'text', text: message.content }] })
  }
  return {
    provider: call.provider,
    model: call.model,
    messages,
    ...(system.length === 0 ? {} : { system: system.join('\n\n') }),
    ...(call.temperature === undefined ? {} : { temperature: call.temperature }),
    ...(call.maxTokens === undefined ? {} : { maxTokens: call.maxTokens }),
    ...(call.reasoningEffort === undefined ? {} : { reasoningEffort: call.reasoningEffort }),
    signal: call.signal,
  }
}

/**
 * `TokenUsage` 的三段输入互不相交：`inputTokens` 只含未缓存输入，
 * 计费输入 = input + cacheRead + cacheWrite（规格 0002 §3.6）。
 */
function toUsage(usage: HostTokenUsage): LlmUsage {
  const promptTokens =
    (usage.inputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
  return {
    ...(promptTokens > 0 ? { promptTokens } : {}),
    ...(typeof usage.outputTokens === 'number' ? { completionTokens: usage.outputTokens } : {}),
  }
}

function upstreamError(failure: HostLlmFailure | undefined, name = 'UpstreamError'): Error {
  const error = new Error(failure?.message ?? '模型调用失败') as Error & {
    status?: number
    code?: string
  }
  error.name = name
  if (typeof failure?.status === 'number') error.status = failure.status
  if (typeof failure?.code === 'string') error.code = failure.code
  return error
}

/** `FinishReason.kind` 是 `'tool-calls'`（带 s），引擎消费的是 `'tool_call'`。 */
function finishChunk(reason: HostFinishReason | undefined): LlmChunk {
  if (reason === undefined) return { type: 'finish', reason: 'stop' }
  switch (reason.kind) {
    case 'stop':
      return { type: 'finish', reason: 'stop' }
    case 'tool-calls':
      return { type: 'finish', reason: 'tool_call' }
    case 'max-tokens':
      return { type: 'finish', reason: 'max_tokens' }
    case 'error':
      throw upstreamError(reason.failure)
    case 'aborted':
      // 调用方取消由 invoke.ts 依 signal 判定；这里抛可分类的上游中止。
      throw upstreamError(reason.failure, 'UpstreamAborted')
    default:
      return { type: 'finish', reason: 'stop' }
  }
}

async function* bridgeStream(llm: HostLlm, call: LlmCall): AsyncIterable<LlmChunk> {
  for await (const chunk of llm.stream(toGenerateOptions(call))) {
    switch (chunk.type) {
      case 'text-delta':
        if (typeof chunk.text === 'string' && chunk.text.length > 0) {
          yield { type: 'text-delta', text: chunk.text }
        }
        break
      case 'tool-call-delta':
        yield { type: 'tool-call' }
        break
      case 'usage': {
        if (chunk.usage === undefined) break
        const usage = toUsage(chunk.usage)
        if (usage.promptTokens !== undefined || usage.completionTokens !== undefined) {
          yield { type: 'usage', usage }
        }
        break
      }
      case 'finish':
        yield finishChunk(chunk.reason)
        break
      default:
        break
    }
  }
}

// ---------------------------------------------------------------------------
// 会话、默认模型与信任
// ---------------------------------------------------------------------------

function readDefaultPair(service: HostDefaultModel | undefined): ModelPair | null {
  if (service === undefined) return null
  let selection: HostModelSelection | undefined
  try {
    selection = service.currentSelection()
  } catch {
    return null
  }
  if (selection === undefined) return null
  if (typeof selection.provider !== 'string' || selection.provider === '') return null
  if (typeof selection.model !== 'string' || selection.model === '') return null
  return { provider: selection.provider, model: selection.model }
}

function sessionModelOf(
  agents: HostAgentRegistry | undefined,
  sessionId: string | undefined,
): SessionModel | null {
  if (agents === undefined || sessionId === undefined || sessionId === '') return null
  const agent = agents.get(sessionId)
  if (agent === undefined) return null
  return {
    current: () => {
      const selection = agent.model.current()
      if (selection === undefined) return null
      return { provider: selection.provider, model: selection.model }
    },
    reasoningEffort: () => {
      const selection = agent.model.current()
      return selection?.reasoningEffort ?? null
    },
  }
}

function sessionOf(
  sessions: HostSessionStore | undefined,
  sessionId: string | undefined,
): HostSession | undefined {
  if (sessions === undefined || sessionId === undefined || sessionId === '') return undefined
  return sessions.get(sessionId)
}

function connectionGateOf(connection: HostConnection | undefined): ConnectionGate | undefined {
  if (connection === undefined) return undefined
  return {
    requestRejection: (request) => connection.requestRejection(request),
  }
}

// ---------------------------------------------------------------------------
// 路由挂载
// ---------------------------------------------------------------------------

/**
 * 注册三条路由（规格 0003 §3）：
 * - 载体在 apply 时已就绪 → 直接用 `ctx.effect` 绑定插件生命周期；
 * - 载体晚于本插件就绪 → `ctx.inject(['webServer'])` 等它就绪；软依赖不阻塞启动，
 *   缺失时插件其余能力照常可用（ADR-0002）。
 */
function mountRoutes(
  ctx: Context,
  routes: ReturnType<typeof createRoutes>,
  warn: (line: string) => void,
): void {
  let mounted = false

  const mount = (scope: Context): void => {
    if (mounted) return
    const webServer = scope.get('webServer') as RouteCarrier | undefined
    const httpServer = scope.get('httpServer') as RouteCarrier | undefined
    if (webServer === undefined && httpServer === undefined) return
    mounted = true
    scope.effect(() => {
      const disposers = registerRoutes({ webServer, httpServer }, routes)
      return () => {
        for (const dispose of disposers) dispose()
      }
    }, 'prompt-optimizer-plus: 三条路由')
  }

  mount(ctx)
  if (mounted) return

  // apply 时两个候选名都没出现：先告警一次（规格 0003 §3.1），再等 webServer 就绪。
  // 之后若就绪则由 `ctx.inject` 的回调补挂；载体始终缺席时插件其余能力照常。
  warn('没有 webServer / httpServer，路由暂未注册（等待 webServer 就绪后自动挂载；插件其余能力不受影响）')
  ctx.inject(['webServer'], (scope) => {
    mount(scope)
  })
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

export const name = 'dsh-prompt-optimizer-plus'

/**
 * ADR-0002：唯一硬依赖是 llm。
 * webServer / connection / sessions / agents / agentDefaultModel 全部懒读，不进 inject —
 * 缺失它们的 profile 仍应能启动。
 */
export const inject = ['llm']

export function apply(ctx: Context, config: Config): void {
  const logger = ctx.logger('prompt-optimizer-plus')
  const warn = (line: string): void => {
    logger.warn(line)
  }
  const log = (line: string): void => {
    if (config.debugLog.get() === true) logger.debug(line)
  }

  const llm = ctx.get('llm') as HostLlm | undefined
  if (llm === undefined) {
    warn('缺少 llm 服务，引擎未接线（插件其余能力不受影响）')
    return
  }

  const cache = new ModelCache(
    llm,
    () => readDefaultPair(ctx.get('agentDefaultModel') as HostDefaultModel | undefined),
    warn,
  )
  // 预取失败不影响启动：缓存保持未知态，能力问题按「可试」回答。
  cache.warmUp()

  const engine = createEngine({
    ctx: {
      llm: { stream: (call) => bridgeStream(llm, call) },
      models: cache,
      sessionModel: (sessionId) =>
        sessionModelOf(ctx.get('agents') as HostAgentRegistry | undefined, sessionId),
    },
    readConfig: () => readConfig(config),
    readSession: (sessionId) => sessionOf(ctx.get('sessions') as HostSessionStore | undefined, sessionId),
    log,
  })

  const routes = createRoutes({
    engine,
    readConfig: () => readConfig(config),
    connection: connectionGateOf(ctx.get('connection') as HostConnection | undefined),
    log,
  })

  mountRoutes(ctx, routes, warn)
}
