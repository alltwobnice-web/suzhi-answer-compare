import { canonicalQuestionUrl, normalizeText, type AnswersPage, type AnswersRequest } from '../../../src/shared/compare.ts'
import { ApiFailure, fingerprint, isCount, isRecord } from './common.ts'
import type { Config } from './config.ts'
import { createDailyLimit } from './limits.ts'

export function readAnswers(body: unknown): Required<AnswersRequest> {
  if (!isRecord(body) || typeof body.questionUrl !== 'string') throw new ApiFailure('bad_request')
  const questionUrl = canonicalQuestionUrl(body.questionUrl)
  const { offset = 0, limit = 10 } = body
  if (!questionUrl || !isCount(offset) || !isCount(limit) || limit < 1 || limit > 20) {
    throw new ApiFailure('bad_request')
  }
  return { questionUrl, offset, limit }
}

// XML's five predefined entities plus HTML's nonbreaking space. Decode once, after removing markup.
const namedEntities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
function plainSummary(summary: string) {
  return summary
    .replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?([a-z][\w:-]*)\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi, (_, tag: string) =>
      /^(?:br|p|div|li|blockquote|h[1-6]|tr|hr|pre)$/i.test(tag) ? '\n' : '')
    .replace(/&(#[0-9]+|#x[\da-f]+|[a-z][\da-z]*);/gi, (entity, name: string) => {
      if (name[0] !== '#') return Object.hasOwn(namedEntities, name) ? namedEntities[name] : entity
      const hex = name[1].toLowerCase() === 'x'
      const n = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10)
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\uFFFD'
    })
}

function mapPage(data: unknown, questionUrl: string, fetchedAt: string, status: number): AnswersPage {
  const invalid = () => new ApiFailure('upstream', { upstreamCode: status })
  if (!isRecord(data) || !Array.isArray(data.Items) || !isRecord(data.Paging)) throw invalid()
  const { IsEnd, NextOffset, Totals } = data.Paging
  if (typeof IsEnd !== 'boolean' || (NextOffset !== undefined && !isCount(NextOffset))
    || (Totals !== undefined && !isCount(Totals))) throw invalid()

  const page: AnswersPage = { questionUrl, isEnd: IsEnd, items: [] }
  if (Totals !== undefined) page.totals = Totals
  if (!IsEnd) {
    if (NextOffset === undefined) page.pagingIncomplete = true
    else page.nextOffset = NextOffset
  }
  const seen = new Set<string>()
  for (const item of data.Items) {
    if (!isRecord(item) || typeof item.Summary !== 'string' || typeof item.ContentToken !== 'string'
      || !item.ContentToken.trim() || typeof item.ContentType !== 'string' || typeof item.Url !== 'string') throw invalid()
    const paragraphs = normalizeText(plainSummary(item.Summary))
    if (!paragraphs.length || seen.has(item.ContentToken)) continue
    seen.add(item.ContentToken)
    page.items.push({
      answerId: item.ContentToken, contentType: item.ContentType, url: item.Url, questionUrl,
      kind: 'zhihu_summary', paragraphs, fingerprint: fingerprint(paragraphs), fetchedAt,
    })
  }
  return page
}

async function fetchPage(config: Config, fetcher: typeof fetch, request: Required<AnswersRequest>, now: () => number) {
  const url = new URL(config.apiBase + '/api/v1/content/question_answers')
  url.search = new URLSearchParams({
    QuestionUrl: request.questionUrl, Offset: String(request.offset), Limit: String(request.limit),
  }).toString()
  const signal = AbortSignal.timeout(15_000)
  let response: Response
  let payload: unknown
  try {
    response = await fetcher(url, {
      method: 'GET', redirect: 'error', signal,
      headers: {
        Authorization: 'Bearer ' + config.secret,
        'X-Request-Timestamp': String(Math.floor(now() / 1000)),
        'Content-Type': 'application/json',
      },
    })
    if (response.status >= 500) {
      await response.body?.cancel()
      throw new ApiFailure('upstream', { upstreamCode: response.status })
    }
    try { payload = await response.json() } catch (err) {
      if (err instanceof SyntaxError) throw new ApiFailure('upstream', { upstreamCode: response.status })
      throw err
    }
  } catch (err) {
    if (err instanceof ApiFailure) throw err
    if (signal.aborted || (err instanceof Error && err.name === 'TimeoutError')) throw new ApiFailure('timeout')
    throw new ApiFailure('network')
  }

  if (!isRecord(payload) || typeof payload.Code !== 'number' || !Number.isSafeInteger(payload.Code)) {
    throw new ApiFailure('upstream', { upstreamCode: response.status })
  }
  const upstreamCode = payload.Code
  switch (upstreamCode) {
    case 0:
      if (!response.ok) throw new ApiFailure('upstream', { upstreamCode: response.status })
      return mapPage(payload.Data, request.questionUrl, new Date(now()).toISOString(), response.status)
    case 10001: throw new ApiFailure('bad_request', { upstreamCode })
    case 20001: throw new ApiFailure('auth', { upstreamCode })
    case 30001: throw new ApiFailure('rate_limited', { upstreamCode })
    default: throw new ApiFailure('upstream', { upstreamCode, retryable: upstreamCode === 90001 })
  }
}

export function createAnswers(config: Config, fetcher: typeof fetch) {
  const countFetch = createDailyLimit(config.caps.answers.daily)
  const cache = new Map<string, { page: AnswersPage; expires: number }>()
  const pending = new Map<string, Promise<AnswersPage>>()
  let cooldownUntil = 0
  return async (request: Required<AnswersRequest>, now: () => number) => {
    const time = now()
    for (const [key, entry] of cache) {
      if (entry.expires > time) break
      cache.delete(key)
    }
    const key = JSON.stringify([request.questionUrl, request.offset, request.limit])
    const hit = cache.get(key)
    if (hit) return { page: hit.page, cached: true }
    const active = pending.get(key)
    if (active) return { page: await active, cached: false }
    if (time < cooldownUntil) throw new ApiFailure('rate_limited', { upstreamCode: 30001 })
    countFetch.take(time)
    const fetching = fetchPage(config, fetcher, request, now)
    pending.set(key, fetching)
    try {
      const page = await fetching
      cache.set(key, { page, expires: now() + 600_000 })
      return { page, cached: false }
    } catch (err) {
      if (err instanceof ApiFailure && err.body.error.code === 'rate_limited') cooldownUntil = now() + 60_000
      throw err
    } finally {
      pending.delete(key)
    }
  }
}
