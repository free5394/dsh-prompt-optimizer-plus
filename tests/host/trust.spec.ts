/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 两层信任栅栏（规格 0003 §3.4、AC-0003-01..03）。
 */

import { describe, expect, it } from 'vitest'
import { checkTrust, isLoopbackAddress, type ConnectionGate } from '../../src/host/trust'

const loopback = '127.0.0.1'

describe('AC-0003-01 连接信任（主）', () => {
  it('connection 拒绝 401 时立即拒绝，不再看结构兜底', () => {
    const gate: ConnectionGate = { requestRejection: () => 401 }
    const verdict = checkTrust({ headers: {}, remoteAddress: loopback, connection: gate })
    expect(verdict).toEqual(expect.objectContaining({ ok: false, status: 401, layer: 'connection' }))
  })

  it('connection 拒绝 403 时保留 403', () => {
    const gate: ConnectionGate = { requestRejection: () => 403 }
    const verdict = checkTrust({ headers: { origin: 'http://evil.test' }, remoteAddress: loopback, connection: gate })
    expect(verdict).toEqual(expect.objectContaining({ ok: false, status: 403 }))
  })

  it('connection 放行后，即使 Origin 缺失也不再自判', () => {
    const gate: ConnectionGate = { requestRejection: () => undefined }
    const verdict = checkTrust({ headers: {}, remoteAddress: loopback, connection: gate })
    expect(verdict).toEqual({ ok: true })
  })
})

describe('AC-0003-02 结构兜底始终执行', () => {
  it('非回环对端一律 403，即使 connection 放行', () => {
    const gate: ConnectionGate = { requestRejection: () => undefined }
    const verdict = checkTrust({ headers: { host: 'x' }, remoteAddress: '10.0.0.8', connection: gate })
    expect(verdict).toEqual(expect.objectContaining({ ok: false, status: 403, layer: 'structure' }))
  })

  it('对端地址缺失视为不可判定', () => {
    expect(isLoopbackAddress(undefined)).toBe(false)
    const verdict = checkTrust({ headers: {}, remoteAddress: undefined })
    expect(verdict.ok).toBe(false)
  })

  it('识别回环的三种写法', () => {
    expect(isLoopbackAddress('127.0.0.1')).toBe(true)
    expect(isLoopbackAddress('::1')).toBe(true)
    expect(isLoopbackAddress('::ffff:127.5.5.5')).toBe(true)
    expect(isLoopbackAddress('192.168.1.2')).toBe(false)
  })
})

describe('AC-0003-03 无 connection 时的自判', () => {
  it('Origin 与 Host 同源则放行', () => {
    const verdict = checkTrust({ headers: { origin: 'http://127.0.0.1:3080', host: '127.0.0.1:3080' }, remoteAddress: loopback })
    expect(verdict).toEqual({ ok: true })
  })

  it('不同源则拒绝', () => {
    const verdict = checkTrust({ headers: { origin: 'http://evil.test', host: '127.0.0.1:3080' }, remoteAddress: loopback })
    expect(verdict).toEqual(expect.objectContaining({ ok: false, status: 401 }))
  })

  it('缺 Origin 但带会话 Cookie 则放行', () => {
    const verdict = checkTrust({ headers: { host: '127.0.0.1:3080', cookie: 'dsh_session=abc' }, remoteAddress: loopback })
    expect(verdict).toEqual({ ok: true })
  })

  it('同源与 Cookie 都不满足则 401', () => {
    const verdict = checkTrust({ headers: { host: '127.0.0.1:3080' }, remoteAddress: loopback })
    expect(verdict).toEqual(expect.objectContaining({ ok: false, status: 401 }))
  })
})