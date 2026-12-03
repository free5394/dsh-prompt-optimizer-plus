/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 两层信任栅栏（规格 0003 §3.4）：
 * 1. 连接信任（主）：宿主 `connection` 可用时由它判定；放行后不再自判 Origin。
 * 2. 结构兜底（始终执行）：对端必须是回环地址；`connection` 缺席时再自判同源或会话 Cookie。
 *
 * 判定结果写明「哪一层、哪一条」，交给路由层写 debug 日志（不静默）。
 */

import type { IncomingHttpHeaders } from 'node:http'

/** 宿主 connection 面的窄接口：只用到 Host/Origin 与浏览器认证的拒绝判定。 */
export interface ConnectionGate {
  /**
   * 拒绝即返回 HTTP 状态码（401 缺凭据 / 403 来源不符），放行返回 undefined。
   * DSH rc.5 对应 `ctx.connection.requestRejection(request)`。
   */
  requestRejection(request: { headers: IncomingHttpHeaders }): number | undefined
}

export interface TrustInput {
  readonly headers: IncomingHttpHeaders
  /** 对端地址；缺省视为不可判定，结构兜底按不通过处理。 */
  readonly remoteAddress?: string | undefined
  readonly connection?: ConnectionGate | undefined
}

export type TrustVerdict =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly status: 401 | 403
      readonly layer: 'connection' | 'structure'
      readonly reason: string
    }

/** 回环判定：127.0.0.0/8、::1 及其 IPv4-mapped 形式。 */
export function isLoopbackAddress(remote: string | undefined): boolean {
  if (remote === undefined || remote === '') return false
  const addr = remote.startsWith('::ffff:') ? remote.slice('::ffff:'.length) : remote
  if (addr === '::1') return true
  return addr.startsWith('127.')
}

function hasSessionCookie(headers: IncomingHttpHeaders): boolean {
  const cookie = headers.cookie
  if (typeof cookie !== 'string' || cookie === '') return false
  return cookie.split(';').some((part) => {
    const [name, value] = part.trim().split('=')
    return name !== undefined && name !== '' && value !== undefined && value !== ''
  })
}

function sameOrigin(headers: IncomingHttpHeaders): boolean {
  const origin = headers.origin
  const host = headers.host
  if (typeof origin !== 'string' || typeof host !== 'string') return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

export function checkTrust(input: TrustInput): TrustVerdict {
  const { headers, connection } = input

  if (connection !== undefined) {
    const rejection = connection.requestRejection({ headers })
    if (rejection !== undefined) {
      return {
        ok: false,
        status: rejection === 403 ? 403 : 401,
        layer: 'connection',
        reason: `connection 面拒绝（${String(rejection)}）`,
      }
    }
  }

  if (!isLoopbackAddress(input.remoteAddress)) {
    return { ok: false, status: 403, layer: 'structure', reason: '对端不是回环地址' }
  }

  if (connection !== undefined) return { ok: true }

  if (sameOrigin(headers)) return { ok: true }

  if (hasSessionCookie(headers)) return { ok: true }

  return { ok: false, status: 401, layer: 'structure', reason: '既无同源 Origin 也无会话 Cookie' }
}