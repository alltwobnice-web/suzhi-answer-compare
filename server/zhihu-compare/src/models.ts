import { setTimeout as sleep } from 'node:timers/promises'
import type { ModelInfo, Usage } from '../../../src/shared/compare.ts'
import { ApiFailure, isCount, isRecord } from './common.ts'
import type { ModelConfig } from './config.ts'
import { createDailyLimit } from './limits.ts'
import type { Message } from './prompt.ts'

export type Provider = ModelInfo['provider']
export const providers: Provider[] = ['zhida', 'glm']
export type Exchange = { status: number; body: unknown } | { fault: 'network' | 'timeout' }
export type Observe = (exchange: Exchange) => Promise<void>

async function post(fetcher: typeof fetch, url: string, init: RequestInit, signal: AbortSignal): Promise<Exchange> {
  try {
    const response = await fetcher(url, { ...init, signal, redirect: 'error', method: 'POST' })
    const text = await response.text()
    let body: unknown
    try { body = JSON.parse(text) } catch { body = text }
    return { status: response.status, body }
  } catch (err) {
    return { fault: signal.aborted || (err instanceof Error && err.name === 'TimeoutError') ? 'timeout' : 'network' }
  }
}

// Only documented string codes and numeric codes may cross the upstream trust boundary.
export function completion(provider: Provider, exchange: Exchange, calls: number) {
  const glm = provider === 'glm'
  if ('fault' in exchange) throw new ApiFailure(exchange.fault, glm ? { message: exchange.fault === 'timeout' ? 'GLM 请求超时。' : '无法连接 GLM 服务。' } : {})
  const { status, body } = exchange
  const payload = isRecord(body) ? body : {}
  const error = isRecord(payload.error) ? payload.error : undefined
  const code = error?.code ?? payload.Code
  const numeric = typeof code === 'string' && /^\d+$/.test(code) ? Number(code) : code
  const modelError = code === 'model_not_found' || code === 'missing_required_parameter'
  const upstreamCode = modelError ? code : isCount(numeric) && numeric !== 0 ? numeric : status
  if (status === 401 || status === 403 || (!glm && numeric === 20001)) {
    throw new ApiFailure('auth', { upstreamCode, ...(glm && { message: 'GLM 服务鉴权失败。' }) })
  }
  if (status === 429 || (!glm && numeric === 30001)) {
    throw new ApiFailure('rate_limited', { upstreamCode, ...(glm && { message: 'GLM 达到请求限制，请稍后再试。' }) })
  }
  if (modelError) throw new ApiFailure('model_unavailable', { upstreamCode })
  if (status < 200 || status >= 300 || !isRecord(body) || error || (code !== undefined && numeric !== 0)) {
    throw new ApiFailure('upstream', { upstreamCode, retryable: status >= 500 || numeric === 90001 || !isRecord(body),
      ...(glm && { message: 'GLM 返回异常。' }) })
  }
  const choice = Array.isArray(payload.choices) ? payload.choices[0] : undefined
  const content: unknown = isRecord(choice?.message) ? choice.message.content : undefined
  const u = glm && isRecord(payload.usage) ? payload.usage : {}
  const details = isRecord(u.completion_tokens_details) ? u.completion_tokens_details : {}
  const usage: Usage = {
    input_tokens: isCount(u.prompt_tokens) ? u.prompt_tokens : null,
    output_tokens: isCount(u.completion_tokens) ? u.completion_tokens : null,
    thinking_tokens: isCount(details.reasoning_tokens) ? details.reasoning_tokens : null, calls,
  }
  return { content, usage, version: typeof payload.model === 'string' ? payload.model : undefined }
}
export type Completion = ReturnType<typeof completion>

interface Pacing {
  intervalMs: number
  rateLimitRetryMs: number
  sleep: (ms: number) => Promise<void>
}

export function createModels(config: ModelConfig, fetcher: typeof fetch, pacing?: Pacing) {
  const limits = { zhida: createDailyLimit(config.compareCap), glm: createDailyLimit(config.glmCap) }
  let cooldownUntil = 0
  let nextAttemptAt = 0
  const id = (provider: Provider) => provider === 'zhida' ? 'zhida-fast-1p5' : config.glmModel
  const configured = (p: Provider) => Boolean(p === 'zhida' ? config.secret : config.glm)
  function available(p: Provider, now: number) {
    return configured(p) && (p !== 'zhida' || now >= cooldownUntil) && limits[p].available(now)
  }
  async function call(provider: Provider, messages: Message[], now: () => number, json: boolean, observe?: Observe) {
    if (!configured(provider)) throw new ApiFailure('model_unavailable')
    const glm = provider === 'glm'
    const url = glm ? config.glm!.base + '/chat/completions' : config.apiBase + '/v1/chat/completions'
    const body = JSON.stringify({
      model: id(provider), messages, stream: false,
      ...(glm && { thinking: { type: config.glm!.thinking } }),
      ...(glm && json && { response_format: { type: 'json_object' } }),
    })
    let retriedRateLimit = false
    for (let attempt = 1; ; attempt++) {
      if (pacing) {
        const earliest = Math.max(nextAttemptAt, glm ? 0 : cooldownUntil)
        if (!limits[provider].available(Math.max(earliest, now()))) throw new ApiFailure('service_cap')
        let remaining = earliest - now()
        while (remaining > 0) {
          // Node timers accept a signed 32-bit delay.
          await pacing.sleep(Math.min(remaining, 2_147_483_647))
          remaining = earliest - now()
        }
      }
      const time = now()
      if (!glm && time < cooldownUntil) throw new ApiFailure('rate_limited', { upstreamCode: 30001 })
      const headers = { Authorization: 'Bearer ' + (glm ? config.glm!.key : config.secret), 'Content-Type': 'application/json',
        ...(!glm && { 'X-Request-Timestamp': String(Math.floor(time / 1000)) }) }
      const signal = AbortSignal.timeout(glm ? 120_000 : 90_000)
      limits[provider].take(time)
      const exchange = await post(fetcher, url, { body, headers }, signal)
      if (pacing) nextAttemptAt = now() + pacing.intervalMs
      if (observe) await observe(exchange)
      try { return completion(provider, exchange, attempt) }
      catch (err) {
        const limited = err instanceof ApiFailure && err.body.error.code === 'rate_limited'
        if (!glm && limited) cooldownUntil = now() + 60_000
        if (retriedRateLimit) throw err
        if (pacing && limited) {
          retriedRateLimit = true
          nextAttemptAt = Math.max(nextAttemptAt, now() + pacing.rateLimitRetryMs)
          continue
        }
        if (!glm || attempt >= 3 || !('status' in exchange) || (exchange.status !== 429 && exchange.status < 500)) throw err
        const backoff = 250 * 2 ** (attempt - 1)
        if (pacing) nextAttemptAt = Math.max(nextAttemptAt, now() + backoff)
        else await sleep(backoff)
      }
    }
  }
  return { id, available, call }
}
export type Models = ReturnType<typeof createModels>
