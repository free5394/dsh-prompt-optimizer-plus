/**
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it } from 'vitest'
import type { ErrorCode } from '../../../contracts/error-codes'
import type { UpstreamFailure } from '../../../src/host/engine/errors'
import { mapFailure } from '../../../src/host/engine/errors'

interface FailureCase {
  readonly name: string
  readonly failure: UpstreamFailure
  readonly code: ErrorCode
  readonly retriable: boolean
}

const CASES: readonly FailureCase[] = [
  { name: '无可用候选', failure: { kind: 'no-route' }, code: 'E_NO_ROUTE', retriable: false },
  {
    name: '模板渲染或校验失败',
    failure: { kind: 'template-invalid' },
    code: 'E_TEMPLATE_INVALID',
    retriable: false,
  },
  { name: '超时截止', failure: { kind: 'timeout' }, code: 'E_TIMEOUT', retriable: true },
  {
    name: '调用方取消',
    failure: { kind: 'cancelled' },
    code: 'E_CANCELLED',
    retriable: false,
  },
  {
    name: '正文为空',
    failure: { kind: 'empty-output' },
    code: 'E_EMPTY_OUTPUT',
    retriable: true,
  },
  {
    name: 'tool-call 块',
    failure: { kind: 'tool-call' },
    code: 'E_EMPTY_OUTPUT',
    retriable: false,
  },
  {
    name: '网络错误',
    failure: { kind: 'network' },
    code: 'E_UPSTREAM_5XX',
    retriable: true,
  },
  {
    name: '上游 401',
    failure: { kind: 'llm', status: 401 },
    code: 'E_PROVIDER_AUTH',
    retriable: false,
  },
  {
    name: '上游 403',
    failure: { kind: 'llm', status: 403 },
    code: 'E_PROVIDER_AUTH',
    retriable: false,
  },
  {
    name: 'AUTH 失败码',
    failure: { kind: 'llm', code: 'AUTH' },
    code: 'E_PROVIDER_AUTH',
    retriable: false,
  },
  {
    name: 'HTTP_401 失败码',
    failure: { kind: 'llm', code: 'HTTP_401' },
    code: 'E_PROVIDER_AUTH',
    retriable: false,
  },
  {
    name: '上游 429',
    failure: { kind: 'llm', status: 429 },
    code: 'E_RATE_LIMIT',
    retriable: true,
  },
  {
    name: 'RATE_LIMIT 失败码',
    failure: { kind: 'llm', code: 'RATE_LIMIT' },
    code: 'E_RATE_LIMIT',
    retriable: true,
  },
  {
    name: 'HTTP_429 失败码',
    failure: { kind: 'llm', code: 'HTTP_429' },
    code: 'E_RATE_LIMIT',
    retriable: true,
  },
  {
    name: '上游 500',
    failure: { kind: 'llm', status: 500 },
    code: 'E_UPSTREAM_5XX',
    retriable: true,
  },
  {
    name: '上游 503',
    failure: { kind: 'llm', status: 503 },
    code: 'E_UPSTREAM_5XX',
    retriable: true,
  },
  {
    name: 'SERVER 失败码',
    failure: { kind: 'llm', code: 'SERVER' },
    code: 'E_UPSTREAM_5XX',
    retriable: true,
  },
  {
    name: 'TRANSPORT 失败码',
    failure: { kind: 'llm', code: 'TRANSPORT' },
    code: 'E_UPSTREAM_5XX',
    retriable: true,
  },
  {
    name: 'STREAM_CLOSED 失败码',
    failure: { kind: 'llm', code: 'STREAM_CLOSED' },
    code: 'E_UPSTREAM_5XX',
    retriable: true,
  },
  {
    name: 'HTTP_502 失败码',
    failure: { kind: 'llm', code: 'HTTP_502' },
    code: 'E_UPSTREAM_5XX',
    retriable: true,
  },
  {
    name: '上下文超窗且状态为 400',
    failure: { kind: 'llm', code: 'CONTEXT_WINDOW_EXCEEDED', status: 400 },
    code: 'E_CONTEXT_TOO_LONG',
    retriable: false,
  },
  {
    name: 'EMPTY_RESPONSE 失败码',
    failure: { kind: 'llm', code: 'EMPTY_RESPONSE' },
    code: 'E_EMPTY_OUTPUT',
    retriable: true,
  },
  {
    name: 'ABORTED 失败码',
    failure: { kind: 'llm', code: 'ABORTED' },
    code: 'E_CANCELLED',
    retriable: false,
  },
  {
    name: 'TIMEOUT 失败码',
    failure: { kind: 'llm', code: 'TIMEOUT' },
    code: 'E_TIMEOUT',
    retriable: true,
  },
  {
    name: 'QUOTA 失败码',
    failure: { kind: 'llm', code: 'QUOTA' },
    code: 'E_RATE_LIMIT',
    retriable: true,
  },
  {
    name: 'MALFORMED_RESPONSE 失败码',
    failure: { kind: 'llm', code: 'MALFORMED_RESPONSE' },
    code: 'E_UPSTREAM_5XX',
    retriable: true,
  },
  {
    name: '未知状态 418',
    failure: { kind: 'llm', status: 418 },
    code: 'E_UPSTREAM_5XX',
    retriable: false,
  },
  {
    name: '未知失败码',
    failure: { kind: 'llm', code: 'SOMETHING_NEW' },
    code: 'E_UPSTREAM_5XX',
    retriable: false,
  },
  {
    name: 'HTTP_404 失败码',
    failure: { kind: 'llm', code: 'HTTP_404' },
    code: 'E_UPSTREAM_5XX',
    retriable: false,
  },
  {
    name: '无状态无失败码',
    failure: { kind: 'llm' },
    code: 'E_UPSTREAM_5XX',
    retriable: false,
  },
]

const CALLER_CODES: readonly ErrorCode[] = [
  'E_BAD_REQUEST',
  'E_DRAFT_EMPTY',
  'E_DRAFT_TOO_LONG',
  'E_BODY_TOO_LARGE',
  'E_TRUST_REJECTED',
  'E_PROVIDER_OVERRIDE',
  'E_CONCURRENCY',
]

describe('AC-0002-25 §3.7 失败映射', () => {
  it.each(CASES)('$name → $code', ({ failure, code, retriable }) => {
    expect(mapFailure(failure)).toMatchObject({ code, retriable })
  })

  it('tool-call 块与 finish.tool-calls 都映射为 E_EMPTY_OUTPUT', () => {
    expect(mapFailure({ kind: 'tool-call' }).code).toBe('E_EMPTY_OUTPUT')
    expect(mapFailure({ kind: 'llm', code: 'EMPTY_RESPONSE' }).code).toBe('E_EMPTY_OUTPUT')
  })

  it('未知失败统一归 E_UPSTREAM_5XX', () => {
    expect(mapFailure({ kind: 'llm', code: 'NOT_A_REAL_CODE', status: 418 }).code).toBe(
      'E_UPSTREAM_5XX',
    )
    expect(mapFailure({ kind: 'llm', code: 'HTTP_418' }).code).toBe('E_UPSTREAM_5XX')
  })

  it('不产出 0003 职责的调用方错误码', () => {
    for (const item of CASES) {
      expect(CALLER_CODES).not.toContain(mapFailure(item.failure).code)
    }
  })

  it('每条映射都带稳定的简体中文兜底文案', () => {
    for (const item of CASES) {
      const first = mapFailure(item.failure)
      const second = mapFailure(item.failure)
      expect(first.message.length).toBeGreaterThan(0)
      expect(first.message).toBe(second.message)
      expect(first.message).toMatch(/[\u4e00-\u9fa5]/)
    }
  })
})
