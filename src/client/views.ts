/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 纯视图模型（规格 0004 §3.7、AC-0004-12 ~ AC-0004-28、AC-0004-48 ~ AC-0004-50）。
 *
 * 组件只负责把这里的字段摆进 DOM；文案选择、用量缺失、错误码映射、动作按钮
 * 组合全部在纯函数里完成，测试可以不渲染 React 就覆盖验收标准。
 */

import { ERROR_CODES } from '../../contracts/error-codes'
import type { Translate } from './locales'
import type { GuardVerdict, Phase, RunSnapshot } from './types'

export interface ButtonView {
  disabled: boolean
  tooltip: string
  label: string
  busy: boolean
}

/** 触发按钮的展示状态：streaming 优先于守卫（AC-0004-15）。 */
export function buildButtonView(input: {
  verdict: GuardVerdict
  phase: Phase
  t: Translate
}): ButtonView {
  const label = input.t('ui.button')
  if (input.phase === 'streaming') {
    return { disabled: true, tooltip: input.t('ui.inFlightTip'), label, busy: true }
  }
  if (!input.verdict.ok) {
    return { disabled: true, tooltip: input.t(`guard.${input.verdict.reason}`), label, busy: false }
  }
  return { disabled: false, tooltip: label, label, busy: false }
}

export type DockAction =
  | 'cancel'
  | 'replace'
  | 'copy'
  | 'discard'
  | 'regenerate'
  | 'retry'
  | 'undo'
  | 'confirm-replace'
  | 'confirm-undo'
  | 'confirm-cancel'

export interface DockActionItem {
  key: DockAction
  label: string
}

export interface DockView {
  visible: boolean
  phase: Phase
  headerText: string
  modelName: string | undefined
  elapsedLabel: string | undefined
  promptLabel: string
  completionLabel: string
  usageVisible: boolean
  streamText: string
  notices: readonly string[]
  confirmText: string | undefined
  confirm: 'replace' | 'undo' | null
  undoVisible: boolean
  undoLabel: string
  actions: readonly DockActionItem[]
  errorCode: string | undefined
  errorText: string | undefined
}

const PHASE_TITLE: Record<Exclude<Phase, 'idle'>, string> = {
  streaming: 'ui.titleStreaming',
  preview: 'ui.titlePreview',
  applied: 'ui.titleApplied',
  error: 'ui.titleError',
}

/** 结果坞的完整视图模型；`visible=false` 时组件返回 null。 */
export function buildDockView(input: {
  snapshot: RunSnapshot | undefined
  undoCount: number
  confirm: 'replace' | 'undo' | null
  elapsedMs: number | undefined
  t: Translate
}): DockView {
  const { snapshot, confirm, t } = input
  const undoVisible = input.undoCount > 0
  const hasSnapshot = snapshot !== undefined
  const idleWithNotice = snapshot?.phase === 'idle' && snapshot.notice !== undefined
  const visible = undoVisible || (hasSnapshot && (snapshot.phase !== 'idle' || idleWithNotice))
  const phase: Phase = snapshot?.phase ?? 'idle'

  const notices: string[] = []
  const meta = snapshot?.meta
  if (meta?.templateFallback === true) notices.push(t('notice.template-fallback'))
  if (meta?.route.degraded === true) notices.push(t('notice.route-degraded', { model: meta.model }))
  if (snapshot?.notice !== undefined) notices.push(t(`notice.${snapshot.notice}`))

  const usage = snapshot?.done?.usage
  // 契约 UsageCell = number | null：null 与缺字段都渲染「未提供」，真报 0 仍渲染 0。
  const promptLabel =
    typeof usage?.promptTokens === 'number' ? String(usage.promptTokens) : t('ui.usageMissing')
  const completionLabel =
    typeof usage?.completionTokens === 'number' ? String(usage.completionTokens) : t('ui.usageMissing')

  const modelName = meta?.model
  const elapsedLabel =
    input.elapsedMs === undefined ? undefined : `${Math.round(input.elapsedMs)}ms`
  const titleKey = phase === 'idle' ? undefined : PHASE_TITLE[phase]
  const title = titleKey === undefined ? undefined : t(titleKey)
  const headerText = [title, modelName, elapsedLabel].filter((part) => part !== undefined).join(' · ')

  const errorCode = snapshot?.error?.code
  let errorText: string | undefined
  if (errorCode !== undefined) {
    errorText =
      errorCode in ERROR_CODES
        ? t(`error.${errorCode}`)
        : t('notice.stream-broken')
  }

  const confirmText =
    confirm === 'replace' ? t('ui.confirmReplace') : confirm === 'undo' ? t('ui.confirmUndo') : undefined

  const actions: DockActionItem[] = []
  if (confirm === 'replace') {
    actions.push({ key: 'confirm-replace', label: t('ui.replace') })
    actions.push({ key: 'confirm-cancel', label: t('ui.cancel') })
  } else if (confirm === 'undo') {
    actions.push({ key: 'confirm-undo', label: t('ui.undo') })
    actions.push({ key: 'confirm-cancel', label: t('ui.cancel') })
  } else if (phase === 'streaming') {
    actions.push({ key: 'cancel', label: t('ui.cancel') })
  } else if (phase === 'preview') {
    actions.push({ key: 'replace', label: t('ui.replace') })
    actions.push({ key: 'copy', label: t('ui.copy') })
    actions.push({ key: 'discard', label: t('ui.discard') })
    actions.push({ key: 'regenerate', label: t('ui.regenerate') })
  } else if (phase === 'error') {
    actions.push({ key: 'retry', label: t('ui.retry') })
  }

  return {
    visible,
    phase,
    headerText,
    modelName,
    elapsedLabel,
    promptLabel,
    completionLabel,
    usageVisible: snapshot?.done !== undefined,
    streamText: snapshot?.text ?? '',
    notices,
    confirmText,
    confirm,
    undoVisible,
    undoLabel: t('ui.undo'),
    actions,
    errorCode,
    errorText,
  }
}
