import test from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { answersPath, bad, capped, emptyPage, epoch, failure, fixture, questionUrl } from './fixture.ts'

const rawItem = {
  ContentType: 'answer', ContentToken: 'a701',
  Url: 'https://www.zhihu.com/question/42/answer/701?utm_source=test#p',
  // Synthetic HTML fixture. The HTTP reference gives the field names but no real Summary sample.
  Summary: '<p>　从没写过<b>代码</b>的人，先练到能读懂报错，再做项目。</p><div>读懂报错之后，&nbsp; 再做项目会顺很多。</div>',
}
const items = [rawItem, { ...rawItem, ContentToken: 'a702', Summary: ' \r\n　\u200b' }, { ...rawItem, Summary: '重复的另一版' }]
const expectedItem = {
  answerId: 'a701', contentType: 'answer', url: rawItem.Url, questionUrl, kind: 'zhihu_summary',
  paragraphs: ['从没写过代码的人，先练到能读懂报错，再做项目。', '读懂报错之后， 再做项目会顺很多。'],
  fingerprint: '85076e19e733dcb3a010b9859f3e115252ce213f4920f754ba8f3c0725d96386', fetchedAt: new Date(epoch).toISOString(),
}
const incomplete = { status: 200, body: { questionUrl, items: [expectedItem], isEnd: false, totals: 12, pagingIncomplete: true } }

test('官方字段映射、规范 URL、双鉴权头、缓存键和十分钟边界', async () => {
  const requests: { url: string; method?: string; headers: Headers }[] = []
  const f = fixture(async (url, init) => {
    requests.push({ url: String(url), method: init?.method, headers: new Headers(init?.headers) })
    return Response.json({ Code: 0, Data: { Items: items, Paging: { IsEnd: false, Totals: 12 } } })
  }, { ZHIHU_API_BASE: 'https://upstream.invalid' })
  const input = { questionUrl: 'http://zhihu.com/question/42/answer/701?x=1#pos', offset: 5, limit: 8 }
  assert.deepEqual(await f.post(answersPath, input), incomplete)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'https://upstream.invalid/api/v1/content/question_answers?QuestionUrl=https%3A%2F%2Fwww.zhihu.com%2Fquestion%2F42&Offset=5&Limit=8')
  assert.equal(requests[0].method, 'GET')
  assert.equal(requests[0].headers.get('Authorization') === 'Bearer ' + f.config.secret, true)
  assert.equal(requests[0].headers.get('X-Request-Timestamp'), String(Math.floor(epoch / 1000)))
  f.clock.ms += 599_999
  assert.deepEqual(await f.post(answersPath, { ...input, questionUrl }), incomplete)
  assert.equal(f.calls(), 1)
  assert.deepEqual(f.logs.map(line => JSON.parse(line).cached), [false, true])
  assert.deepEqual(f.logs.map(line => JSON.parse(line).upstreamCode), [0, null])
  f.clock.ms++
  const refreshed = { ...incomplete, body: { ...incomplete.body, items: [{ ...expectedItem, fetchedAt: new Date(f.clock.ms).toISOString() }] } }
  assert.deepEqual(await f.post(answersPath, input), refreshed)
  for (const change of [{ offset: 6 }, { limit: 9 }]) assert.deepEqual(await f.post(answersPath, { ...input, ...change }), refreshed)
  assert.equal(f.calls(), 4)
})

test('单页默认参数，透传 NextOffset=0、Totals=0；末页省略 nextOffset', async () => {
  const urls: string[] = []
  const f = fixture(async url => {
    urls.push(String(url))
    return Response.json({ Code: 0, Data: { Items: [], Paging: { IsEnd: urls.length === 2, Totals: 0, NextOffset: 0 } } })
  })
  assert.deepEqual(await f.post(answersPath, { questionUrl }), { status: 200, body: { questionUrl, items: [], totals: 0, isEnd: false, nextOffset: 0 } })
  assert.deepEqual(await f.post(answersPath, { questionUrl, offset: 1 }), { status: 200, body: { questionUrl, items: [], totals: 0, isEnd: true } })
  assert.deepEqual(urls.map(url => new URL(url).searchParams.toString()), [
    'QuestionUrl=https%3A%2F%2Fwww.zhihu.com%2Fquestion%2F42&Offset=0&Limit=10',
    'QuestionUrl=https%3A%2F%2Fwww.zhihu.com%2Fquestion%2F42&Offset=1&Limit=10',
  ])
})

test('一份日额度可供两个同页并发请求共用一次抓取', async () => {
  const upstream = Promise.withResolvers<Response>()
  const f = fixture(() => upstream.promise, { DAILY_ANSWERS_CAP: '1' })
  const responses = Promise.all([f.post(answersPath, { questionUrl }), f.post(answersPath, { questionUrl })])
  upstream.resolve(Response.json(emptyPage))
  const expected = { status: 200, body: { questionUrl, items: [], isEnd: true } }
  assert.deepEqual(await responses, [expected, expected])
  assert.deepEqual(f.logs.map(line => JSON.parse(line).cached), [false, false])
  assert.deepEqual(await f.post(answersPath, { questionUrl, offset: 10 }), capped)
  assert.equal(f.calls(), 1)
})

const upstream = (code: number, retryable = true) => failure(502, 'upstream', '知乎返回异常。', retryable, code)
const rate = failure(429, 'rate_limited', '知乎接口达到频率或额度限制，请稍后再试。', true, 30001)
for (const [code, expected] of [
  [10001, failure(400, 'bad_request', '请求参数无效。', false, 10001)],
  [20001, failure(502, 'auth', '知乎服务鉴权失败。', false, 20001)],
  [90001, upstream(90001)], [78456, upstream(78456, false)],
] as const) {
  test('知乎 Code ' + code, async () => {
    const f = fixture(async () => Response.json({ Code: code, Message: f.config.secret }))
    assert.deepEqual(await f.post(answersPath, { questionUrl }), expected)
    assert.equal(f.calls(), 1)
    assert.equal(f.logs.length, 1)
    const record = JSON.parse(f.logs[0])
    assert.equal(record.level, code === 20001 ? 'warn' : 'info')
    assert.equal(record.upstreamCode, code)
    assert.equal(record.errorCode, expected.body.error.code)
  })
}

test('30001 不重试，冷却期间仍可读缓存，跨 IP 的新页等到 60 秒再抓取', async () => {
  let limited = false
  const f = fixture(async () => Response.json(limited ? { Code: 30001 } : emptyPage), { DAILY_ANSWERS_CAP: '3' })
  f.clock.ms = Date.parse('2026-03-02T00:00:00Z')
  const expected = { status: 200, body: { questionUrl, items: [], isEnd: true } }
  assert.deepEqual(await f.post(answersPath, { questionUrl }), expected)
  limited = true
  assert.deepEqual(await f.post(answersPath, { questionUrl, offset: 10 }), rate)
  assert.equal(f.calls(), 2)
  limited = false
  f.clock.ms += 59_999
  assert.deepEqual(await f.post(answersPath, { questionUrl }), expected)
  assert.deepEqual(await f.post(answersPath, { questionUrl, offset: 20 }, '192.0.2.38'), rate)
  assert.equal(f.calls(), 2)
  f.clock.ms++
  assert.deepEqual(await f.post(answersPath, { questionUrl, offset: 20 }), expected)
  assert.deepEqual(await f.post(answersPath, { questionUrl, offset: 30 }), capped)
  assert.equal(f.calls(), 3)
})

for (const [name, fetcher, expected] of [
  ['HTTP 500', async () => new Response('{"Code":0}', { status: 500 }), upstream(500)],
  ['非 JSON', async () => new Response('<html>error</html>'), upstream(200)],
  ['缺少 Paging', async () => Response.json({ Code: 0, Data: { Items: [] } }), upstream(200)],
  ['无效条目', async () => Response.json({ Code: 0, Data: { Items: [{}], Paging: { IsEnd: true } } }), upstream(200)],
  ['无效页码', async () => Response.json({ Code: 0, Data: { Items: [], Paging: { IsEnd: false, NextOffset: -1 } } }), upstream(200)],
] as const) {
  test(name, async () => {
    const f = fixture(fetcher)
    assert.deepEqual(await f.post(answersPath, { questionUrl }), expected)
    assert.equal(f.calls(), 1)
  })
}

test('连接异常不传播第三方异常内容', async () => {
  const f = fixture(async () => { throw new TypeError(f.config.secret) })
  assert.deepEqual(await f.post(answersPath, { questionUrl }), failure(502, 'network', '无法连接知乎服务。', true))
  assert.equal(f.calls(), 1)
})

test('15 秒信号覆盖响应体读取，超时返回 504', async t => {
  const controller = new AbortController()
  const timer = t.mock.method(AbortSignal, 'timeout', () => controller.signal)
  const f = fixture(async (_url, init) => {
    assert.equal(init?.signal, controller.signal)
    return new Response(new ReadableStream({
      start(stream) {
        controller.abort(new DOMException('elapsed', 'TimeoutError'))
        stream.error(controller.signal.reason)
      },
    }))
  })
  assert.deepEqual(await f.post(answersPath, { questionUrl }), failure(504, 'timeout', '知乎请求超时。', true))
  assert.deepEqual(timer.mock.calls.map(call => call.arguments), [[15_000]])
  assert.equal(f.calls(), 1)
})

test('问题、偏移和页大小的输入边界', async () => {
  const f = fixture()
  for (const changes of [{ questionUrl: 123 }, { questionUrl: 'https://other.invalid/' }, { offset: -1 },
    { offset: 1.5 }, { offset: '2' }, { offset: null }, { limit: 0 }, { limit: 21 }, { limit: null }]) {
    assert.deepEqual(await f.post(answersPath, { questionUrl, ...changes }), bad)
  }
  assert.equal(f.calls(), 0)
})

test('合成 HTML 保留转义的字面标签，数字引用解码一次，换行后再计算指纹', async () => {
  const summary = '<li>&lt;a&gt; &amp; &quot;甲&quot; &apos;乙&apos;</li><br>计数&#58; &#x1F9E9; &amp;lt;'
  const paragraphs = ['<a> & "甲" \'乙\'', '计数: 🧩 &lt;']
  const f = fixture(async () => Response.json({
    Code: 0, Data: { Items: [{ ...rawItem, Summary: summary }], Paging: { IsEnd: true } },
  }))
  assert.deepEqual(await f.post(answersPath, { questionUrl }), {
    status: 200, body: { questionUrl, isEnd: true, items: [{
      ...expectedItem, paragraphs, fingerprint: createHash('sha256').update(paragraphs.join('\n')).digest('hex'),
    }] },
  })
})
