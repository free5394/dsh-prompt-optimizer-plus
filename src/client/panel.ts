/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 两个槽位组件（规格 0004 §3.1、AC-0004-01 ~ AC-0004-03）。
 *
 * 组件只消费宿主 `SessionStandardProps` 的标准字段（useInput / inputActions，另用
 * 宿主标准的 sessionId 做按会话分键、t 取文案）；注册项不声明任何自定义 props。
 * 不写 JSX、不静态 import react：React 由宿主模块表在渲染时提供（见 react.ts）。
 */

import { currentRuntime } from './runtime'
import { react } from './react'
import type { ClientController, InputActionsFace, InputFace } from './controller'
import type { Translate } from './locales'
import { fallbackTranslate } from './locales'
import { buildButtonView, buildDockView, type DockActionItem } from './views'

/** 宿主 InputState 的最小结构面；缺省字段按空处理。 */
export interface InputStateLike {
  draft: string
  draftRev: number
  attachmentIds?: readonly unknown[]
  occurrences?: readonly { offset?: number }[]
  phase?: string
}

export interface SessionProps {
  sessionId?: string
  useInput: <T>(select: (state: InputStateLike) => T) => T
  inputActions: InputActionsFace
  t?: Translate
}

/** 把宿主 InputState 收窄成控制器要的五个字段。 */
export function toInputFace(state: InputStateLike): InputFace {
  return {
    draft: state.draft,
    draftRev: state.draftRev,
    attachmentCount: state.attachmentIds?.length ?? 0,
    hasCommandChip: (state.occurrences ?? []).some((occurrence) => occurrence.offset === 0),
  }
}

/** ✨ 触发按钮。 */
export function OptimizeButton(props: SessionProps): unknown {
  const React = react()
  const runtime = currentRuntime()
  const sessionId = props.sessionId ?? 'default'
  const controller = runtime.controller(sessionId)
  const input = props.useInput((state) => state)
  const face = toInputFace(input)
  const [, setVersion] = React.useState(0)
  React.useEffect(() => {
    const off = controller.subscribe(() => setVersion((version: number) => version + 1))
    controller.syncInput(face)
    return off
  }, [controller, face.draft, face.draftRev, face.attachmentCount, face.hasCommandChip, input.phase])

  const t = props.t ?? fallbackTranslate('zh')
  const view = buildButtonView({
    verdict: controller.canOptimize(face),
    phase: controller.getSnapshot()?.phase ?? 'idle',
    t,
  })
  return React.createElement(
    'button',
    {
      type: 'button',
      'data-po': 'optimize-button',
      'aria-label': view.tooltip,
      title: view.tooltip,
      disabled: view.disabled,
      onClick: () => {
        controller.optimize(face, { includeContext: runtime.includeContext() })
      },
    },
    view.label,
  )
}

/** 结果坞：头部（模型/耗时/用量）+ 正文 + 动作 + 撤回条。 */
export function ResultDock(props: SessionProps): unknown {
  const React = react()
  const runtime = currentRuntime()
  const sessionId = props.sessionId ?? 'default'
  const controller = runtime.controller(sessionId)
  const input = props.useInput((state) => state)
  const face = toInputFace(input)
  const [, setVersion] = React.useState(0)
  React.useEffect(() => {
    const off = controller.subscribe(() => setVersion((version: number) => version + 1))
    controller.syncInput(face)
    return off
  }, [controller, face.draft, face.draftRev, face.attachmentCount, input.phase])

  const t = props.t ?? fallbackTranslate('zh')
  const view = buildDockView({
    snapshot: controller.getSnapshot(),
    undoCount: controller.getUndoEntries().length,
    confirm: controller.getConfirm(),
    elapsedMs: controller.elapsedMs(),
    t,
  })
  if (!view.visible) return null

  const children: unknown[] = []
  children.push(
    React.createElement('header', { key: 'header', 'data-po': 'dock-header' }, view.headerText),
  )
  if (view.notices.length > 0) {
    children.push(
      React.createElement('p', { key: 'notices', role: 'status', 'data-po': 'dock-notices' }, view.notices.join('；')),
    )
  }
  if (view.confirmText !== undefined) {
    children.push(
      React.createElement('p', { key: 'confirm', role: 'alert', 'data-po': 'dock-confirm' }, view.confirmText),
    )
  }
  if (view.streamText !== '') {
    children.push(
      React.createElement('pre', { key: 'text', 'data-po': 'dock-text' }, view.streamText),
    )
  }
  if (view.usageVisible) {
    children.push(
      React.createElement(
        'dl',
        { key: 'usage', 'data-po': 'dock-usage' },
        React.createElement('dt', { key: 'prompt-dt' }, t('ui.usagePrompt')),
        React.createElement('dd', { key: 'prompt-dd', 'data-po': 'usage-prompt' }, view.promptLabel),
        React.createElement('dt', { key: 'completion-dt' }, t('ui.usageCompletion')),
        React.createElement('dd', { key: 'completion-dd', 'data-po': 'usage-completion' }, view.completionLabel),
      ),
    )
  }
  if (view.errorText !== undefined) {
    children.push(
      React.createElement('p', { key: 'error', role: 'alert', 'data-po': 'dock-error' }, view.errorText),
    )
  }
  if (view.actions.length > 0) {
    children.push(
      React.createElement(
        'div',
        { key: 'actions', 'data-po': 'dock-actions' },
        ...view.actions.map((action: DockActionItem) =>
          React.createElement(
            'button',
            {
              key: action.key,
              type: 'button',
              'data-po-action': action.key,
              onClick: () => {
                dispatchAction(action.key, controller, face, props.inputActions)
              },
            },
            action.label,
          ),
        ),
      ),
    )
  }
  if (view.undoVisible) {
    children.push(
      React.createElement(
        'div',
        { key: 'undo', 'data-po': 'undo-bar' },
        React.createElement(
          'button',
          {
            key: 'undo-button',
            type: 'button',
            'data-po-action': 'undo',
            onClick: () => {
              controller.undo(face, props.inputActions)
            },
          },
          view.undoLabel,
        ),
      ),
    )
  }
  return React.createElement(
    'section',
    { 'data-po': 'result-dock', 'aria-label': view.headerText, style: { maxHeight: '40vh', overflow: 'auto' } },
    ...children,
  )
}

function dispatchAction(
  key: DockActionItem['key'],
  controller: ClientController,
  face: InputFace,
  inputActions: InputActionsFace,
): void {
  switch (key) {
    case 'cancel':
      controller.cancel()
      break
    case 'replace':
      controller.replace(face, inputActions)
      break
    case 'copy':
      void controller.copy()
      break
    case 'discard':
      controller.discard()
      break
    case 'regenerate':
      controller.regenerate()
      break
    case 'retry':
      controller.retry(face)
      break
    case 'undo':
      controller.undo(face, inputActions)
      break
    case 'confirm-replace':
      controller.confirmReplace(face, inputActions)
      break
    case 'confirm-undo':
      controller.confirmUndo(face, inputActions)
      break
    case 'confirm-cancel':
      controller.cancelConfirm()
      break
  }
}
