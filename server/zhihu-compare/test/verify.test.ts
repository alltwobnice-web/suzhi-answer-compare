import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canonicalQuestionUrl, normalizeText, type Card, type Gap, type GapCode, type Quote, type SideText,
} from '../../../src/shared/compare.ts'
import { fingerprint } from '../src/common.ts'
import { verify, type RawCard } from '../src/verify.ts'

const paragraphs = ['从没写过代码的人，先练到能读懂报错，再做项目。', '读懂报错之后， 再做项目会顺很多。']
const a: SideText = { kind: 'self_written', paragraphs, fingerprint: '85076e19e733dcb3a010b9859f3e115252ce213f4920f754ba8f3c0725d96386' }
const b: SideText = {
  kind: 'self_written', paragraphs: ['已经会基础语法的人，做一个小项目最能发现短板。'],
  fingerprint: 'bef87ef8ca9a29d02526340f89fc08bb22465278ea145a866079705c03afa0ed',
}

test('N1 规范段落和 SHA-256', () => {
  const normalized = normalizeText('　　从没写过代码的人，先练到能读懂报错，再做项目。\r\n\r\n读懂报错之后，  再做项目会顺很多。\u200b')
  assert.deepEqual(normalized, paragraphs)
  assert.equal(fingerprint(normalized), a.fingerprint)
  assert.deepEqual(normalizeText(b.paragraphs[0]), b.paragraphs)
  assert.equal(fingerprint(b.paragraphs), b.fingerprint)
})

const canonical = 'https://www.zhihu.com/question/123456'
for (const [i, [url, expected]] of ([
  [canonical, canonical],
  ['http://zhihu.com/question/123456/answer/789?utm_x=1#c', canonical],
  ['https://zhuanlan.zhihu.com/p/123', null],
  ['https://www.zhihu.com.evil.cn/question/1', null],
  ['https://www.zhihu.com/question/abc', null],
  [' https://www.zhihu.com/question/42 ', 'https://www.zhihu.com/question/42'],
  ['https://www.zhihu.com/question/42abc', null],
] as const).entries()) {
  test('U' + (i + 1) + ' 规范问题 URL', () => assert.equal(canonicalQuestionUrl(url), expected))
}

const raw: RawCard = {
  issue: '从哪里开始练习', relation: 'different_conditions', why: '两侧讨论的学习起点不同。',
  a: { addressed: true, claim: '先读懂报错', scope: ['初学者'], conditions: [], quotes: [{ para: 0, text: '先练到能读懂报错' }] },
  b: { addressed: true, claim: '先做小项目', scope: [], conditions: ['会基础语法'], quotes: [{ text: '做一个小项目' }] },
}
const aQuote: Quote = { side: 'A', para: 0, start: 9, end: 17, text: '先练到能读懂报错' }
const bQuote: Quote = { side: 'B', para: 0, start: 10, end: 16, text: '做一个小项目' }
const baseline: Card = {
  id: 'c1', issue: '从哪里开始练习', why: '两侧讨论的学习起点不同。', relation: 'different_conditions',
  a: { addressed: true, claim: '先读懂报错', scope: ['初学者'], conditions: [], quotes: [aQuote] },
  b: { addressed: true, claim: '先做小项目', scope: [], conditions: ['会基础语法'], quotes: [bQuote] },
  status: 'verified', gaps: [],
}
const detail: Record<GapCode, string> = {
  quote_ambiguous: '引文出现多次，无法确定位置。', quote_wrong_side: '引文出现在另一侧的原文中。',
  quote_not_found: '在指定范围内没有找到引文。', quote_too_short: '引文过短，无法核对。',
  side_silent: '这一侧没有就该议题表态。', no_quote: '这一侧给出了主张，但没有提供引文。',
  outside_source: '判断引用了两侧原文都没有的链接。',
}
function gap(side: 'A' | 'B', code: GapCode): Gap { return { side, code, detail: detail[code] } }

interface Case {
  name: string
  quotes: RawCard['a']['quotes']
  expected: Quote[]
  gapCode?: GapCode
  silent?: boolean
  source?: string[]
}
const cases: Case[] = [
  { name: 'V1', quotes: raw.a.quotes, expected: [aQuote] },
  { name: 'V2', quotes: [{ text: '再做项目' }], expected: [], gapCode: 'quote_ambiguous' },
  { name: 'V3', quotes: [{ para: 1, text: '再做项目' }], expected: [{ side: 'A', para: 1, start: 8, end: 12, text: '再做项目' }] },
  { name: 'V4', quotes: [{ para: 0, text: '做一个小项目' }], expected: [], gapCode: 'quote_wrong_side' },
  { name: 'V5', quotes: [{ text: '先学语法' }], expected: [], gapCode: 'quote_not_found' },
  { name: 'V6', quotes: [{ text: '报错' }], expected: [], gapCode: 'quote_too_short' },
  { name: 'V7', quotes: [{ para: 1, text: '之后，  再做项目' }], expected: [{ side: 'A', para: 1, start: 4, end: 12, text: '之后， 再做项目' }] },
  { name: 'V8', quotes: [{ para: 5, text: '先练到能读懂报错' }], expected: [aQuote] },
  { name: 'V9', quotes: raw.a.quotes, silent: true, expected: [], gapCode: 'side_silent' },
  { name: 'V10', quotes: [], expected: [], gapCode: 'no_quote' },
  { name: 'V11', quotes: [...raw.a.quotes, ...raw.a.quotes], expected: [aQuote] },
  { name: 'V12', source: ['哈哈哈哈哈'], quotes: [{ text: '哈哈哈哈' }], expected: [], gapCode: 'quote_ambiguous' },
  { name: '指定有效但错误的段号', quotes: [{ para: 1, text: '先练到能读懂报错' }], expected: [], gapCode: 'quote_not_found' },
  { name: '短引文按码点计数', source: ['🧩🧩🧩'], quotes: [{ text: '🧩🧩🧩' }], expected: [], gapCode: 'quote_too_short' },
  { name: '坐标按 UTF-16 计数', source: ['🧩先做练习'], quotes: [{ text: '先做练习' }], expected: [{ side: 'A', para: 0, start: 2, end: 6, text: '先做练习' }] },
]
for (const c of cases) {
  test(c.name, () => {
    const expected = structuredClone(baseline)
    expected.a.quotes = c.expected
    if (c.gapCode) expected.gaps = [gap('A', c.gapCode)]
    if (c.silent) {
      expected.a.claim = ''
      expected.a.addressed = false
      expected.relation = 'insufficient'
    } else if (c.gapCode) expected.status = 'unverified'
    const source = c.source ? { ...a, paragraphs: c.source, fingerprint: fingerprint(c.source) } : a
    assert.deepEqual(verify({ ...raw, a: { ...raw.a, addressed: !c.silent, quotes: c.quotes } }, source, b), expected)
  })
}

test('S1 双侧有引文', () => assert.deepEqual(verify(raw, a, b), baseline))
test('S2 乙有有效引文与失败引文', () => {
  const input = structuredClone(raw)
  input.b.quotes.push({ text: '额外的引文' })
  assert.deepEqual(verify(input, a, b), { ...baseline, status: 'partial', gaps: [gap('B', 'quote_not_found')] })
})
test('S3 乙的唯一引文失败', () => {
  const input = structuredClone(raw)
  input.b.quotes = [{ text: '额外的引文' }]
  assert.deepEqual(verify(input, a, b), {
    ...baseline, b: { ...baseline.b, quotes: [] }, status: 'unverified', gaps: [gap('B', 'quote_not_found')],
  })
})
test('S4 乙未表态', () => {
  const input = structuredClone(raw)
  input.b.addressed = false
  assert.deepEqual(verify(input, a, b), {
    ...baseline, b: { ...baseline.b, addressed: false, claim: '', quotes: [] },
    relation: 'insufficient', gaps: [gap('B', 'side_silent')],
  })
})
for (const field of ['claim', 'scope', 'conditions'] as const) {
  test('在 ' + field + ' 中核对完整链接，可引用另一侧', () => {
    const url = 'https://example.org/read'
    const source = { ...b, paragraphs: [...b.paragraphs, '参见（' + url + '/a）。'] }
    const input = structuredClone(raw)
    const expected = structuredClone(baseline)
    const setText = (text: string) => {
      if (field === 'claim') { input.a.claim = text; expected.a.claim = text }
      else { input.a[field] = [text]; expected.a[field] = [text] }
    }
    setText('见 [材料](' + url + '/a)。')
    assert.deepEqual(verify(input, a, source, 3), { ...expected, id: 'c3' })
    setText('见 ' + url + '。')
    assert.deepEqual(verify(input, a, source), { ...expected, status: 'partial', gaps: [gap('A', 'outside_source')] })
  })
}
