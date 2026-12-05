import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readConfig } from '../src/config.ts'
import { createService } from '../src/service.ts'

export const epoch = Date.parse('2026-03-01T15:59:59.987Z')
export const questionUrl = 'https://www.zhihu.com/question/42'
export const answersPath = '/v1/question/answers'
export const comparePath = '/v1/compare'
export const ip = '192.0.2.37'
export const emptyPage = { Code: 0, Data: { Items: [], Paging: { IsEnd: true } } }

export function env(): NodeJS.ProcessEnv {
  return { ZHIHU_ACCESS_SECRET: randomBytes(24).toString('hex'), DAILY_ANSWERS_CAP: '90', DAILY_COMPARE_CAP: '70' }
}
export const failure = (status: number, code: string, message: string, retryable: boolean, upstreamCode?: number) => ({
  status, body: { error: { code, message, retryable, ...(upstreamCode === undefined ? {} : { upstreamCode }) } },
})
export const bad = failure(400, 'bad_request', '请求参数无效。', false)
export const capped = failure(429, 'service_cap', '已达到服务请求上限。', true)
export const unavailable = failure(503, 'model_unavailable', '对照模型暂不可用。', true)

export function fixture(fetcher: typeof fetch = () => { throw new Error('意外调用上游') }, overrides: NodeJS.ProcessEnv = {}) {
  const config = readConfig({ ...env(), ...overrides })
  const clock = { ms: epoch }
  const logs: string[] = []
  let calls = 0
  const handle = createService(config, (url, init) => { ++calls; return fetcher(url, init) }, line => {
    assert.equal(line.includes(config.secret), false)
    logs.push(line)
  })
  async function request(method: string, path: string, body?: Parameters<typeof handle>[0]['body'], address = ip) {
    const reply = await handle({ method, path, body, ip: address, now: () => clock.ms })
    if ('error' in reply.body) assert.equal(JSON.stringify(reply).includes(config.secret), false)
    return reply
  }
  const post = (path: string, input: unknown, address = ip) => request('POST', path, JSON.stringify(input), address)
  return { config, request, post, clock, logs, calls: () => calls }
}
