import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { COMPARE_CONTRACT, type CompareResult, type SideText } from '../../../src/shared/compare.ts'
import { createCache } from '../src/cache.ts'
import { ApiFailure, fingerprint } from '../src/common.ts'
import { parseCards } from '../src/parse.ts'
import { comparePrompt } from '../src/prompt.ts'
import { capped, comparePath, epoch, fixture, unavailable } from './fixture.ts'

const probe = JSON.parse(readFileSync(new URL('./fixtures/demo-probe.json', import.meta.url), 'utf8'))
const glm = { LLM_API_KEY: 'fake-private-glm-token', LLM_BASE_URL: 'https://glm.invalid/v4/', LLM_MODEL: 'glm-test' }
const side = (paragraphs: string[]): SideText => ({ kind: 'self_written', paragraphs, fingerprint: fingerprint(paragraphs) })
const a = side(probe.a), b = side(probe.b)
const input = { contract: COMPARE_CONTRACT, a, b }
const second = { ...input, a: side(['第二次使用不同的输入。']) }
const third = { ...input, a: side(['第三次使用不同的输入。']) }
const raw = JSON.parse(probe.response.choices[0].message.content).cards[0]
function upstream(content: unknown, model = 'upstream-version') {
  return { model, choices: [{ message: { content } }], usage: { prompt_tokens: 7, completion_tokens: 11, completion_tokens_details: { reasoning_tokens: 3 } } }
}
const empty = () => Response.json(upstream('{"cards":[]}'))
type Fixture = ReturnType<typeof fixture>
async function result(f: Fixture, body: unknown = input): Promise<CompareResult> {
  const reply = await f.post(comparePath, body)
  assert.equal(reply.status, 200)
  assert.ok('cards' in reply.body)
  return reply.body
}

test('自撰演示探针的四卡经过真实服务路径核对，直答只发官方三字段', async () => {
  const f = fixture(async (url, init) => {
    assert.equal(String(url), 'https://developer.zhihu.com/v1/chat/completions')
    assert.equal(init?.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.deepEqual(init.headers, { Authorization: 'Bearer ' + f.config.secret, 'Content-Type': 'application/json',
      'X-Request-Timestamp': String(Math.floor(epoch / 1000)) })
    assert.deepEqual(JSON.parse(String(init.body)), { model: 'zhida-fast-1p5', stream: false, messages: comparePrompt(a, b) })
    f.clock.ms += 37
    return Response.json(probe.response)
  })
  const r = await result(f)
  assert.deepEqual(r.cards.map(c => [c.id, c.relation, c.status]), [
    ['c1', 'different_conditions', 'verified'], ['c2', 'insufficient', 'verified'],
    ['c3', 'different_conditions', 'verified'], ['c4', 'different_conditions', 'verified'],
  ])
  for (const card of r.cards) for (const name of ['a', 'b'] as const) for (const q of card[name].quotes) {
    assert.equal(input[name].paragraphs[q.para].slice(q.start, q.end), q.text)
  }
  assert.deepEqual(r.model, { provider: 'zhida', id: 'zhida-fast-1p5', version: 'zhida-fast-1p5' })
  assert.deepEqual(r.usage, { calls: 1, input_tokens: null, output_tokens: null, thinking_tokens: null })
  assert.equal(r.ms, 37)
  assert.equal(r.key, '89bdd86d603dbf08a9160152dc9d1d13d1b774d20cef94e5efa8210dfb18ad51')
  const log = JSON.parse(f.logs[0])
  assert.deepEqual([log.model, log.provider, log.cards, log.statuses, log.ms],
    ['zhida-fast-1p5', 'zhida', 4, { verified: 4, partial: 0, unverified: 0 }, 37])
  assert.equal(f.logs[0].includes(a.paragraphs[0]), false)
  assert.equal(f.logs[0].includes(r.cards[0].issue), false)
})

test('Markdown 包裹、多余字段、固定段号与缺省段号；外部链接由 verify 判定', async () => {
  const repeated = '这是一条重复出现的原文'
  const pos = { addressed: true, claim: '', scope: [], conditions: [], quotes: [{ para: 2, text: repeated, ignored: 'x' }] }
  const c = { issue: '', why: '', relation: 'agree', extra: 8, a: { ...pos, claim: '见 https://extra.invalid' },
    b: { ...pos, quotes: [{ text: '这是乙侧的原文' }] } }
  const f = fixture(async () => Response.json(upstream('\u0060\u0060\u0060json\n' + JSON.stringify({ cards: [c] }) + '\n\u0060\u0060\u0060')))
  const r = await result(f, { ...input, a: side([repeated, repeated]), b: side(['这是乙侧的原文']) })
  assert.deepEqual(r.cards[0].a.quotes, [{ side: 'A', para: 1, start: 0, end: repeated.length, text: repeated }])
  assert.deepEqual(r.cards[0].b.quotes, [{ side: 'B', para: 0, start: 0, end: 7, text: '这是乙侧的原文' }])
  assert.deepEqual(r.cards[0].gaps, [{ side: 'A', code: 'outside_source', detail: '判断引用了两侧原文都没有的链接。' }])
  assert.equal(r.cards[0].status, 'partial')
  assert.equal('extra' in r.cards[0], false)
})

test('严格验证输出各层，空卡片合法', () => {
  const bad = [null, [], { cards: {} }, { cards: Array(6).fill(raw) }, ...[null, { ...raw, why: 1 }, { ...raw, issue: null }, { ...raw, relation: 'toString' },
    { ...raw, a: null }, ...[{ addressed: 1 }, { claim: false }, { conditions: [1] }, { scope: {} }, { quotes: 'x' },
      { quotes: [{ text: 1 }] }, ...[null, '1', 0, -1, 1.5].map(para => ({ quotes: [{ para, text: '' }] }))].map(fields =>
      ({ ...raw, b: { ...raw.b, ...fields } }))].map(card => ({ cards: [card] }))]
  for (const value of bad) assert.throws(() => parseCards(JSON.stringify(value)), (err: unknown) =>
    err instanceof ApiFailure && err.body.error.code === 'model_output_invalid')
  assert.deepEqual(parseCards('{"cards":[]}'), [])
})

test('cmp-3 输出须带非空 analysis 和有效 core_relation，首卡关系须与之相同', () => {
  const reply = (fields: object) => JSON.stringify({ analysis: '双方前提不同。', core_relation: raw.relation, cards: [raw], ...fields })
  assert.deepEqual(parseCards(reply({}), true), parseCards(JSON.stringify({ cards: [raw] })))
  assert.deepEqual(parseCards(reply({ cards: [], core_relation: 'insufficient' }), true), [])
  const other = raw.relation === 'agree' ? 'insufficient' : 'agree'
  // No cards with a relation other than insufficient breaks the prompt's rule for "nothing to compare".
  assert.notEqual(raw.relation, 'insufficient')
  for (const fields of [{ cards: [] }, { analysis: undefined }, { analysis: '' }, { analysis: ' \n' }, { analysis: 1 }, { core_relation: undefined },
    { core_relation: 'toString' }, { core_relation: '' }, { core_relation: other }, { cards: [raw, { ...raw, relation: other }], core_relation: other }]) {
    assert.throws(() => parseCards(reply(fields), true), (err: unknown) => err instanceof ApiFailure && err.body.error.code === 'model_output_invalid')
  }
  // Only the first card has to repeat core_relation.
  assert.deepEqual(parseCards(reply({ cards: [raw, { ...raw, relation: other }] }), true).map(card => card.relation), [raw.relation, other])
  // cmp-1 and cmp-2 ignore the two fields.
  assert.deepEqual(parseCards(reply({ core_relation: other }), false), parseCards(JSON.stringify({ cards: [raw] })))
})

for (const version of ['cmp-3', 'cmp-4'] as const) {
  test(version + ' 首卡与核心关系不符时同一请求重试一次，两次不符则不缓存并报格式错误', async () => {
    const mismatch = JSON.stringify({ analysis: '双方前提不同。', core_relation: raw.relation === 'agree' ? 'insufficient' : 'agree', cards: [raw] })
    const valid = JSON.stringify({ analysis: '双方前提不同。', core_relation: raw.relation, cards: [raw] })
    for (const replies of [[mismatch, valid], [mismatch, mismatch, valid]]) {
      const bodies: string[] = []
      const f = fixture(async (_, init) => { bodies.push(String(init?.body)); return Response.json(upstream(replies[bodies.length - 1])) },
        { PROMPT_VERSION: version })
      const reply = await f.post(comparePath, input)
      assert.deepEqual(bodies, [bodies[0], bodies[0]])
      assert.deepEqual(JSON.parse(bodies[0]).messages, comparePrompt(a, b, version))
      if (replies.length === 2) {
        assert.equal(reply.status, 200)
        assert.ok('cards' in reply.body)
        assert.deepEqual([reply.body.configVersion, reply.body.cards.length, reply.body.cards[0].relation, reply.body.usage?.calls],
          [version, 1, raw.relation, 2])
      } else {
        assert.equal(reply.status, 502)
        assert.ok('error' in reply.body)
        assert.equal(reply.body.error.code, 'model_output_invalid')
        // The failure was not cached: the next request reaches the model again and its valid reply is used.
        const again = await result(f)
        assert.deepEqual([again.cached, again.cards[0].relation, bodies.length], [false, raw.relation, 3])
      }
    }
  })
}

test('cmp-3 首卡关系与核心关系相同、但一方未表态时不重试，验引把输出关系改为材料不足', async () => {
  const card = { ...raw, relation: 'agree', b: { ...raw.b, addressed: false, claim: '', quotes: [] } }
  let calls = 0
  const f = fixture(async () => { calls++; return Response.json(upstream(JSON.stringify({ analysis: '乙没有表态。', core_relation: 'agree', cards: [card] }))) },
    { PROMPT_VERSION: 'cmp-3' })
  const r = await result(f)
  assert.deepEqual([calls, r.usage?.calls, r.cards.map(c => c.relation)], [1, 1, ['insufficient']])
})

test('cmp-4 核心关系不是材料不足却没有卡片时，用同一请求重试一次', async () => {
  const replies = [{ analysis: '双方前提不同。', core_relation: 'different_conditions', cards: [] },
    { analysis: '双方前提不同。', core_relation: raw.relation, cards: [raw] }]
  const bodies: string[] = []
  const f = fixture(async (_, init) => { bodies.push(String(init?.body)); return Response.json(upstream(JSON.stringify(replies[bodies.length - 1]))) },
    { PROMPT_VERSION: 'cmp-4' })
  const r = await result(f)
  assert.deepEqual(bodies, [bodies[0], bodies[0]])
  assert.deepEqual([r.usage?.calls, r.cards.map(c => c.relation)], [2, [raw.relation]])
})

test('格式修复使用同一请求，累加两次 GLM 用量', async () => {
  const bodies: unknown[] = []
  const f = fixture(async (url, init) => {
    assert.equal(url, 'https://glm.invalid/v4/chat/completions')
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + glm.LLM_API_KEY)
    bodies.push(JSON.parse(String(init?.body)))
    return Response.json(upstream(bodies.length === 1 ? '{"cards":false}' : '{"cards":[]}'))
  }, glm)
  const r = await result(f, { ...input, options: { model: 'glm' } })
  const body = { model: 'glm-test', messages: comparePrompt(a, b), stream: false,
    thinking: { type: 'disabled' }, response_format: { type: 'json_object' } }
  assert.deepEqual(bodies, [body, body])
  assert.deepEqual(r.usage, { calls: 2, input_tokens: 14, output_tokens: 22, thinking_tokens: 6 })
  assert.deepEqual(r.cards, [])
})

test('LLM_THINKING 可启用 GLM 思考，直答仍只发送官方三字段', async () => {
  const bodies: unknown[] = []
  const f = fixture(async (_, init) => { bodies.push(JSON.parse(String(init?.body))); return empty() },
    { ...glm, LLM_THINKING: 'enabled' })
  await result(f, { ...input, options: { model: 'glm' } })
  await result(f, { ...input, options: { model: 'zhida' } })
  const common = { messages: comparePrompt(a, b), stream: false }
  assert.deepEqual(bodies, [
    { ...common, model: 'glm-test', thinking: { type: 'enabled' }, response_format: { type: 'json_object' } },
    { ...common, model: 'zhida-fast-1p5' },
  ])
})

test('直答格式修复复用相同请求并保留成功响应的版本', async () => {
  const bodies: string[] = []
  const f = fixture(async (_, init) => {
    bodies.push(String(init?.body))
    return bodies.length === 1 ? Response.json(upstream('无有效 JSON')) : Response.json(probe.response)
  }, { ...glm, DAILY_COMPARE_CAP: '2' })
  const r = await result(f)
  assert.deepEqual(bodies, [bodies[0], bodies[0]])
  assert.deepEqual(r.cards.map(c => c.status), Array(4).fill('verified'))
  assert.deepEqual([r.model.provider, r.model.version, r.usage?.calls], ['zhida', 'zhida-fast-1p5', 2])
})

test('连续两次不合格不缓存；重试单独扣费', async () => {
  const f = fixture(async () => Response.json(upstream(null)), { DAILY_COMPARE_CAP: '2' })
  const reply = await f.post(comparePath, input)
  assert.deepEqual(reply, { status: 502, body: { error: { code: 'model_output_invalid', message: '模型连续两次未返回有效的对照卡片。', retryable: true } } })
  assert.deepEqual(await f.post(comparePath, input), unavailable)
  assert.equal(f.calls(), 2)
  const last = fixture(async () => Response.json(upstream('invalid')), { DAILY_COMPARE_CAP: '1', ...glm })
  assert.deepEqual(await last.post(comparePath, input), capped)
  assert.equal(last.calls(), 1)
})

for (const [status, payload, expected, http, code] of [
  [401, null, 'auth', 502, 401], [403, {}, 'auth', 502, 403], [200, { Code: 20001 }, 'auth', 502, 20001],
  [429, 'busy', 'rate_limited', 429, 429], [200, { Code: 30001 }, 'rate_limited', 429, 30001],
  [404, { error: { code: 'model_not_found' } }, 'model_unavailable', 503, 'model_not_found'],
  [400, { error: { code: 'missing_required_parameter' } }, 'model_unavailable', 503, 'missing_required_parameter'],
  [503, {}, 'upstream', 502, 503], [200, { Code: 90001 }, 'upstream', 502, 90001],
  [400, { error: { code: 'fake-private-glm-token' } }, 'upstream', 502, 400],
  [200, 'non-JSON', 'upstream', 502, 200],
] as const) {
  test('直答错误 ' + expected + ' / ' + code, async () => {
    const f = fixture(async () => typeof payload === 'string' ? new Response(payload, { status })
      : Response.json({ ...payload, message: f.config.secret + glm.LLM_API_KEY }, { status }), glm)
    const reply = await f.post(comparePath, input)
    assert.ok('error' in reply.body)
    assert.deepEqual([reply.status, reply.body.error.code, reply.body.error.upstreamCode], [http, expected, code])
    assert.equal(f.calls(), 1)
    assert.equal(JSON.stringify([reply, f.logs]).includes(glm.LLM_API_KEY), false)
    assert.equal(JSON.parse(f.logs[0]).provider, 'zhida')
  })
}
for (const [name, expected, status] of [['TypeError', 'network', 502], ['TimeoutError', 'timeout', 504]] as const) {
  test('连接异常映射为 ' + expected, async () => {
    const f = fixture(async () => { throw Object.assign(new Error(glm.LLM_API_KEY + f.config.secret), { name }) }, glm)
    const reply = await f.post(comparePath, input)
    assert.ok('error' in reply.body)
    assert.deepEqual([reply.status, reply.body.error.code, reply.body.error.retryable], [status, expected, true])
    assert.equal(JSON.stringify([reply, f.logs]).includes(glm.LLM_API_KEY), false)
    assert.equal(f.calls(), 1)
  })
}

test('GLM 上游回显的鉴权内容不进入服务日志和错误', async () => {
  const f = fixture(async () => Response.json({ error: { code: glm.LLM_API_KEY, message: 'Bearer ' + glm.LLM_API_KEY } }, { status: 401 }), glm)
  const reply = await f.post(comparePath, { ...input, options: { model: 'glm' } })
  assert.deepEqual(reply, { status: 502, body: { error: { code: 'auth', message: 'GLM 服务鉴权失败。', retryable: false, upstreamCode: 401 } } })
  assert.equal(JSON.stringify([reply, f.logs]).includes(glm.LLM_API_KEY), false)
  assert.equal(JSON.parse(f.logs[0]).provider, 'glm')
  assert.equal(f.calls(), 1)
})

test('冷却时强制直答被拒，auto 下一次选 GLM；健康状态随 60 秒边界恢复', async () => {
  const f = fixture(async () => f.calls() === 1 ? Response.json({ Code: 30001 }) : empty(), glm)
  const health = async () => {
    const { body } = await f.request('GET', '/v1/health')
    assert.ok('models' in body)
    return body.models.map(m => m.available)
  }
  assert.deepEqual(await health(), [true, true])
  assert.equal((await f.post(comparePath, input)).status, 429)
  assert.deepEqual(await health(), [false, true])
  f.clock.ms += 59_999
  assert.equal((await f.post(comparePath, { ...input, options: { model: 'zhida' } })).status, 429)
  assert.equal((await result(f)).model.provider, 'glm')
  f.clock.ms++
  assert.deepEqual(await health(), [true, true])
  assert.equal((await result(f, second)).model.provider, 'zhida')
  assert.equal(f.calls(), 3)
})

test('日额度耗尽先查两种缓存，强制与 auto 选择遵守北京时间', async () => {
  const f = fixture(async () => empty(), { ...glm, DAILY_COMPARE_CAP: '1', DAILY_GLM_CAP: '1' })
  const r = await result(f)
  f.clock.ms++
  assert.deepEqual(await result(f), { ...r, cached: true })
  const s = await result(f, second)
  assert.equal(s.model.provider, 'glm')
  assert.deepEqual(await result(f, second), { ...s, cached: true })
  assert.deepEqual(await f.post(comparePath, third), unavailable)
  assert.deepEqual(await f.post(comparePath, { ...third, options: { model: 'glm' } }), capped)
  assert.equal(f.calls(), 2)
  f.clock.ms = Date.parse('2026-03-01T16:00:00Z')
  assert.equal((await result(f, third)).model.provider, 'zhida')
  assert.equal(f.calls(), 3)
})

test('auto 在两个缓存都存在时先取直答；上游版本不参与键', async () => {
  const f = fixture(async () => empty(), glm)
  const g = await result(f, { ...input, options: { model: 'glm' } })
  const z = await result(f, { ...input, options: { model: 'zhida' } })
  assert.notEqual(z.key, g.key)
  assert.deepEqual(await result(f), { ...z, cached: true })
  assert.equal(z.model.version, 'upstream-version')
  assert.equal(f.calls(), 2)
})

test('GLM 只对 HTTP 429、5xx 退避，最多两次，每次占自己的额度', async () => {
  const f = fixture(async () => f.calls() < 3 ? new Response('busy', { status: f.calls() === 1 ? 429 : 503 }) : empty(),
    { ...glm, DAILY_GLM_CAP: '3' })
  const r = await result(f, { ...input, options: { model: 'glm' } })
  assert.equal(r.usage?.calls, 3)
  assert.deepEqual(await f.post(comparePath, { ...second, options: { model: 'glm' } }), capped)
  assert.equal((await result(f, second)).model.provider, 'zhida')
  const exhausted = fixture(async () => new Response(null, { status: 429 }), glm)
  const reply = await exhausted.post(comparePath, { ...input, options: { model: 'glm' } })
  assert.ok('error' in reply.body)
  assert.deepEqual([reply.status, reply.body.error.code, exhausted.calls()], [429, 'rate_limited', 3])
})

test('落盘、重启、损坏 JSON、七天边界', async t => {
  const dir = await mkdtemp('server/zhihu-compare/test/cache-')
  t.after(() => rm(dir, { recursive: true, force: true }))
  const create = () => fixture(async () => empty(), { CACHE_DIR: dir })
  const initial = create()
  const r = await result(initial)
  const path = join(dir, r.key + '.json')
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), r)
  const cold = create()
  cold.clock.ms += 7 * 86_400_000 - 1
  assert.deepEqual(await result(cold), { ...r, cached: true })
  assert.equal(cold.calls(), 0)
  cold.clock.ms++
  assert.equal((await result(cold)).cached, false)
  assert.equal(cold.calls(), 1)
  await writeFile(path, 'broken JSON')
  const broken = create()
  assert.deepEqual(await result(broken), r)
  assert.equal(broken.calls(), 1)
})

test('各提示词版本使用各自的消息、健康状态、结果版本和磁盘缓存键', async t => {
  const dir = await mkdtemp('server/zhihu-compare/test/cache-')
  t.after(() => rm(dir, { recursive: true, force: true }))
  for (const [version, key] of [
    ['cmp-1', '89bdd86d603dbf08a9160152dc9d1d13d1b774d20cef94e5efa8210dfb18ad51'],
    ['cmp-2', 'de28de68de927b21da575446406db851dbb199eb988b9637e369c142b273a46a'],
    ['cmp-3', '924ea1e0876f279139fba674c012b2510d71a6b27f21411979deeb82ab80eaf8'],
    ['cmp-4', '65e714dcc505e031af338e05d4d2b426a77f82af2010d8ac60dafb1080122b08'],
  ] as const) {
    const config = { PROMPT_VERSION: version, CACHE_DIR: dir }
    const f = fixture(async (_, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)).messages, comparePrompt(a, b, version))
      return version === 'cmp-3' || version === 'cmp-4' ? Response.json(upstream('{"analysis":"无可比较的议题。","core_relation":"insufficient","cards":[]}')) : empty()
    }, config)
    const { body } = await f.request('GET', '/v1/health')
    assert.ok('promptVersion' in body)
    assert.equal(body.promptVersion, version)
    const r = await result(f)
    assert.deepEqual([r.configVersion, r.key, r.cached, f.calls()], [version, key, false, 1])
    const restart = fixture(undefined, config)
    assert.deepEqual(await result(restart), { ...r, cached: true })
    assert.equal(restart.calls(), 0)
  }
})

test('LRU 访问刷新顺序，容量 500', async () => {
  const cache = createCache()
  const r = await result(fixture(async () => empty()))
  for (let i = 0; i < 500; i++) await cache.set({ ...r, key: String(i) })
  assert.equal((await cache.get('0', epoch))?.key, '0')
  await cache.set({ ...r, key: '500' })
  assert.equal(await cache.get('1', epoch), undefined)
  assert.equal((await cache.get('0', epoch))?.key, '0')
})

test('同键并发合并，最后一个直答配额也不触发 GLM', async () => {
  const start = Promise.withResolvers<void>(), done = Promise.withResolvers<void>()
  const f = fixture(async () => { start.resolve(); await done.promise; return empty() }, { ...glm, DAILY_COMPARE_CAP: '1' })
  const one = result(f)
  await start.promise
  const two = result(f)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.calls(), 1)
  done.resolve()
  assert.deepEqual(await one, await two)
  assert.equal(f.calls(), 1)
})

test('平台摘要按侧标注，缺少 GLM 配置强制请求不扣费', async () => {
  const messages = comparePrompt(a, { ...b, kind: 'zhihu_summary' })
  assert.match(messages[1].content, /【回答乙】（平台提供的摘要，可能被截断。未出现的内容不要推测。）\n\[B1\]/)
  assert.match(messages[1].content, /【回答甲】\n\[A1\]/)
  for (const key of Object.keys(glm)) {
    const f = fixture(async () => empty(), { ...glm, [key]: '' })
    assert.deepEqual(await f.post(comparePath, { ...input, options: { model: 'glm' } }), unavailable)
    assert.equal(f.calls(), 0)
  }
})

test('磁盘缓存写入失败时，结果仍在内存中可用，不抛出错误', async () => {
  const { createCache } = await import('../src/cache.ts')
  const { writeFileSync, mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const blocker = join(mkdtempSync(join(tmpdir(), 'zc-block-')), 'not-a-dir')
  writeFileSync(blocker, 'x')
  const cache = createCache(blocker)
  const result = { contract: 'suzhi-compare/1', key: 'f'.repeat(64), createdAt: new Date(0).toISOString(), cached: false,
    a: { kind: 'self_written', fingerprint: 'a'.repeat(64) }, b: { kind: 'self_written', fingerprint: 'b'.repeat(64) },
    model: { provider: 'glm', id: 'm' }, configVersion: 'cmp-1', cards: [] } as const
  assert.equal(await cache.set(result as never), false)
  assert.equal(cache.peek('f'.repeat(64), 1000)?.key, 'f'.repeat(64))
})
