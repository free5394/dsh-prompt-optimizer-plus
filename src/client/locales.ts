/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 客户端文案表（规格 0004 §3.6）。
 *
 * rc.5 宿主只把 `locale/*.json` 的 `meta.title` / `meta.description` 读进插件列表，
 * `text` 段没有任何消费者；真正可用的字典要在 apply 时经 `ctx.locale.register`
 * 注册。因此客户端文案的事实源是本文件的 zh / en 两个扁平字典，槽位注册项用
 * `locale: NS` 让宿主把 `t` 注入组件 props。缺键回退 en、再回退键名由宿主完成。
 */

/** 客户端 locale 命名空间（规格 0005 §3.3 已定，勿改名）。 */
export const NS = 'prompt-optimizer-plus'

export type LocaleId = 'zh' | 'en'
export type LocaleDict = Record<string, string>
export type TranslateParams = Record<string, string | number>
export type Translate = (key: string, params?: TranslateParams) => string

/** 中文文案；也是规格 §3.6 的中文口径来源。 */
export const zh: LocaleDict = {
  // 六种守卫（AC-0004-12：两两不同）
  'guard.empty': '先写点草稿再优化',
  'guard.too-long': '草稿超过 20000 字符，先精简再优化',
  'guard.attachment-only': '只有附件时无法优化，请补充草稿',
  'guard.command-chip': '命令 chip 占据草稿开头，先把它删掉',
  'guard.in-flight': '已有优化在进行，请等待或取消',
  'guard.unavailable': '模板探活失败，优化暂不可用',

  // 十六种错误码（AC-0004-57）
  'error.E_BAD_REQUEST': '请求不合法，请刷新后重试',
  'error.E_DRAFT_EMPTY': '草稿为空，无法优化',
  'error.E_DRAFT_TOO_LONG': '草稿超过 20000 字符',
  'error.E_BODY_TOO_LARGE': '请求体过大，请缩短草稿',
  'error.E_TRUST_REJECTED': '请求被宿主信任栅栏拒绝，请从 DSH 页面内重试',
  'error.E_PROVIDER_OVERRIDE': '客户端不允许指定 provider 或 model',
  'error.E_NO_ROUTE': '没有可用的模型路由，请先在设置中配置模型',
  'error.E_CONTEXT_TOO_LONG': '上下文过长，请缩短草稿或关闭上下文携带',
  'error.E_TEMPLATE_INVALID': '模板校验失败，请重试或切换模板',
  'error.E_PROVIDER_AUTH': '模型服务鉴权失败，请检查 provider 授权',
  'error.E_RATE_LIMIT': '触发速率限制，请稍后重试',
  'error.E_CONCURRENCY': '并发超限，请等待当前请求完成',
  'error.E_UPSTREAM_5XX': '上游服务错误，请稍后重试',
  'error.E_TIMEOUT': '请求超时，请稍后重试',
  'error.E_CANCELLED': '优化已取消',
  'error.E_EMPTY_OUTPUT': '模型没有产出正文，建议提高 maxTokens 或换模型',

  // 非阻断提示（AC-0004-27、AC-0004-28、AC-0004-44、AC-0004-49、AC-0004-56）
  'notice.draft-changed': '草稿已变化，预览已丢弃',
  'notice.stream-broken': '流式响应中断，已丢弃收到的内容',
  'notice.copy-failed': '复制失败，请手动选择文本',
  'notice.storage-unavailable': '撤回栈无法写入本地存储，仅本次页面内有效',
  'notice.template-fallback': '模板回落：使用默认模板',
  'notice.route-degraded': '已改用 {model}',
  'notice.retried-from-snapshot': '已按发起时的草稿重试',
  'notice.undo-restored': '已撤回上一份草稿',
  'notice.copied': '已复制',
  'notice.replace-race': '草稿已再次变化，未再次覆盖',

  // 界面文案
  'ui.button': '优化草稿',
  'ui.cancel': '取消',
  'ui.replace': '替换',
  'ui.copy': '复制',
  'ui.discard': '丢弃',
  'ui.regenerate': '重新生成',
  'ui.retry': '重试',
  'ui.undo': '撤回',
  'ui.usageMissing': '未提供',
  'ui.inFlightTip': '优化进行中',
  'ui.confirmReplace': '草稿已变化，仍要替换？',
  'ui.confirmUndo': '草稿已变化，仍要撤回？',
  'ui.titleStreaming': '优化中',
  'ui.titlePreview': '优化结果',
  'ui.titleApplied': '已替换',
  'ui.titleError': '优化失败',
  'ui.usagePrompt': '输入',
  'ui.usageCompletion': '输出',
  'ui.undoBar': '撤回条',
  'ui.undoAvailable': '可撤回上一份草稿',
}

/** 英文文案；缺键回退到它（规格 0004 §3.6）。 */
export const en: LocaleDict = {
  'guard.empty': 'Write a draft before optimizing',
  'guard.too-long': 'Draft exceeds 20000 characters; trim it first',
  'guard.attachment-only': 'Attachments alone cannot be optimized; add draft text',
  'guard.command-chip': 'A command chip starts the draft; remove it first',
  'guard.in-flight': 'An optimization is already running; wait or cancel it',
  'guard.unavailable': 'Template probe failed; optimization is unavailable',

  'error.E_BAD_REQUEST': 'Invalid request; refresh and try again',
  'error.E_DRAFT_EMPTY': 'Draft is empty; nothing to optimize',
  'error.E_DRAFT_TOO_LONG': 'Draft exceeds 20000 characters',
  'error.E_BODY_TOO_LARGE': 'Request body too large; shorten the draft',
  'error.E_TRUST_REJECTED': 'Rejected by the host trust gate; retry from the DSH page',
  'error.E_PROVIDER_OVERRIDE': 'Client must not choose provider or model',
  'error.E_NO_ROUTE': 'No model route available; configure a model in settings first',
  'error.E_CONTEXT_TOO_LONG': 'Context too long; shorten the draft or disable context',
  'error.E_TEMPLATE_INVALID': 'Template validation failed; retry or switch template',
  'error.E_PROVIDER_AUTH': 'Provider authentication failed; check the provider grant',
  'error.E_RATE_LIMIT': 'Rate limited; try again later',
  'error.E_CONCURRENCY': 'Too many concurrent requests; wait for the current one',
  'error.E_UPSTREAM_5XX': 'Upstream service error; try again later',
  'error.E_TIMEOUT': 'Request timed out; try again later',
  'error.E_CANCELLED': 'Optimization cancelled',
  'error.E_EMPTY_OUTPUT': 'The model returned no text; raise maxTokens or switch models',

  'notice.draft-changed': 'Draft changed; preview discarded',
  'notice.stream-broken': 'Stream interrupted; received content discarded',
  'notice.copy-failed': 'Copy failed; select the text manually',
  'notice.storage-unavailable': 'Undo history cannot be persisted; available for this page only',
  'notice.template-fallback': 'Template fallback: using the default template',
  'notice.route-degraded': 'Switched to {model}',
  'notice.retried-from-snapshot': 'Retried with the draft captured at start',
  'notice.undo-restored': 'Restored the previous draft',
  'notice.copied': 'Copied',
  'notice.replace-race': 'Draft changed again; not overwritten again',

  'ui.button': 'Optimize draft',
  'ui.cancel': 'Cancel',
  'ui.replace': 'Replace',
  'ui.copy': 'Copy',
  'ui.discard': 'Discard',
  'ui.regenerate': 'Regenerate',
  'ui.retry': 'Retry',
  'ui.undo': 'Undo',
  'ui.usageMissing': 'Not reported',
  'ui.inFlightTip': 'Optimization in progress',
  'ui.confirmReplace': 'Draft changed. Replace anyway?',
  'ui.confirmUndo': 'Draft changed. Undo anyway?',
  'ui.titleStreaming': 'Optimizing',
  'ui.titlePreview': 'Result',
  'ui.titleApplied': 'Replaced',
  'ui.titleError': 'Optimization failed',
  'ui.usagePrompt': 'Prompt',
  'ui.usageCompletion': 'Completion',
  'ui.undoBar': 'Undo bar',
  'ui.undoAvailable': 'Previous draft can be restored',
}

/** 宿主 `ctx.locale.register(ns, dicts)` 的入参形状。 */
export const LOCALES: Record<LocaleId, LocaleDict> = { zh, en }

/** 按 `{name}` 占位替换；缺键时回退 en，再回退键名（与宿主回退链同向）。 */
export function translate(locale: LocaleId, key: string, params?: TranslateParams): string {
  const template = LOCALES[locale][key] ?? en[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

/** 无宿主 `t` 时的兜底实现；真实运行由宿主注入。 */
export function fallbackTranslate(locale: LocaleId = 'zh'): Translate {
  return (key, params) => translate(locale, key, params)
}
