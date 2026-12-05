import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { RELATION_LABEL } from '../../../src/shared/compare.ts'
import { run } from '../eval/run.ts'
import { baselinePrompt, baselineStats } from '../eval/score.ts'
import { comparePrompt } from '../src/prompt.ts'
import { fingerprint } from '../src/common.ts'

const side = (text: string) => ({ kind: 'self_written' as const, paragraphs: [text], fingerprint: fingerprint([text]) })
const a = side('清晨先量杯中水位。两次测量在同一天。')
const b = side('入夜再量杯中水位。两次测量在同一天。')
const shared = '两次测量在同一天'
const set = { groups: ['T01', 'T02'].map(id => ({ id, a, b, intended_relation: 'different_conditions', gold_draft: { a: {}, b: {} } })) }
const json = async (path: string) => JSON.parse(await readFile(path, 'utf8'))
async function setup(t: TestContext) {
  const dir = await mkdtemp('server/zhihu-compare/test/eval-')
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'set.json')
  await writeFile(file, JSON.stringify(set))
  return { dir, args: ['--set', file, '--out', dir] }
}

function fakeClock() {
  let time = 0
  const waits: number[] = []
  return { now: () => time, sleep: async (ms: number) => { waits.push(ms); time += ms }, waits }
}

function modelEnv(t: TestContext, compareCap = '10') {
  t.mock.method(process, 'loadEnvFile', () => {})
  const overrides = { LLM_MODEL: 'offline', LLM_BASE_URL: 'https://glm.invalid', LLM_API_KEY: 'fake-glm-token',
    ZHIHU_ACCESS_SECRET: 'offline', DAILY_GLM_CAP: '10', DAILY_COMPARE_CAP: compareCap, PROMPT_VERSION: 'cmp-2' }
  for (const [key, value] of Object.entries(overrides)) {
    const old = process.env[key]
    process.env[key] = value
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old })
  }
}

test('两组合成集干跑输出四个提示词、空白人工列和草稿金标，零网络', async t => {
  const { dir, args } = await setup(t)
  const clock = fakeClock()
  let calls = 0
  assert.deepEqual(await run(args, async () => { calls++; throw new Error('unexpected') }, clock), { groups: 2, modes: 2, failed: 0 })
  assert.equal(calls, 0)
  assert.deepEqual(clock.waits, [])
  assert.deepEqual((await readdir(join(dir, 'prompts'))).sort(), ['T01_baseline.json', 'T01_product.json', 'T02_baseline.json', 'T02_product.json'])
  assert.deepEqual((await json(join(dir, 'prompts/T01_product.json'))).messages, comparePrompt(a, b))
  assert.deepEqual((await json(join(dir, 'prompts/T01_baseline.json'))).messages, baselinePrompt(a, b))
  const report = await json(join(dir, 'results.json'))
  assert.equal(report.configVersion, 'cmp-1')
  assert.equal(report.goldSource, '使用草稿金标')
  assert.deepEqual(report.groups, set.groups.map(g => ({ id: g.id, gold: g.gold_draft, relation: g.intended_relation, relationSource: '样例草稿' })))
  assert.equal((await readdir(dir)).includes('raw'), false)
  const csv = (await readFile(join(dir, '评分表.csv'), 'utf8')).trim().split('\r\n')
  assert.equal(csv.length, 3)
  assert.equal(csv[0].endsWith('"人工改判","条件遗漏","备注"'), true)
  assert.deepEqual(csv.slice(1), ['T01', 'T02'].map(id => ['"' + id + '"', '"条件不同"', ...Array(11).fill('""'), '"cmp-1"', '""', '""', '""'].join(',')))
  const md = await readFile(join(dir, '评分表.md'), 'utf8')
  assert.equal(md.split('\n').filter(s => s.startsWith('|')).length, 4)
  assert.match(md, /^使用草稿金标/)
})

test('基线取第一个关系标签，只把逐字且归属相符的六字以上引文计入命中', () => {
  const text = '同条件下相反，条件不同也可能一致。甲说「清晨先量杯中水位」。乙称“入夜再量杯中水位”。'
    + '另有‘两次测量在同一天’。甲引用：\n"入夜再量杯中水位"。乙说\'这条引文经过改写\'。「太短」'
  const stats = baselineStats(text, a, b)
  assert.deepEqual(stats, { relation: 'same_condition_conflict', matched: 2, total: 5, unrecognized: 3, quotes: [
    { text: '清晨先量杯中水位', side: 'A', foundIn: ['A'], matched: true },
    { text: '入夜再量杯中水位', side: 'B', foundIn: ['B'], matched: true },
    { text: shared, side: null, foundIn: ['A', 'B'], matched: false },
    { text: '入夜再量杯中水位', side: 'A', foundIn: ['B'], matched: false },
    { text: '这条引文经过改写', side: 'B', foundIn: [], matched: false },
  ] })
  assert.equal(baselineStats('未得出判断', a, b).relation, '未识别')
  for (const [key, label] of Object.entries(RELATION_LABEL)) assert.equal(baselineStats(label + '；材料不足', a, b).relation, key)
})

test('外部金标、筛选、原始响应逐次保存、跨进程式重放与刷新', async t => {
  const { dir, args } = await setup(t)
  modelEnv(t, '0')
  const clock = fakeClock()
  const gold = join(dir, 'gold.json')
  await writeFile(gold, JSON.stringify({ T02: { relation: 'insufficient', a: {}, b: {} } }))
  args.push('--gold', gold, '--provider', 'glm', '--only', 'T02', '--live')
  const position = { addressed: true, claim: '', conditions: [], scope: [], quotes: [{ para: 1, text: '清晨先量杯中水位' }] }
  const content = JSON.stringify({ cards: [{ issue: '测量时段', why: '', relation: 'agree', a: position, b: { ...position, addressed: false } }] })
  const bodies: { messages: unknown; response_format?: unknown }[] = []
  const fetcher: typeof fetch = async (_, init) => {
    const body = JSON.parse(String(init?.body))
    bodies.push(body)
    if (bodies.length === 1) return Response.json({ retry: true }, { status: 429 })
    return Response.json({ model: 'v2', choices: [{ message: { content: body.response_format ? (bodies.length === 2 ? 'invalid' : content)
      : '材料不足。甲：“清晨先量杯中水位”。' } }] })
  }
  assert.deepEqual(await run(args, fetcher, clock), { groups: 1, modes: 2, failed: 0 })
  assert.deepEqual(clock.waits, [65_000, 20_000, 20_000])
  assert.equal(bodies.length, 4)
  assert.deepEqual(bodies.map(x => x.messages), [comparePrompt(a, b), comparePrompt(a, b), comparePrompt(a, b), baselinePrompt(a, b)])
  assert.deepEqual(bodies.map(x => x.response_format), [{ type: 'json_object' }, { type: 'json_object' }, { type: 'json_object' }, undefined])
  const archive = await json(join(dir, 'raw/T02_product.json'))
  assert.deepEqual(archive.attempts.map((turn: { status: number }[]) => turn.map(x => x.status)), [[429, 200], [200]])
  assert.equal(archive.attempts[0][1].body.choices[0].message.content, 'invalid')
  assert.equal(archive.attempts[1][0].body.choices[0].message.content, content)
  const report = await json(join(dir, 'results.json'))
  const row = report.groups[0]
  assert.deepEqual([report.goldSource, row.relation, row.product.cards[0].relation, row.product.rawRelations,
    row.product.stats.matchesGold, row.product.usage.calls, row.baseline.stats.matched], ['使用外部金标', 'insufficient', 'insufficient', ['agree'], true, 3, 1])
  const blocked: typeof fetch = async () => { assert.fail('重放时发起了真实请求') }
  const replayClock = fakeClock()
  assert.deepEqual(await run(args, blocked, replayClock), { groups: 1, modes: 2, failed: 0 })
  assert.deepEqual(replayClock.waits, [])
  assert.deepEqual(await json(join(dir, 'results.json')), report)
  assert.deepEqual(await run([...args, '--refresh', '--modes', 'baseline'], fetcher, replayClock), { groups: 1, modes: 1, failed: 0 })
  assert.deepEqual(replayClock.waits, [])
  assert.equal(bodies.length, 5)
})

test('cmp-2 混合重放与实发，基线跨版本复用，自定义间隔只在真实调用之间生效', async t => {
  const { dir, args } = await setup(t)
  modelEnv(t)
  args.push('--live')
  const ok = { choices: [{ message: { content: '{"cards":[]}' } }] }
  const seed = await run([...args, '--only', 'T01', '--modes', 'baseline'], async () => Response.json(ok), fakeClock())
  assert.deepEqual(seed, { groups: 1, modes: 1, failed: 0 })
  const baselineFile = join(dir, 'raw/T01_baseline.json')
  const original = await readFile(baselineFile, 'utf8')
  const clock = fakeClock()
  const calls: unknown[] = []
  const fetcher: typeof fetch = async (_, init) => {
    calls.push([clock.now(), JSON.parse(String(init?.body)).messages])
    return Response.json(ok)
  }
  assert.deepEqual(await run([...args, '--prompt', 'cmp-2', '--interval', '2.5'], fetcher, clock), { groups: 2, modes: 2, failed: 0 })
  const product = comparePrompt(a, b, 'cmp-2')
  assert.deepEqual(calls, [[0, product], [2500, product], [5000, baselinePrompt(a, b)]])
  assert.deepEqual(clock.waits, [2500, 2500])
  assert.equal(await readFile(baselineFile, 'utf8'), original)
  assert.deepEqual((await json(join(dir, 'prompts/T01_product.json'))).messages, product)
  assert.equal((await json(join(dir, 'results.json'))).configVersion, 'cmp-2')
  assert.equal((await readFile(join(dir, '评分表.md'), 'utf8')).split('\n')[1], '产品提示词版本：cmp-2')
  assert.equal((await readFile(join(dir, '评分表.csv'), 'utf8')).split('\r\n')[1].split(',')[13], '"cmp-2"')
  await assert.rejects(run(args, fetcher, clock), { message: join(dir, 'raw', 'T01_product.json') + ' 与本次模型或提示词不匹配；请另选目录或使用 --refresh。' })
  assert.deepEqual((await json(join(dir, 'prompts/T01_product.json'))).messages, product)
  assert.deepEqual(clock.waits, [2500, 2500])
})

for (const twice of [false, true]) {
  test(twice ? '直答连续两次 429 后失败，冷却结束继续下一组' : '直答首次 429 等 65 秒后用同一请求重试成功', async t => {
    const { dir, args } = await setup(t)
    modelEnv(t)
    args.push('--modes', 'product', '--live')
    const clock = fakeClock()
    const times: number[] = [], bodies: string[] = []
    const limited = { status: 429, body: { error: { code: 'rate_limit_exceeded' } } }
    const ok = { status: 200, body: { choices: [{ message: { content: '{"cards":[]}' } }] } }
    const fetcher: typeof fetch = async (_, init) => {
      times.push(clock.now())
      bodies.push(String(init?.body))
      const reply = times.length === 1 || (twice && times.length === 2) ? limited : ok
      return Response.json(reply.body, { status: reply.status })
    }
    const summary = { groups: 2, modes: 1, failed: twice ? 1 : 0 }
    assert.deepEqual(await run(args, fetcher, clock), summary)
    assert.deepEqual(times, [0, 65_000, twice ? 125_000 : 85_000])
    assert.deepEqual(clock.waits, [65_000, twice ? 60_000 : 20_000])
    assert.equal(bodies[1], bodies[0])
    assert.deepEqual((await json(join(dir, 'raw/T01_product.json'))).attempts, [[limited, twice ? limited : ok]])
    assert.deepEqual((await json(join(dir, 'raw/T02_product.json'))).attempts, [[ok]])
    const report = await json(join(dir, 'results.json'))
    const [first, next] = report.groups
    assert.deepEqual(first.errors, twice ? { product: 'rate_limited' } : undefined)
    assert.equal(first.product?.usage.calls, twice ? undefined : 2)
    assert.equal(next.product.usage.calls, 1)
    const replayClock = fakeClock()
    assert.deepEqual(await run(args, fetcher, replayClock), summary)
    assert.deepEqual(replayClock.waits, [])
    assert.equal(times.length, 3)
    assert.deepEqual(await json(join(dir, 'results.json')), report)
  })
}

for (const version of ['cmp-3', 'cmp-4'] as const) {
  test(version + ' 评测按先分析后判定的格式解析，首卡与核心关系不符时用同一请求重试一次', async t => {
    const { dir, args } = await setup(t)
    modelEnv(t)
    const card = (relation: string) => ({ issue: '何时量水位', a: { addressed: true, claim: '清晨量', scope: [], conditions: [],
      quotes: [{ para: 1, text: '清晨先量杯中水位' }] }, b: { addressed: true, claim: '入夜量', scope: [], conditions: [],
      quotes: [{ para: 1, text: '入夜再量杯中水位' }] }, why: '时间不同', relation })
    const replies = [
      { analysis: '两人量水位的时间不同。', core_relation: 'different_conditions', cards: [card('same_condition_conflict')] },
      { analysis: '两人量水位的时间不同。', core_relation: 'different_conditions', cards: [card('different_conditions')] },
    ]
    const bodies: string[] = []
    const fetcher: typeof fetch = async (_, init) => {
      bodies.push(String(init?.body))
      return Response.json({ choices: [{ message: { content: JSON.stringify(replies[bodies.length - 1]) } }] })
    }
    const summary = await run([...args, '--live', '--only', 'T01', '--modes', 'product', '--prompt', version], fetcher, fakeClock())
    assert.deepEqual(summary, { groups: 1, modes: 1, failed: 0 })
    assert.equal(bodies.length, 2)
    assert.equal(bodies[1], bodies[0])
    assert.deepEqual(JSON.parse(bodies[0]).messages, comparePrompt(a, b, version))
    const report = await json(join(dir, 'results.json'))
    assert.equal(report.configVersion, version)
    const { product } = report.groups[0]
    assert.deepEqual([product.cards.map((c: { relation: string; status: string }) => [c.relation, c.status]), product.rawRelations,
      product.usage.calls, product.stats.matchesGold], [[['different_conditions', 'verified']], ['different_conditions'], 2, true])
    assert.deepEqual((await json(join(dir, 'prompts/T01_product.json'))).messages, comparePrompt(a, b, version))
  })
}

test('评测拒绝无效的版本与间隔', async () => {
  await assert.rejects(run(['--prompt', 'unknown']), { message: '--prompt 必须为 cmp-1、cmp-2、cmp-3 或 cmp-4。' })
  for (const interval of ['-1', '', 'Infinity', 'abc']) {
    await assert.rejects(run(['--interval=' + interval]), { message: '--interval 必须为有效的非负秒数。' })
  }
})
