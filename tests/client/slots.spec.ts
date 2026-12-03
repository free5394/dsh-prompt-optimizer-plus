/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 两个槽位注册、注册形状与文本域（规格 0004 C1、C9，AC-0004-01 ~ AC-0004-03）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { apply, BUTTON_SLOT, DOCK_SLOT, inject, name, registerSlots } from '../../src/client/index'
import { resetRuntime } from '../../src/client/runtime'
import { NS, zh, en } from '../../src/client/locales'
import type { SlotRegistrationOptions, SlotsService } from '../../src/client/services'

interface Captured {
  key: string
  options: SlotRegistrationOptions
  component: unknown
}

function createSlotsSpy(): { slots: SlotsService; captured: Captured[] } {
  const captured: Captured[] = []
  let current = ''
  const slots: SlotsService = {
    inject(key, callback) {
      current = key
      callback()
      return { dispose: () => undefined }
    },
    register(options, component) {
      captured.push({ key: current, options, component })
      return { dispose: () => undefined }
    },
  }
  return { slots, captured }
}

afterEach(() => {
  resetRuntime()
  vi.unstubAllGlobals()
})

describe('注册元数据', () => {
  it('AC-0004-01 槽位：两个槽位各注册一次，id 唯一、order 10', () => {
    const { slots, captured } = createSlotsSpy()
    registerSlots(slots)

    expect(captured.length).toBe(2)
    expect(captured.map((item) => item.key)).toEqual(['conversation.input.right', 'conversation.input.dock'])
    expect(captured[0]?.options).toMatchObject({
      name: 'conversation.input.right',
      id: 'prompt-optimizer-plus.button',
      order: 10,
      locale: NS,
    })
    expect(captured[1]?.options).toMatchObject({
      name: 'conversation.input.dock',
      id: 'prompt-optimizer-plus.dock',
      order: 10,
      locale: NS,
    })
    expect(captured[0]?.options.id).not.toBe(captured[1]?.options.id)
    expect(BUTTON_SLOT.name).not.toBe(DOCK_SLOT.name)
  })

  it('AC-0004-02 槽位：注册项不声明自定义 props，组件只消费宿主标准会话 props', () => {
    const { slots, captured } = createSlotsSpy()
    registerSlots(slots)

    for (const item of captured) {
      expect(Object.keys(item.options).toSorted()).toEqual(['id', 'locale', 'name', 'order'])
      expect(item.options).not.toHaveProperty('props')
      expect(item.options.name).toBe(item.key)
      expect(typeof item.component).toBe('function')
    }
  })

  it('AC-0004-03 入口用真实服务名 inject，并向 locale 注册 zh/en 字典', () => {
    const { slots, captured } = createSlotsSpy()
    const registered: Array<{ namespace: string; locales: Record<string, unknown> }> = []
    const locale = {
      register(namespace: string, locales: Record<string, unknown>) {
        registered.push({ namespace, locales })
      },
    }
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, body: null }))

    expect(inject).toEqual(['slots', 'locale'])
    expect(name).toBe('dsh-prompt-optimizer-plus')
    apply({ slots, locale })

    expect(captured.length).toBe(2)
    expect(registered).toEqual([{ namespace: NS, locales: { zh, en } }])
    expect(NS).toBe('prompt-optimizer-plus')
  })
})
