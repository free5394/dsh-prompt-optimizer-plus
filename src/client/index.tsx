/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 客户端半区入口（规格 0004 §3.1）。
 *
 * 交付形态仍是 tsdown 以 CJS 打包本文件、用 banner/footer 包成
 * `window.__ModuleLoader__.load({ id, factory })`；这里只导出 name / inject / apply。
 *
 * apply 做三件事：
 * 1. 向宿主 locale 服务注册客户端字典（rc.5 只读 locale/*.json 的 meta，text 段无消费者）；
 * 2. 创建并激活运行时，异步探活 `GET /templates` 决定按钮的 unavailable 守卫；
 * 3. 往 `conversation.input.right` / `conversation.input.dock` 两个槽位各注册一个组件。
 */

import { en, NS, zh } from './locales'
import { OptimizeButton, ResultDock } from './panel'
import { activateRuntime, createRuntime } from './runtime'
import type { ClientContext, SlotsService } from './services'

export const name = 'dsh-prompt-optimizer-plus'

/** 真实服务名（不是 package.json 里的包名）：槽位服务与 locale 服务。 */
export const inject: readonly string[] = ['slots', 'locale']

/** 槽位 id 与 order；`name` 必须等于槽位 key（rc.5 宿主事实）。 */
export const BUTTON_SLOT = {
  name: 'conversation.input.right',
  id: 'prompt-optimizer-plus.button',
  order: 10,
  locale: NS,
} as const

export const DOCK_SLOT = {
  name: 'conversation.input.dock',
  id: 'prompt-optimizer-plus.dock',
  order: 10,
  locale: NS,
} as const

/** 注册两个槽位；单独抽出便于 AC-0004-01/02 直接断言注册元数据。 */
export function registerSlots(slots: SlotsService): void {
  slots.inject(BUTTON_SLOT.name, () =>
    slots.register({ ...BUTTON_SLOT }, OptimizeButton),
  )
  slots.inject(DOCK_SLOT.name, () =>
    slots.register({ ...DOCK_SLOT }, ResultDock),
  )
}

export function apply(ctx: unknown): void {
  const scope = (ctx ?? {}) as ClientContext
  const slots = scope.slots
  const locale = scope.locale
  if (locale !== undefined) {
    locale.register(NS, { zh, en })
  }
  if (slots === undefined) return
  const runtime = activateRuntime(createRuntime())
  void runtime.probe()
  registerSlots(slots)
}
