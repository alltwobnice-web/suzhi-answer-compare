import assert from 'node:assert/strict'
import { compareMarkdown, comparePin, type SavedComparison } from '../src/shared/compareNotebook'
import { localTime } from '../src/shared/notebook'
import { a, b, demoResult, questionUrl } from './fixtures/compare-mock/make'

const saved: SavedComparison = {
  a: { ...a, kind: 'excerpt', provider: '读书小组' },
  b: { ...b, kind: 'zhihu_summary', url: questionUrl + '/answer/102', answerId: '102', questionUrl },
  result: demoResult
}
const card = demoResult.cards[1]
const pin = comparePin(saved, card)
assert.equal(pin.key, demoResult.key + '/c2')
assert.deepEqual(pin.card, card)
assert.deepEqual(pin.model, demoResult.model)
assert.equal(pin.createdAt, demoResult.createdAt)
assert.equal(pin.configVersion, demoResult.configVersion)
assert.ok(Number.isFinite(Date.parse(pin.at)))
assert.equal(pin.note, '')
assert.deepEqual(pin.sources, {
  a: { kind: 'excerpt', provider: '读书小组', fingerprint: a.fingerprint, url: undefined, answerId: undefined, questionUrl: undefined },
  b: { kind: 'zhihu_summary', provider: undefined, fingerprint: b.fingerprint, url: saved.b.url, answerId: '102', questionUrl }
})
pin.note = '再读一次\n核对 *条件*'
const header = '# 对照笔记\n\n每条判断来自一次对照。两侧列出的引文已在所读文本中逐字核对。“平台摘要”不是回答全文。\n判断由模型提出，不代表事实已核实。“笔记”是使用者自己写的。\n'
assert.equal(compareMarkdown([]), header)
const expected = [
  header, '## 1. 练习如何暴露薄弱点？', '', '结论一致 · 引文部分核对', '', '双方都提到从练习中发现问题。', '',
  '创建于 ' + localTime(pin.createdAt) + ' · 模型 glm / 离线夹具 / mock-2026-12-01 · 配置 mock-1 · 记于 ' + localTime(pin.at), '',
  '### 甲 · 授权节选', '', '提供者：读书小组', '主张：练习时主动观察报错。', '对谁成立：新生', '依赖什么条件：未说明', '',
  '> 第 3 段 · 故意漏写个括号', '', '### 乙 · 平台摘要', '', '原回答：https://www.zhihu.com/question/42/answer/102',
  '主张：用小项目找出短板。', '对谁成立：已有基础的人', '依赖什么条件：掌握基本控制流和数据结构', '',
  '> 第 2 段 · 做一个小项目最能发现短板', '', '缺口：乙的一处补充引文没有找到。', '', '**笔记**', '', '再读一次  \n核对 \\*条件\\*', ''
]
assert.equal(compareMarkdown([pin]), expected.join('\n'))
const other = comparePin(saved, demoResult.cards[2])
const sorted = compareMarkdown([other, pin])
assert.deepEqual(sorted.match(/^## .+$/gm), ['## 1. 练习要持续多久？', '## 2. 练习如何暴露薄弱点？'])
assert.ok(sorted.includes('条件不同 · 引文未能核对'))
assert.ok(sorted.includes('（未填写）'))
console.log('全部通过：卡片快照、双方来源、导出全文、核对状态与排序')
