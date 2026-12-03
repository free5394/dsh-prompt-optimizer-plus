/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 触发按钮的六种守卫（规格 0004 §3.2、AC-0004-04 ~ AC-0004-12）。
 *
 * 守卫是纯函数：只看草稿、附件、命令 chip、在飞状态与模板探活结果，
 * 不读设置、不发请求。拒绝时调用方不得发起 fetch。
 */

import { codePointLength, DRAFT_MAX_CHARS, type GuardInput, type GuardVerdict } from './types'

/** 六种守卫的判定顺序（规格 0004 §3.2 的列举顺序）。 */
export function evaluateGuard(input: GuardInput): GuardVerdict {
  if (input.draft.trim() === '') {
    return input.attachmentCount > 0
      ? { ok: false, reason: 'attachment-only' }
      : { ok: false, reason: 'empty' }
  }
  if (codePointLength(input.draft) > DRAFT_MAX_CHARS) {
    return { ok: false, reason: 'too-long' }
  }
  if (input.hasCommandChip) {
    return { ok: false, reason: 'command-chip' }
  }
  if (input.inFlight) {
    return { ok: false, reason: 'in-flight' }
  }
  if (!input.routeReady) {
    return { ok: false, reason: 'unavailable' }
  }
  return { ok: true }
}
