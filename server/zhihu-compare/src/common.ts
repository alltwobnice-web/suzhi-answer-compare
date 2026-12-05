import { createHash } from 'node:crypto'
import { fingerprintInput, type ApiError, type ErrorCode } from '../../../src/shared/compare.ts'

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
export const fingerprint = (paragraphs: string[]) => sha256(fingerprintInput(paragraphs))

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

// Only service-owned messages reach the client. Upstream bodies and exception messages may contain credentials.
const errors = {
  bad_request: [400, '请求参数无效。', false],
  fingerprint_mismatch: [400, '文本指纹校验失败。', false],
  same_answer: [400, '请选择两篇不同的回答。', false],
  not_same_question: [400, '无法确认两篇摘要来自同一问题。', false],
  auth: [502, '知乎服务鉴权失败。', false],
  rate_limited: [429, '知乎接口达到频率或额度限制，请稍后再试。', true],
  service_cap: [429, '已达到服务请求上限。', true],
  upstream: [502, '知乎返回异常。', true],
  network: [502, '无法连接知乎服务。', true],
  timeout: [504, '知乎请求超时。', true],
  model_unavailable: [503, '对照模型暂不可用。', true],
  model_output_invalid: [502, '模型连续两次未返回有效的对照卡片。', true],
  internal: [500, '服务内部错误。', false],
} satisfies Partial<Record<ErrorCode, [number, string, boolean]>>

export class ApiFailure extends Error {
  readonly status: number
  readonly body: ApiError

  constructor(code: keyof typeof errors, options: { status?: number; upstreamCode?: number | string; retryable?: boolean; message?: string } = {}) {
    const [status, message, retryable] = errors[code]
    super(options.message ?? message)
    this.status = options.status ?? status
    this.body = { error: { code, message: this.message, retryable: options.retryable ?? retryable } }
    if (options.upstreamCode !== undefined) this.body.error.upstreamCode = options.upstreamCode
  }
}
