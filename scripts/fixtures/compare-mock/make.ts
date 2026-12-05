// Run with tsx to refresh the adjacent JSON files. The application reads only JSON.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import demo from '../../../src/shared/compareDemo.json'
import {
  cardStatus, COMPARE_CONTRACT, compareKeyInput, fingerprintInput, normalizeText,
  type AnswersPage, type Card, type CompareResult, type Position, type Quote, type Side, type SideText
} from '../../../src/shared/compare'

const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const createdAt = '2026-12-01T12:00:00Z'
// a version is set on purpose: per contract v1.1 §9.1 it is reported in the result but left out of the key
const model = { provider: 'glm', id: '离线夹具', version: 'mock-2026-12-01' } as const
const configVersion = 'mock-1'
export const questionUrl = 'https://www.zhihu.com/question/42'
function source(text: string, answerId?: string): SideText {
  const paragraphs = normalizeText(text)
  const ref = answerId ? { kind: 'zhihu_summary' as const, answerId, questionUrl, fetchedAt: createdAt,
    url: questionUrl + '/answer/' + answerId } : { kind: 'self_written' as const }
  return { ...ref, paragraphs, fingerprint: hash(fingerprintInput(paragraphs)) }
}
function position(side: Side, source: SideText, text: string, claim: string, scope: string[], conditions: string[]): Position {
  const para = source.paragraphs.findIndex(p => p.includes(text))
  assert.ok(para >= 0, '夹具引文缺失：' + text)
  const start = source.paragraphs[para].indexOf(text)
  const quote: Quote = { side, para, start, end: start + text.length, text }
  return { addressed: true, claim, scope, conditions, quotes: [quote] }
}
function result(a: SideText, b: SideText, cards: Omit<Card, 'status'>[]): CompareResult {
  const stamp = ({ kind, fingerprint, answerId, questionUrl, url }: SideText) => ({ kind, fingerprint, answerId, questionUrl, url })
  return { contract: COMPARE_CONTRACT, key: hash(compareKeyInput(a, b, configVersion, { provider: model.provider, id: model.id })), createdAt,
    cached: false, a: stamp(a), b: stamp(b), model, configVersion, cards: cards.map(c => ({ ...c, status: cardStatus(c) })) }
}

export const a = source(demo.a), b = source(demo.b.v1)
const beginner = position('A', a, '先练到能读懂报错，再做项目', '先练排错，再开始项目。', ['零基础新生'], ['能读懂报错'])
const practiced = position('B', b, '做一个小项目最能发现短板', '用小项目找出短板。', ['已有基础的人'], ['掌握基本控制流和数据结构'])
const first: Omit<Card, 'status'> = { id: 'c1', issue: '什么时候开始做项目？', relation: 'different_conditions',
  why: '两人给出的学习顺序针对不同起点。', a: beginner, b: practiced, gaps: [] }
export const demoResult = result(a, b, [first,
  { ...first, id: 'c2', issue: '练习如何暴露薄弱点？', relation: 'agree', why: '双方都提到从练习中发现问题。',
    a: position('A', a, '故意漏写个括号', '练习时主动观察报错。', ['新生'], []),
    gaps: [{ side: 'B', code: 'quote_not_found', detail: '乙的一处补充引文没有找到。' }] },
  { ...first, id: 'c3', issue: '练习要持续多久？', b: { ...practiced, quotes: [] },
    why: '乙的时长依据仍需核对。', gaps: [{ side: 'B', code: 'no_quote', detail: '乙侧没有可核对的时长引文。' }] }
])
const b2 = source(demo.b.v2), b3 = source(demo.b.v3)
const conflict = result(a, b2, [{ ...first, relation: 'same_condition_conflict', why: '对同样的零基础学习者，起步顺序不同。',
  b: position('B', b2, '完全零基础也应该第一天直接做项目', '从第一天的小项目入门。', ['零基础新手'], []) }])
const silent = result(a, b3, [{ ...first, relation: 'insufficient', why: '乙只回忆了学习经历。',
  b: { addressed: false, claim: '', scope: [], conditions: [], quotes: [] },
  gaps: [{ side: 'B', code: 'side_silent', detail: '乙没有讨论起步顺序。' }] }])
const summaryA = source('先练习辨认报错提示，再做独立项目。', '101')
const summaryB = source('已有语法基础时，可以用小项目检查理解。', '102')
const summaries = result(summaryA, summaryB, [{ ...first,
  a: position('A', summaryA, '练习辨认报错提示', '先练排错。', [], []),
  b: position('B', summaryB, '用小项目检查理解', '通过项目检查理解。', ['有语法基础的人'], []) }])

export function fixtures(): Record<string, object> {
  const page: AnswersPage = { questionUrl, items: [summaryA, summaryB], nextOffset: 2, isEnd: false }
  const files: Record<string, object> = {
    'answers-42-0': page,
    'answers-42-2': { questionUrl, items: [], isEnd: false, pagingIncomplete: true } satisfies AnswersPage,
    'answers-503-0': { error: { code: 'network', message: '无法连接对照服务', retryable: true } }
  }
  for (const r of [demoResult, conflict, silent, summaries]) files['run-' + r.a.fingerprint + '-' + r.b.fingerprint] = r
  return files
}
if (require.main === module) {
  Promise.all(Object.entries(fixtures()).map(([name, data]) =>
    writeFile(join(__dirname, name + '.json'), JSON.stringify(data, null, 2) + '\n', 'utf8'))).catch(e => { console.error(e); process.exitCode = 1 })
}
