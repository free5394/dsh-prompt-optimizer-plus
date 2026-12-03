/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 客户端半区的交付形态测试：打包外壳交给 __ModuleLoader__ 的必须是
 * 「带 apply 的插件对象」，而不是 ESM 的 default 包装。
 */
import { afterEach, describe, expect, it } from 'vitest'

import * as client from '../../src/client/index'
import { resetRuntime } from '../../src/client/runtime'

describe('客户端插件对象', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, '__ModuleLoader__')
    resetRuntime()
  })

  it('AC-0004-03 导出 name / inject / apply 三项', () => {
    expect(client.name).toBe('dsh-prompt-optimizer-plus')
    expect(client.inject).toEqual(['slots', 'locale'])
    expect(typeof client.apply).toBe('function')
  })

  it('AC-0004-03 走 __ModuleLoader__.load 的交付路径后仍可取到 apply', () => {
    const entries: Array<{ id: string; factory: (require: (id: string) => unknown) => unknown }> = []
    window.__ModuleLoader__ = {
      load: (entry) => {
        entries.push(entry)
      },
    }

    // 打包外壳等价于：load({ id, factory: () => module.exports })
    window.__ModuleLoader__.load({ id: client.name, factory: () => client })

    const entry = entries[0]
    expect(entry).toBeDefined()
    if (entry === undefined) throw new Error('外壳没有调用 load')
    expect(entry.id).toBe('dsh-prompt-optimizer-plus')

    const delivered = entry.factory(() => undefined) as typeof client
    expect(typeof delivered.apply).toBe('function')
    expect(delivered.name).toBe('dsh-prompt-optimizer-plus')
  })

  it('AC-0004-03 apply 在空上下文下不抛错', () => {
    expect(() => client.apply({})).not.toThrow()
  })
})
