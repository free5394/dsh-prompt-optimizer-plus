/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 客户端 Cordis 服务的最小结构面。
 *
 * 仓库不 import 任何 DSH 内部包（客户端尤其不可依赖安装树），因此按宿主真实调用形状
 * 收窄声明；形状的事实来源是 rc.5 的 `SlotsService.inject/register` 与
 * `LocaleService.register`（见 .scratch/recon/0004-facts.md §1、§3）。
 */

export interface SlotRegistrationOptions {
  name: string
  id: string
  order: number
  locale: string
}

export interface SlotsService {
  inject(key: string, callback: () => unknown): unknown
  register(options: SlotRegistrationOptions, component: unknown): unknown
}

export interface LocaleService {
  register(namespace: string, dicts: { zh: Record<string, string>; en: Record<string, string> }): void
}

export interface ClientContext {
  slots?: SlotsService
  locale?: LocaleService
}
