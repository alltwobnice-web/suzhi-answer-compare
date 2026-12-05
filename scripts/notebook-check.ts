// Evidence notebook without the window: the Markdown export (shared/notebook.ts) and the project's notebook.json
// (ProjectStore.readNotebook / writeNotebook) in a throwaway folder.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { notebookMarkdown, pinKey, localTime, type Pin } from '../src/shared/notebook'
import { ProjectStore } from '../src/main/store/projects'

let failed = 0
const check = (ok: boolean, what: string) => { if (!ok) failed++; console.log(`${ok ? '通过' : '未通过'} ${what}`) }

const run1 = { id: 'r-1', index: 1, graph: 'hkg-graph/2.1 · hkg-graph 0.7.6' }, run2 = { id: 'r-2', index: 2, graph: 'hkg-graph/2.1 · hkg-graph 0.7.6' }
const pin = (o: Partial<Pin>): Pin => ({ key: pinKey('e1', '关系', 'x', []), at: '2026-10-06T18:22:00.000Z', run: run1, card: { id: 'product:003', title: 'AI代码助手插件', kind: '对象' }, section: '关系', text: '使用工具 → Cursor', labels: [], sources: [], note: '', ...o })
const a = pin({ date: '2026-05-20', labels: ['推导', '方向未确认'], sub: '依据：表格「开发工具」列', note: '第一行\n第二行', sources: [{ id: 'D05:t2:r3', file: '测试集A_运营数据记录.xlsx', format: 'xlsx', cite: '收入与续费率统计!I25', quote: '5月20日上线 *重点* <b>' }] })
const b = pin({ key: 'k2', run: run2, card: { id: null, title: '图谱概览', kind: '概览' }, section: '需要留意', text: '同号多用：P03' })
const md = notebookMarkdown([a, b], { project: '公开 测试集A', exportedAt: '2026-10-06 11:23', sample: 'F:\\x\\knowledge_graph.json' })
check(md.startsWith('# 证据笔记 · 公开 测试集A\n'), '标题带项目名')
check(md.includes('- 运行 #1（r-1）：hkg-graph/2.1 · hkg-graph 0.7.6') && md.includes('- 运行 #2（r-2）'), '列出每条来自的运行与图谱版本')
check(md.includes('- 外部图谱（只读）：F:') && md.includes('knowledge_graph.json'), '外部图谱注明只读并保留来源路径')
check(md.includes('不代表事实已经核实'), '说明出处不代表核实')
check(md.includes('## 1. AI代码助手插件 · 关系') && md.includes('> 2026-05-20 使用工具 → Cursor（推导、方向未确认）'), '条目：卡片、分区、日期、原文与标签')
check(md.includes('>\n> 依据：表格「开发工具」列'), '附注行在引文块内')
check(md.includes('**笔记：** 第一行  \n第二行'), '多行笔记保留换行')
check(md.includes('- `D05:t2:r3` 测试集A_运营数据记录.xlsx · 收入与续费率统计!I25 — 「5月20日上线 \\*重点\\* \\<b>」'), '出处：编号、文件、位置、引文（只转义会改变显示的字符）')
check(md.includes(`记于 ${localTime(a.at)}`) && localTime('2026-10-06T18:22:00.000Z') === (() => { const d = new Date('2026-10-06T18:22:00.000Z'); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` })(), '记入时间用本地时间')
check(md.includes('概览 · 运行 #2') && md.includes('出处：这一行在图谱中没有直接的证据编号。'), '没有卡片编号、没有出处的条目')
const ordinary = notebookMarkdown([a], { project: 'p', exportedAt: 't' })
check(!ordinary.includes('· 运行 #1 ·'), '只有一次运行时条目不重复写运行')
check(!ordinary.includes('外部图谱（只读）'), '普通项目笔记不加外部图谱标签')

async function store() {
const root = await mkdtemp(join(tmpdir(), 'suzhi-nb-'))
try {
  const store = new ProjectStore(root), p = await store.create('笔记 含空格')
  check((await store.readNotebook(p.id)).pins.length === 0, '没有笔记文件时为空')
  await store.writeNotebook(p.id, { version: 1, pins: [a, b] })
  const back = await store.readNotebook(p.id)
  check(JSON.stringify(back.pins) === JSON.stringify([a, b]), '写入后原样读回')
  await writeFile(join(store.dir(p.id), 'notebook.json'), '{"version":1,"pins":[', 'utf8')
  let err = ''; try { await store.readNotebook(p.id) } catch (e) { err = (e as Error).message }
  check(!!err, `损坏的笔记文件报错，不当作空：${err}`)
  await writeFile(join(store.dir(p.id), 'notebook.json'), '{"version":9,"pins":[]}', 'utf8')
  err = ''; try { await store.readNotebook(p.id) } catch (e) { err = (e as Error).message }
  check(err.includes('格式无法识别'), '不认识的版本报错')
  err = ''; try { await store.writeNotebook('p-missing', { version: 1, pins: [] }) } catch (e) { err = (e as Error).message }
  check(!!err, '不存在的项目不写笔记')
  check(!(await readFile(join(store.dir(p.id), 'notebook.json'), 'utf8')).includes('.tmp'), '原子写入不留临时文件内容')
} finally { await rm(root, { recursive: true, force: true }) }
}

store().catch(e => { console.error(e); failed++ }).finally(() => { console.log(failed ? `\n${failed} 项未通过` : '\n全部通过'); process.exitCode = failed ? 1 : 0 })
