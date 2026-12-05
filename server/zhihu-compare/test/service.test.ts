import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { COMPARE_CONTRACT, MAX_SIDE_CHARS, type SideText } from '../../../src/shared/compare.ts'
import { fingerprint } from '../src/common.ts'
import { readConfig } from '../src/config.ts'
import { addressHeaders, clientIp, createService } from '../src/service.ts'
import { answersPath, bad, capped, comparePath, emptyPage, env, epoch, failure, fixture, ip, questionUrl, unavailable } from './fixture.ts'

function side(text: string): SideText {
  return { kind: 'self_written', paragraphs: [text], fingerprint: fingerprint([text]) }
}
const a = side('甲侧材料')
const b = side('乙侧材料')
const compare = { contract: COMPARE_CONTRACT, a, b }
const mismatch = failure(400, 'fingerprint_mismatch', '文本指纹校验失败。', false)
const same = failure(400, 'same_answer', '请选择两篇不同的回答。', false)
const different = failure(400, 'not_same_question', '无法确认两篇摘要来自同一问题。', false)
const summaryA: SideText = { ...a, kind: 'zhihu_summary', questionUrl, answerId: '407' }
const summaryB: SideText = { ...b, kind: 'zhihu_summary', questionUrl: 'http://zhihu.com/question/42/answer/170', answerId: '170' }

for (const [name, changes, expected] of [
  ['1 契约先于指纹', { contract: 'unknown', a: { ...a, fingerprint: '' } }, bad],
  ['2 没有甲侧', { a: null }, bad],
  ['2 非法来源', { a: { ...a, kind: 'unknown' } }, bad],
  ['2 没有段落', { a: { ...a, paragraphs: [] } }, bad],
  ['2 段落不是数组', { a: { ...a, paragraphs: '文本' } }, bad],
  ['2 段落不是字符串', { a: { ...a, paragraphs: [1] } }, bad],
  ['2 空段落', { a: { ...a, paragraphs: ['甲', ''] } }, bad],
  ['2 需要规范化', { b: { ...b, paragraphs: ['乙　　侧'] } }, bad],
  ['2 段落内含换行', { b: { ...b, paragraphs: ['乙\n侧'] } }, bad],
  ['2 超长', { b: side('甲'.repeat(MAX_SIDE_CHARS + 1)) }, bad],
  ['2 一侧指纹不符但另一侧缺提供方', { a: { ...a, fingerprint: '' }, b: { ...b, kind: 'excerpt', provider: '　 ' } }, bad],
  ['3 缺少指纹', { a: { ...a, fingerprint: undefined } }, mismatch],
  ['3 指纹错误先于同回答', { a: { ...a, fingerprint: b.fingerprint }, b }, mismatch],
  ['4 不同回答 ID 但文本相同', { a: summaryA, b: { ...summaryA, answerId: '170' } }, same],
  ['4 同回答 ID 先于不同题', { a: summaryA, b: { ...summaryB, questionUrl: questionUrl + '1', answerId: '407' } }, same],
  ['5 两篇平台摘要来自不同问题', { a: summaryA, b: { ...summaryB, questionUrl: questionUrl + '1' } }, different],
  ['5 两篇平台摘要缺少有效问题', { a: { ...summaryA, questionUrl: '' }, b: { ...summaryB, questionUrl: 'invalid' } }, different],
  ['同题摘要通过', { a: summaryA, b: summaryB }, unavailable],
  ['粘贴节选可与摘要对照', { a: summaryA, b: { ...b, kind: 'excerpt', provider: '读者' } }, unavailable],
  ['恰好 6000 个 UTF-16 单元', { a: side('学'.repeat(MAX_SIDE_CHARS)) }, unavailable],
  ['自撰文本不需要回答 ID', {}, unavailable],
  ['未知模型选项', { options: { model: 'unknown' } }, bad],
] as const) {
  test('compare ' + name, async () => {
    const f = fixture(undefined, { DAILY_COMPARE_CAP: '0' })
    assert.deepEqual(await f.post(comparePath, { ...compare, ...changes }), expected)
    assert.equal(f.calls(), 0)
  })
}

const page = { status: 200, body: { questionUrl, isEnd: true, items: [] } }
test('按 IP 滚动一小时，第 N+1 次拦截；两个能力独立计数', async () => {
  const f = fixture(async () => Response.json(emptyPage), { PER_IP_ANSWERS_PER_HOUR: '2', PER_IP_COMPARE_PER_HOUR: '1', DAILY_COMPARE_CAP: '0' })
  const answers = (address = ip) => f.post(answersPath, { questionUrl }, address)
  assert.deepEqual(await answers(), page)
  f.clock.ms += 1_000
  assert.deepEqual(await answers(), page)
  assert.deepEqual(await answers(), capped)
  assert.deepEqual(await answers('192.0.2.83'), page)
  assert.deepEqual(await f.post(comparePath, compare), unavailable)
  assert.deepEqual(await f.post(comparePath, compare), capped)
  f.clock.ms = epoch + 3_599_999
  assert.deepEqual(await answers(), capped)
  f.clock.ms++
  assert.deepEqual(await answers(), page)
  assert.deepEqual(await answers(), capped)
  assert.equal(f.calls(), 2)
})

test('摘要日额度只计上游请求，用尽后缓存仍可读', async () => {
  const f = fixture(async () => Response.json(emptyPage), { DAILY_ANSWERS_CAP: '2' })
  const answers = (offset: number) => f.post(answersPath, { questionUrl, offset })
  assert.deepEqual(await answers(0), page)
  assert.deepEqual(await answers(0), page)
  assert.equal(f.calls(), 1)
  assert.deepEqual(await answers(10), page)
  assert.deepEqual(await answers(20), capped)
  assert.deepEqual(await answers(0), page)
  assert.equal(f.calls(), 2)
})

test('北京零点重置摘要日额度，零点前跨 IP 的新页仍拦截', async () => {
  const f = fixture(async () => Response.json(emptyPage), { DAILY_ANSWERS_CAP: '1' })
  const other = '192.0.2.83'
  f.clock.ms = Date.parse('2026-03-01T15:59:59.999Z')
  assert.deepEqual(await f.post(answersPath, { questionUrl }), page)
  assert.deepEqual(await f.post(answersPath, { questionUrl, offset: 10 }, other), capped)
  assert.equal(f.calls(), 1)
  f.clock.ms++
  assert.deepEqual(await f.post(answersPath, { questionUrl, offset: 10 }, other), page)
  assert.deepEqual(await f.post(answersPath, { questionUrl, offset: 20 }), capped)
  assert.equal(f.calls(), 2)
})

test('没有可用模型时仍检查 compare 的 IP 小时额度', async () => {
  const f = fixture(undefined, { DAILY_COMPARE_CAP: '0', PER_IP_COMPARE_PER_HOUR: '1' })
  assert.deepEqual(await f.post(comparePath, {}), bad)
  assert.deepEqual(await f.post(comparePath, compare), unavailable)
  assert.deepEqual(await f.post(comparePath, compare), capped)
  assert.deepEqual(await f.post(comparePath, compare, '192.0.2.83'), unavailable)
  assert.equal(f.calls(), 0)
})

test('health 无上游或用量，公开两个能力的配置上限', async () => {
  const f = fixture(async () => Response.json(emptyPage), { DAILY_ANSWERS_CAP: '1', DAILY_COMPARE_CAP: '1' })
  const health = {
    status: 200, body: { contract: 'suzhi-compare/1', service: 'dev', promptVersion: 'cmp-1', models: [
      { provider: 'zhida', id: 'zhida-fast-1p5', available: true }, { provider: 'glm', id: '', available: false },
    ], caps: {
      answers: { perIpPerHour: 30, daily: 1 }, compare: { perIpPerHour: 20, daily: 1 },
    } },
  }
  const read = async () => {
    const { body, ...rest } = await f.request('GET', '/v1/health') as unknown as { status: number; body: Record<string, unknown> }
    const { client, ...others } = body
    return [{ ...rest, body: others }, client] as const
  }
  const [first, client] = await read()
  assert.deepEqual(first, health)
  // The fixture passes only the derived address: one 12-hex hash, no socket address, no headers.
  assert.match((client as { used: string }).used, /^[0-9a-f]{12}$/)
  assert.deepEqual({ ...(client as object), used: 'h' }, { used: 'h', socket: null, proxyHeader: null, headers: {} })
  assert.equal(f.calls(), 0)
  assert.deepEqual(await f.post(answersPath, { questionUrl }), page)
  assert.deepEqual(await f.post(comparePath, { ...compare, options: { model: 'glm' } }), unavailable)
  assert.deepEqual(await read(), [health, client])
  assert.equal(f.calls(), 1)
})

test('addressHeaders 只取名称像客户端地址的头的末项；健康页只公开它们的短哈希', async () => {
  assert.deepEqual(addressHeaders({ 'x-forwarded-for': '198.51.100.7, 203.0.113.9', 'x-real-ip': '203.0.113.9', host: 'a', 'user-agent': 'b' }),
    { 'x-forwarded-for': '203.0.113.9', 'x-real-ip': '203.0.113.9' })
  const config = readConfig(env())
  const handle = createService(config, () => { throw new Error('no upstream') }, () => {})
  const reply = await handle({ method: 'GET', path: '/v1/health', ip: '203.0.113.9', socketIp: '10.0.0.1',
    addresses: { 'x-forwarded-for': '203.0.113.9', 'x-real-ip': '198.51.100.7' } })
  const client = (reply.body as unknown as { client: { used: string; socket: string; headers: Record<string, string> } }).client
  assert.equal(client.headers['x-forwarded-for'], client.used)
  assert.notEqual(client.headers['x-real-ip'], client.used)
  assert.notEqual(client.socket, client.used)
  assert.equal(JSON.stringify(reply.body).includes('203.0.113.9') || JSON.stringify(reply.body).includes('10.0.0.1'), false)
})

test('UTF-8 请求体按字节限制，分块流在超限处停止', async () => {
  const f = fixture(undefined, { DAILY_COMPARE_CAP: '0' })
  const json = JSON.stringify({ ...compare, note: '中文' })
  const full = json + ' '.repeat(65_536 - Buffer.byteLength(json))
  assert.deepEqual(await f.request('POST', comparePath, full), unavailable)
  const tooLarge = failure(413, 'bad_request', '请求参数无效。', false)
  assert.deepEqual(await f.request('POST', comparePath, full + ' '), tooLarge)
  async function* chunks() {
    yield Buffer.alloc(32_768)
    yield Buffer.alloc(32_769)
    assert.fail('超限后又读取了下一块')
  }
  assert.deepEqual(await f.request('POST', answersPath, chunks()), tooLarge)
  assert.deepEqual(await f.request('POST', comparePath, Buffer.from([0xff])), bad)
  assert.deepEqual(await f.request('POST', comparePath, '{'), bad)
  assert.deepEqual(await f.request('POST', comparePath), bad)
  assert.equal(f.calls(), 0)
})

test('只信任配置的头；取最后一个地址，缺失时使用套接字地址', () => {
  const headers = { 'x-forwarded-for': '192.0.2.1, 192.0.2.2', 'x-platform-ip': ' 192.0.2.3 ' }
  assert.equal(clientIp(headers, undefined, ip), ip)
  assert.equal(clientIp(headers, 'x-platform-ip', ip), '192.0.2.3')
  assert.equal(clientIp(headers, 'x-forwarded-for', ip), '192.0.2.2')
  assert.equal(clientIp({ 'x-platform-ip': ['192.0.2.1', '192.0.2.2, 192.0.2.3 '] }, 'x-platform-ip', ip), '192.0.2.3')
  assert.equal(clientIp({ 'x-platform-ip': '192.0.2.1, ' }, 'x-platform-ip', ip), ip)
  assert.equal(clientIp({}, 'x-platform-ip', ip), ip)
})

test('服务启动和测试脚本定向关闭 MODULE_TYPELESS_PACKAGE_JSON 警告', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'))
  assert.equal(scripts['zhihu:server'], 'node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON server/zhihu-compare/src/main.ts')
  assert.equal(scripts['zhihu:server:test'], 'node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test server/zhihu-compare/test/*.test.ts')
})

test('每次请求记录一行结构化日志，动态路径和上游消息不进入日志或错误', async () => {
  const f = fixture(async () => {
    f.clock.ms += 17
    return Response.json({ Code: 20001, Message: f.config.secret + questionUrl + a.paragraphs[0] })
  })
  assert.deepEqual(await f.post(answersPath + '?url=' + questionUrl, { questionUrl }), failure(502, 'auth', '知乎服务鉴权失败。', false, 20001))
  assert.deepEqual(await f.request('GET', '/' + f.config.secret), failure(404, 'bad_request', '请求参数无效。', false))
  assert.deepEqual(await f.request('GET', comparePath), failure(405, 'bad_request', '请求参数无效。', false))
  assert.equal(f.logs.length, 3)
  const records = f.logs.map(line => JSON.parse(line))
  const ipHash = records[0].ipHash
  assert.match(ipHash, /^[\da-f]{64}$/)
  const start = new Date(epoch).toISOString()
  const end = new Date(epoch + 17).toISOString()
  assert.deepEqual(records, [
    { time: start, route: answersPath, status: 502, errorCode: 'auth', upstreamCode: 20001, ms: 17, cached: false, ipHash, level: 'warn' },
    { time: end, route: 'unknown', status: 404, errorCode: 'bad_request', upstreamCode: null, ms: 0, cached: false, ipHash, level: 'info' },
    { time: end, route: comparePath, status: 405, errorCode: 'bad_request', upstreamCode: null, ms: 0, cached: false, ipHash, level: 'info' },
  ])
  for (const line of f.logs) for (const hidden of ['\n', ip, questionUrl, a.paragraphs[0], 'Authorization']) {
    assert.equal(line.includes(hidden), false)
  }
})

for (const name of ['ZHIHU_ACCESS_SECRET', 'DAILY_ANSWERS_CAP', 'DAILY_COMPARE_CAP']) {
  test('缺少必填配置 ' + name, () => {
    const config = env()
    delete config[name]
    assert.throws(() => readConfig(config), {
      message: name === 'ZHIHU_ACCESS_SECRET' ? '请设置有效的 ZHIHU_ACCESS_SECRET。' : name + ' 必须设置为非负安全整数。',
    })
  })
}
test('可选配置读取、默认值和零上限', () => {
  const environment = env()
  const defaults = readConfig(environment)
  assert.equal(defaults.port, 3000)
  assert.equal(defaults.promptVersion, 'cmp-1')
  assert.equal(defaults.apiBase, 'https://developer.zhihu.com')
  assert.equal(defaults.cacheDir, undefined)
  assert.equal(defaults.proxyHeader, undefined)
  const custom = readConfig({ ...environment, PORT: '8234', TRUSTED_PROXY_HEADER: 'X-Platform-IP', CACHE_DIR: 'cache',
    ZHIHU_API_BASE: 'https://upstream.invalid', PER_IP_ANSWERS_PER_HOUR: '0', DAILY_COMPARE_CAP: '0' })
  assert.equal(custom.port, 8234)
  assert.equal(custom.apiBase, 'https://upstream.invalid')
  assert.equal(custom.cacheDir, 'cache')
  assert.equal(custom.proxyHeader, 'x-platform-ip')
  assert.deepEqual(custom.caps, { answers: { perIpPerHour: 0, daily: 90 }, compare: { perIpPerHour: 20, daily: 0 } })
  assert.throws(() => readConfig({ ...environment, DAILY_COMPARE_CAP: '1.5' }), { message: 'DAILY_COMPARE_CAP 必须设置为非负安全整数。' })
})

test('服务启动配置拒绝未知或空的提示词版本', () => {
  for (const value of ['cmp-5', '', 'toString', ' cmp-1']) {
    assert.throws(() => readConfig({ ...env(), PROMPT_VERSION: value }), { message: 'PROMPT_VERSION 必须为 cmp-1、cmp-2、cmp-3 或 cmp-4。' })
  }
})
