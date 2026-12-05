import { createHmac, randomBytes } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import { COMPARE_CONTRACT, type AnswersPage, type ApiError, type CompareResult, type ModelInfo } from '../../../src/shared/compare.ts'
import { createAnswers, readAnswers } from './answers.ts'
import { ApiFailure } from './common.ts'
import { validateCompare } from './compare.ts'
import { createComparator } from './comparator.ts'
import { createModels, providers } from './models.ts'
import { statusCounts } from './product.ts'
import type { Config } from './config.ts'
import { createIpLimit } from './limits.ts'

export function clientIp(headers: IncomingHttpHeaders, proxyHeader: string | undefined, socketIp: string) {
  const value = proxyHeader && headers[proxyHeader]
  const last = Array.isArray(value) ? value.at(-1) : value
  return last?.split(',').at(-1)?.trim() || socketIp
}

// For choosing TRUSTED_PROXY_HEADER without reading logs: the last address in each header whose name looks like it
// carries a client address. Only hashes of these leave the service (see /v1/health).
export function addressHeaders(headers: IncomingHttpHeaders) {
  const found: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (!/ip|forwarded|client/i.test(name) || value === undefined) continue
    const last = (Array.isArray(value) ? value.at(-1) : value)?.split(',').at(-1)?.trim()
    if (last) found[name] = last
  }
  return found
}

const bodyLimit = 64 * 1024
type Body = string | Uint8Array | AsyncIterable<Uint8Array>
interface Request { method: string; path: string; ip: string; socketIp?: string; addresses?: Record<string, string>; body?: Body; now?: () => number }

async function readJson(body: Body | undefined): Promise<unknown> {
  if (body === undefined) return undefined
  let bytes: Uint8Array
  if (typeof body === 'string' || body instanceof Uint8Array) {
    if (Buffer.byteLength(body) > bodyLimit) throw new ApiFailure('bad_request', { status: 413 })
    bytes = typeof body === 'string' ? Buffer.from(body) : body
  } else {
    const chunks: Uint8Array[] = []
    let size = 0
    for await (const chunk of body) {
      size += chunk.byteLength
      if (size > bodyLimit) throw new ApiFailure('bad_request', { status: 413 })
      chunks.push(chunk)
    }
    bytes = Buffer.concat(chunks, size)
  }
  if (!bytes.length) return undefined
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  catch { throw new ApiFailure('bad_request') }
}

interface Health {
  contract: typeof COMPARE_CONTRACT
  service: string
  promptVersion: Config['promptVersion']
  models: (ModelInfo & { available: boolean })[]
  caps: Config['caps']
  client: { used: string; socket: string | null; proxyHeader: string | null; headers: Record<string, string> }
}
type Reply = { status: number; body: ApiError | AnswersPage | Health | CompareResult }

export function createService(config: Config, fetcher: typeof fetch, log: (line: string) => void) {
  const models = createModels(config, fetcher)
  const compare = createComparator(models, config.cacheDir, config.promptVersion)
  const answers = createAnswers(config, fetcher)
  const limitAnswers = createIpLimit(config.caps.answers.perIpPerHour)
  const limitCompare = createIpLimit(config.caps.compare.perIpPerHour)
  const salt = randomBytes(32)
  return async ({ method, path, body, ip, socketIp, addresses, now = Date.now }: Request): Promise<Reply> => {
    const start = now()
    const pathname = path.split('?', 1)[0]
    const route = ['/v1/health', '/v1/question/answers', '/v1/compare'].includes(pathname) ? pathname : 'unknown'
    const ipHash = createHmac('sha256', salt).update(ip).digest('hex')
    const short = (value: string) => createHmac('sha256', salt).update(value).digest('hex').slice(0, 12)
    let cached = false
    let model: ModelInfo | undefined
    let reply: Reply
    try {
      if (route === 'unknown') throw new ApiFailure('bad_request', { status: 404 })
      if (method !== (route === '/v1/health' ? 'GET' : 'POST')) throw new ApiFailure('bad_request', { status: 405 })
      const input = await readJson(body)
      if (route === '/v1/health') {
        reply = { status: 200, body: { contract: COMPARE_CONTRACT, service: config.version, promptVersion: config.promptVersion, models: providers.map(provider => ({
          provider, id: models.id(provider), available: models.available(provider, now()),
        })), caps: config.caps,
          // Short salted hashes only: compare them from two networks to see which source tells clients apart.
          client: { used: short(ip), socket: socketIp === undefined ? null : short(socketIp), proxyHeader: config.proxyHeader ?? null,
            headers: Object.fromEntries(Object.entries(addresses ?? {}).map(([name, value]) => [name, short(value)])) } } }
      } else if (route === '/v1/question/answers') {
        const request = readAnswers(input)
        limitAnswers(ipHash, now())
        const result = await answers(request, now)
        cached = result.cached
        reply = { status: 200, body: result.page }
      } else {
        validateCompare(input)
        limitCompare(ipHash, now())
        const result = await compare(input, now, selected => { model = selected })
        cached = result.cached
        reply = { status: 200, body: result }
      }
    } catch (err) {
      const failure = err instanceof ApiFailure ? err : new ApiFailure('internal')
      reply = { status: failure.status, body: failure.body }
    }
    const error = 'error' in reply.body ? reply.body.error : undefined
    log(JSON.stringify({
      time: new Date(start).toISOString(), route, status: reply.status, errorCode: error?.code ?? null,
      upstreamCode: error?.upstreamCode ?? (route === '/v1/question/answers' && !error && !cached ? 0 : null), ms: now() - start, cached, ipHash,
      ...(model && { provider: model.provider, model: model.id }),
      ...('cards' in reply.body && { cards: reply.body.cards.length, statuses: statusCounts(reply.body.cards) }),
      level: error?.code === 'auth' ? 'warn' : 'info',
    }))
    return reply
  }
}
