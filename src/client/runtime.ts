/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 客户端运行时的唯一活动实例。
 *
 * `apply` 时创建并激活；槽组件经 `currentRuntime()` 取到同一份依赖（fetch、时钟、
 * sessionStorage、剪贴板）与按会话的控制器表。测试用 `createRuntime` 注入替身，
 * 不碰全局。
 */

import { ClientController, type ClipboardLike, type ControllerDeps } from './controller'
import { probeTemplates, type FetchLike } from './transport'
import type { StorageLike } from './undo-stack'

export interface RuntimeOptions {
  fetch?: FetchLike
  now?: () => number
  storage?: StorageLike | null
  clipboard?: () => ClipboardLike | null | undefined
  includeContext?: () => boolean
  logger?: ControllerDeps['logger']
}

export interface ClientRuntime {
  readonly deps: ControllerDeps
  readonly routeReady: boolean
  controller(sessionId: string): ClientController
  probe(): Promise<boolean>
  setRouteReady(ready: boolean): void
  includeContext(): boolean
  dispose(): void
}

/** 取 sessionStorage；宿主禁用或访问抛错时返回 null（内存栈兜底）。 */
export function readSessionStorage(): StorageLike | null {
  try {
    const storage = globalThis.sessionStorage
    if (storage === undefined || storage === null) return null
    if (typeof storage.getItem !== 'function') return null
    return storage
  } catch {
    return null
  }
}

function defaultFetch(): FetchLike {
  return globalThis.fetch as unknown as FetchLike
}

export function createRuntime(options: RuntimeOptions = {}): ClientRuntime {
  const deps: ControllerDeps = {
    fetch: options.fetch ?? defaultFetch(),
    now: options.now ?? Date.now,
    storage: options.storage !== undefined ? options.storage : readSessionStorage(),
    clipboard:
      options.clipboard ??
      (() => (globalThis.navigator?.clipboard as ClipboardLike | undefined) ?? null),
    includeContext: options.includeContext ?? (() => true),
    logger: options.logger,
  }
  const controllers = new Map<string, ClientController>()
  let routeReady = true
  let disposed = false

  const runtime: ClientRuntime = {
    deps,
    get routeReady() {
      return routeReady
    },
    controller(sessionId: string): ClientController {
      const existing = controllers.get(sessionId)
      if (existing !== undefined) return existing
      const created = new ClientController(sessionId, deps)
      created.setRouteReady(routeReady)
      controllers.set(sessionId, created)
      return created
    },
    async probe(): Promise<boolean> {
      const ready = await probeTemplates(deps.fetch)
      runtime.setRouteReady(ready)
      return ready
    },
    setRouteReady(ready: boolean): void {
      routeReady = ready
      for (const controller of controllers.values()) controller.setRouteReady(ready)
    },
    includeContext(): boolean {
      return deps.includeContext?.() ?? true
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      for (const controller of controllers.values()) controller.dispose()
      controllers.clear()
    },
  }
  return runtime
}

let active: ClientRuntime | undefined

/** apply 时激活运行时；重复调用以后者为准。 */
export function activateRuntime(runtime: ClientRuntime): ClientRuntime {
  active = runtime
  return runtime
}

/** 槽组件入口；未激活时懒建默认运行时（便于单测单独渲染）。 */
export function currentRuntime(): ClientRuntime {
  if (active === undefined) active = createRuntime()
  return active
}

/** 测试清理用：卸载活动运行时。 */
export function resetRuntime(): void {
  active?.dispose()
  active = undefined
}
