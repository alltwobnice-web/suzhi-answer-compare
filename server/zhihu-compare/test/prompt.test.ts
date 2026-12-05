import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fingerprint } from '../src/common.ts'
import { comparePrompt, type Message } from '../src/prompt.ts'

const paragraphs = ['我先记下水温。', '再记录时间。']
const summary = ['我会同时记录水温和时间。']
const a = { kind: 'self_written' as const, paragraphs, fingerprint: fingerprint(paragraphs) }
const b = { kind: 'zhihu_summary' as const, paragraphs: summary, fingerprint: fingerprint(summary) }
const snapshot: Message[] = JSON.parse(readFileSync(new URL('./fixtures/prompt-cmp-1.json', import.meta.url), 'utf8'))

test('cmp-1 的 system 和 user 消息逐字节匹配 1afc4cb 快照', () => {
  assert.deepEqual(comparePrompt(a, b, 'cmp-1'), snapshot)
})

test('cmp-2 只在作者与转述规则之后插入指定的两行', () => {
  const lines = snapshot[1].content.split('\n')
  const anchor = lines.findIndex(line => line.startsWith('区分作者本人的主张和转述的观点。'))
  assert.notEqual(anchor, -1)
  lines.splice(anchor + 1, 0,
    '只说“看情况”“因人而异”“说不好”之类、却没有说明依据什么情况判断的一方，视为未就该议题表态：addressed 为 false，claim 为空字符串。如果作者写明了看什么情况（例如“基础好的……，基础差的……”），则算表态，把这些情况写进 conditions。',
    'relation 必须与你写下的双方 claim 一致：双方 claim 主张的是同一做法时，不能标为 same_condition_conflict；标为 same_condition_conflict 时，双方 claim 必须给出相反的做法。作者转述的他人观点只用于理解上下文，不作为判断 relation 的依据。')
  assert.deepEqual(comparePrompt(a, b, 'cmp-2'), [snapshot[0], { role: 'user', content: lines.join('\n') }])
})

test('cmp-3 匹配快照：先分析和核心关系，卡片内关系放在双方主张之后，其余规则与 cmp-1 逐字相同', () => {
  const cmp3 = comparePrompt(a, b, 'cmp-3')
  assert.deepEqual(cmp3, JSON.parse(readFileSync(new URL('./fixtures/prompt-cmp-3.json', import.meta.url), 'utf8')))
  assert.deepEqual(cmp3[0], snapshot[0])
  const [head1, task1] = snapshot[1].content.split('\n\n'), [head3, task3] = cmp3[1].content.split('\n\n')
  assert.equal(head3, head1)
  const lines1 = task1.split('\n'), lines3 = task3.split('\n')
  for (const prefix of ['分别写出甲、乙的主张', '区分作者本人的主张和转述的观点。', '某一方未就议题表态时', '引文 text 必须从对应段落逐字复制']) {
    const line1 = lines1.find(line => line.startsWith(prefix))
    assert.ok(line1)
    assert.equal(lines3.find(line => line.startsWith(prefix)), line1)
  }
  assert.equal(lines3.find(line => line.startsWith('core_relation 和 relation ')), lines1.find(line => line.startsWith('relation '))!.replace('relation ', 'core_relation 和 relation '))
  const format = JSON.parse(lines3.at(-1)!.replace('JSON 格式：', ''))
  assert.deepEqual(Object.keys(format), ['analysis', 'core_relation', 'cards'])
  assert.deepEqual(Object.keys(format.cards[0]), ['issue', 'a', 'b', 'why', 'relation'])
})

test('cmp-4 恰好是 cmp-3 在作者与转述规则之后插入两行：含糊表态规则与“理由和举例不算条件”', () => {
  const lines = comparePrompt(a, b, 'cmp-3')[1].content.split('\n')
  const anchor = lines.findIndex(line => line.startsWith('区分作者本人的主张和转述的观点。'))
  assert.notEqual(anchor, -1)
  const cmp2 = comparePrompt(a, b, 'cmp-2')[1].content.split('\n')
  const vague = cmp2[cmp2.findIndex(line => line.startsWith('区分作者本人的主张和转述的观点。')) + 1]
  assert.ok(vague.startsWith('只说“看情况”“因人而异”“说不好”之类'))
  lines.splice(anchor + 1, 0, vague,
    'scope 和 conditions 只写作者明确用来限定建议适用范围的对象、目标或前提。作者用来论证主张的理由、评价侧重点和举的例子（如亲身经历、他人事例或具体案例），只要不是用来限定适用范围的，都不算条件；如果双方针对的对象、目标和前提实质相同（或都未限定不同条件）而建议相反，即使理由或举例不同，也是 same_condition_conflict。')
  assert.deepEqual(comparePrompt(a, b, 'cmp-4'), [snapshot[0], { role: 'user', content: lines.join('\n') }])
})
