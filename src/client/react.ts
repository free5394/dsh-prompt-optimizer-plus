/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 宿主 React 的懒加载入口。
 *
 * 客户端 bundle 由 `__ModuleLoader__.load({ id, factory })` 交付，工厂参数 `require`
 * 就是宿主的模块表读取器；`tsdown` 的 `external` 已把 react 留给宿主。源码不能静态
 * `import 'react'`：仓库没有 react devDependency，单测会解析失败；因此这里在组件
 * 真正渲染时才从工厂参数取 react，并缓存。
 */

export interface ReactRuntime {
  createElement(
    type: unknown,
    props?: Record<string, unknown> | null,
    ...children: unknown[]
  ): unknown
  useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void]
  useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void
}

let cached: ReactRuntime | undefined

/** 取宿主注入的 react；测试环境不渲染组件，因此不会走到这里。 */
export function react(): ReactRuntime {
  if (cached !== undefined) return cached
  const load = typeof require === 'function' ? require : undefined
  if (load === undefined) {
    throw new Error('客户端运行时缺少模块加载器，无法加载 react')
  }
  const runtime = load('react') as ReactRuntime | undefined
  if (runtime === undefined || typeof runtime.createElement !== 'function') {
    throw new Error('宿主没有为客户端插件提供 react')
  }
  cached = runtime
  return runtime
}
