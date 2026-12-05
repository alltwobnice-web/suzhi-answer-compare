// Checks the 检索 page's model (src/renderer/src/lib/browse.ts) on real graphs: set A and dev-02 as built by
// backend 0.6.40 (B0, task2-skill/out/claude-review-0700-01/b0-main). Prints one line per check; exit 1 on failure.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { context, buildIndex, search, entityCard, eventCard, statementCard, identifierCard, landing, causeTree, causeHops, guideText, kindOf } from '../src/renderer/src/lib/browse'
import { evidenceMap, type Graph } from '../src/renderer/src/lib/model'
import { lineState, legend } from '../src/renderer/src/lib/assert'
import { OV, overviewInfo, overviewSection, ovText } from '../src/renderer/src/lib/overview'

const B0 = join(__dirname, '..', '..', 'task2-skill', 'out', 'claude-review-0700-01', 'b0-main')
const load = (name: string) => JSON.parse(readFileSync(join(B0, name, 'knowledge_graph.json'), 'utf8')) as Graph
let failed = 0
const check = (name: string, ok: boolean, detail?: unknown) => { if (!ok) failed++; console.log(`${ok ? '通过' : '失败'} ${name}${ok ? '' : '：' + JSON.stringify(detail)}`) }

{
  const c = context(load('set_a')), ix = buildIndex(c)
  const top = (q: string) => search(ix, q)[0]
  check('A 别名“代码助手”找到 AI代码助手插件', top('代码助手')?.id === 'product:003', top('代码助手'))
  check('A 别名“code-assist-pro”排在其版本之前', top('code-assist-pro')?.id === 'product:003', search(ix, 'code-assist-pro').slice(0, 3))
  check('A 编号 RV-2026-0412 找到编号卡', top('RV-2026-0412')?.kind === 'identifier', top('RV-2026-0412'))
  check('A 多词检索：订阅制 + 2026-04-08 只给事件', search(ix, '订阅制 2026-04-08').every(h => h.kind === 'event' || h.kind === 'statement') && search(ix, '订阅制 2026-04-08').length > 0)
  check('A 没有的名称：无结果', search(ix, '不存在的名称xyz').length === 0)
  const p3 = entityCard(c, 'product:003')!
  const fm = Object.fromEntries(p3.formats.map(f => [f.format, f.observed.map(x => x.text)]))
  check('A 实体卡：五种格式都有名称', ['pdf', 'docx', 'xlsx', 'pptx', 'image'].every(f => p3.formats.some(x => x.format === f)), Object.keys(fm))
  check('A 实体卡：图片中的名称为 AI编程工具', (fm.image ?? []).includes('AI编程工具'), fm.image)
  check('A 实体卡：依赖 Cursor（指向外）', p3.relations.some(g => g.items.some(i => i.otherName === 'Cursor' && i.dir === 'out')))
  const dates = p3.timeline.map(l => l.date ?? '')
  check('A 实体卡：时间线按日期排列', dates.filter(d => /^\d{4}/.test(d)).every((d, i, a) => !i || a[i - 1] <= d), dates.slice(0, 8))
  check('A 实体卡：时间线含 Q2 收入下降', p3.timeline.some(l => l.to === 'V073'))
  check('A 实体卡：续费率序列有 2026-03 与 2026-06', p3.series.some(s => s.label === '续费率' && s.points.some(p => p.period === '2026-03') && s.points.some(p => p.period === '2026-06')))
  check('A 实体卡：说法去重（同文只出现一次）', p3.statements.every(g => new Set(g.items.map(i => i.text)).size === g.items.length))
  const v73 = eventCard(c, 'V073')!
  check('A 事件卡：Q2 收入下降的直接原因含定价与兼容性', ['V025', 'V047'].every(id => v73.causes.some(s => s.id === id && s.depth === 1)), v73.causes)
  check('A 事件卡：归因贡献写在原因上', v73.causes.some(s => (s.detail ?? '').includes('-17%')), v73.causes.map(s => s.detail))
  const tree = causeTree(v73.causes, 'V073', 'up')
  check('A 因果树：两个直接原因挂在本事件下', ['V025', 'V047'].every(id => tree.some(n => n.id === id)), tree.map(n => n.id))
  check('A 因果树：归因的依据写明“归因说明”', v73.causes.some(s => s.id === 'V047' && (s.basis ?? '').includes('归因说明')), v73.causes.map(s => s.basis))
  const hops = causeHops(v73)
  check('A 图上回放：每一跳是图中的一条导致关系，贡献值进标签', hops.length === v73.causes.length + v73.effects.length && hops.every(h => c.g.relations.some(r => r.type === 'causes' && r.source === h.nodes[0] && r.target === h.nodes[1])) && hops.some(h => h.label.includes('-17%')), hops)
  const p11 = entityCard(c, 'product:011')!, p5 = entityCard(c, 'product:005')!
  check('A 备注：所在行的备注列在实体卡上，并链到对应事件', p11.notes.some(l => l.text === '已并入周报工具' && l.to === 'V060'), p11.notes)
  check('A 备注：别处提到该实体的备注标为“备注中提及”', p5.notes.some(l => l.text === '已并入周报工具' && l.tag === '备注中提及'), p5.notes.map(l => [l.text, l.tag]))
  const v55 = eventCard(c, 'V055')!
  check('A 备注：事件卡列出匹配到它的备注与匹配依据', v55.notes.some(l => l.text.startsWith('已停售') && (l.sub ?? '').includes('按内容匹配')), v55.notes)
  const rv = identifierCard(c, 'RV-2026-0412')!
  check('A 编号卡：RV-2026-0412 有两个以上场景并登记冲突', rv.scenes.length >= 2 && rv.conflicts.length >= 1, { scenes: rv.scenes.length, conflicts: rv.conflicts.length })
  const land = landing(c)
  check('A 首页：计数与需要留意', land.counts.find(x => x.label === '对象')?.n === 83 && land.attention.length > 0, land.counts)
}
{
  const c = context(load('dev02')), ix = buildIndex(c)
  check('dev02 别名“B2库”找到北仓B2冷库', search(ix, 'B2库')[0]?.id === 'facility:002', search(ix, 'B2库').slice(0, 2))
  check('dev02 编号 LS-18：同号多用', search(ix, 'LS-18')[0]?.kind === 'identifier' && identifierCard(c, 'LS-18')!.scenes.length >= 2)
  const fault = c.g.events.find(v => v.title.includes('压缩机故障'))!
  const card = eventCard(c, fault.id)!
  check('dev02 事件卡：压缩机故障的后果含损耗', card.effects.some(s => c.evt.get(s.id)?.type === 'loss'), card.effects.map(s => s.title))
  const plan = c.g.events.find(v => v.status === 'planned' && v.date === '2026-06-05')!
  check('dev02 事件卡：计划事件标为“计划”', eventCard(c, plan.id)!.role === '计划', eventCard(c, plan.id)!.role)
  check('dev02 首页：疑似同名列入需要留意', landing(c).attention.some(l => l.text.startsWith('疑似同名')))
  check('dev02 1.1 图谱没有读图说明：首页不显示', landing(c).guide.length === 0)
  const p1 = entityCard(c, 'product:001')!.facts
  check('dev02 属性：同一表格行的属性合成一行，出处指向该行（丹顶莓的两个渠道各一行）', p1.some(l => l.text.includes('渠道：社区团购') && l.text.includes('新价(元/盒)：32.9') && l.ev.join() === 'D01:t2:r2') && p1.some(l => l.text.includes('渠道：门店') && !l.text.includes('社区团购')), p1)
  const temp = entityCard(c, 'facility:002')!.series.find(s => s.label === '库温读数')
  check('dev02 数值：华氏读数带上建图时写的换算（47.3℉ ≈ 8.5℃）', !!temp?.points.some(p => p.value === '47.3℉' && p.alt === '8.5℃' && (p.altBasis ?? '').includes('华氏')), temp?.points.filter(p => p.alt))
}
{
  // Speed at set-A scale (3.3 MB graph): what the page does on open, per keystroke and per card.
  const g = load('set_a'), t = (f: () => unknown, n = 1) => { const t0 = performance.now(); for (let i = 0; i < n; i++) f(); return (performance.now() - t0) / n }
  const openCold = t(() => buildIndex(context(g)))
  // The first run of each is cold (no JIT warm-up), as on the page's first open.
  let c = context(g), ix = buildIndex(c)
  const hub = [...g.entities].sort((a, b) => b.mention_count - a.mention_count)[0]
  const cold = { search: t(() => search(ix, '代码')), card: t(() => entityCard(c, hub.id)) }
  const open = t(() => { c = context(g); ix = buildIndex(c) }, 5)
  const key = t(() => { search(ix, '代码'); search(ix, 'RV-2026'); search(ix, '订阅制 2026-04') }, 30) / 3
  const card = t(() => { entityCard(c, hub.id); eventCard(c, 'V073'); landing(c) }, 10) / 3
  console.log(`  用时（A 集）：首次打开 ${openCold.toFixed(1)} ms，之后 ${open.toFixed(1)} ms · 首次检索 ${cold.search.toFixed(1)} ms，之后每次 ${key.toFixed(2)} ms · 首张卡片 ${cold.card.toFixed(1)} ms，之后每张 ${card.toFixed(1)} ms（最大实体 ${hub.name}）`)
  check('A 集规模：首次打开 < 300 ms、每次检索 < 10 ms、每张卡片 < 60 ms（含首次）', openCold < 300 && Math.max(cold.search, key) < 10 && Math.max(cold.card, card) < 60, { openCold, open, key, card, cold })
}
{
  // hkg-graph/2.0 (WS1 candidate, task2-skill/out/claude-review-0700-02/ws1): evidence without file/format and a
  // reading guide up front, no change of facts. Every card must come out the same as on B0, and every evidence
  // entry must get its file and format back from documents.
  const WS1 = join(__dirname, '..', '..', 'task2-skill', 'out', 'claude-review-0700-02', 'ws1')
  const load2 = (name: string) => JSON.parse(readFileSync(join(WS1, name, 'knowledge_graph.json'), 'utf8')) as Graph
  for (const name of ['set_a', 'dev02']) {
    const g1 = load(name), g2 = load2(name), c1 = context(g1), c2 = context(g2)
    const ids = { entity: g1.entities.map(e => e.id), event: g1.events.map(v => v.id), statement: (g1.statements ?? []).map(s => s.id), identifier: (g1.identifiers ?? []).map(i => i.value) }
    const card = (c: typeof c1, k: string, id: string) => JSON.stringify(k === 'entity' ? entityCard(c, id) : k === 'event' ? eventCard(c, id) : k === 'statement' ? statementCard(c, id) : identifierCard(c, id))
    const diff = Object.entries(ids).flatMap(([k, xs]) => xs.filter(id => card(c1, k, id) !== card(c2, k, id)).map(id => `${k}:${id}`))
    const n = Object.values(ids).reduce((s, xs) => s + xs.length, 0)
    const { guide: _g1, ...l1 } = landing(c1), { guide: g2guide, ...l2 } = landing(c2)
    check(`${name} 2.0：${n} 张卡片与概览同 B0 一致（schema ${g2.schema}）`, g2.schema === 'hkg-graph/2.0' && !diff.length && JSON.stringify(l1) === JSON.stringify(l2), diff.slice(0, 8))
    const ev2 = evidenceMap(g2), ev1 = evidenceMap(g1)
    const bad = [...ev2.values()].filter(e => { const o = ev1.get(e.id); return !o || o.file !== e.file || o.format !== e.format })
    check(`${name} 2.0：${ev2.size} 条证据的 file、format 都从 documents 补回，且与 B0 原值相同`, g2.evidence.every(e => e.file === undefined && e.format === undefined) && !bad.length, bad.slice(0, 3).map(e => e.id))
    check(`${name} 2.0：概览显示读图说明（${g2guide.length} 段）`, g2guide.length >= 5 && g2guide.every(p => p.length > 10), g2guide.slice(0, 2))
  }
}
{
  // hkg-graph/2.1 (default: the frozen B1, builder 0.7.17-x6.18, sealed output b1-freeze-20261009-01/graphs; before it the
  // accepted WS2 0.7.6, codex-ws2-076-01/graphs-final-02, and 0.7.3, codex-ws2-073-01/graphs-final-02, passed the same checks). What is checked is the
  // app's display rule, against labels written here from the field spec's tables (§2.1–2.4, §9.2) and kept apart
  // from lib/assert.ts; the candidate's own judgements are not checked.
  // WS2_GRAPHS=<a graphs folder> runs the same checks on another output.
  const W2 = process.env.WS2_GRAPHS ?? join(__dirname, '..', '..', 'task2-skill', 'out', 'b1-freeze-20261009-01', 'graphs')
  const LBL: Record<string, Record<string, string>> = {
    record_status: { planned: '计划', cancelled: '已取消', invalid: '作废', unknown: '未标明' },
    realization: { planned: '计划', forecast: '预测', requested: '请求', proposed: '提议', negated: '否定句', hypothetical: '假设', question: '问句', unknown: '未标明' },
    qualifiers: { cancelled: '已取消', pending: '待条件', not_realized: '尚未实现', recurring: '例行', partial: '部分' },
    veracity: { confirmed: '已核实', denied: '被否认', unverified: '未证实', pending: '待核实', reported: '转述' }
  }
  type A = { record_status?: string; realization?: string; qualifiers?: string[]; veracity?: string; reported_by?: { text: string }[]; assessed_by?: { text: string }[] }
  const expect = (x: A) => {
    const who = (xs?: { text: string }[]) => (xs ?? []).map(y => y.text).filter(Boolean).join('、')
    const by = x.veracity === 'reported' ? who(x.reported_by) : who(x.assessed_by)
    return [x.record_status && x.record_status !== 'actual' ? LBL.record_status[x.record_status] : '', x.realization && x.realization !== 'actual' ? LBL.realization[x.realization] : '',
      ...[...new Set(x.qualifiers ?? [])].map(q => LBL.qualifiers[q]), x.veracity && x.veracity !== 'asserted' ? LBL.veracity[x.veracity] + (by ? ` · ${by}` : '') : ''].filter(Boolean)
  }
  for (const name of ['dev03', 'set_a']) {
    const g = JSON.parse(readFileSync(join(W2, name, 'knowledge_graph.json'), 'utf8')) as Graph, c = context(g)
    const rows: [string, string[], string[]][] = [
      ...g.events.map(v => [v.id, eventCard(c, v.id)!.state?.pills.map(p => p.label) ?? [], expect(v)] as [string, string[], string[]]),
      ...(g.statements ?? []).map(s => [s.id, statementCard(c, s.id)!.state?.pills.map(p => p.label) ?? [], expect(s)] as [string, string[], string[]])
    ]
    const wrong = rows.filter(([, got, exp]) => JSON.stringify(got) !== JSON.stringify(exp))
    const labelled = rows.filter(([, got]) => got.length).length
    check(`${name} 2.1：${rows.length} 个事件与说法的状态标签都按字段规范对应（${labelled} 个有标签；已发生、原文明述不标）`, g.schema === 'hkg-graph/2.1' && !wrong.length, wrong.slice(0, 3))
    const basis = [...g.events.map(v => eventCard(c, v.id)!.state), ...(g.statements ?? []).map(s => statementCard(c, s.id)!.state)].flatMap(st => st?.basis ?? [])
    const lost = basis.flatMap(b => b.ev).filter(e => !c.evIds.has(e))
    check(`${name} 2.1：${basis.length} 条状态依据的证据编号都在证据表中（都能打开）`, basis.length > 0 && !lost.length, [...new Set(lost)].slice(0, 5))
    const rules = g.assertion_rules ?? {}, used = new Set(basis.map(b => (b.sub ?? '').match(/（([\w.]+)）/)?.[1] ?? (b.sub ?? '').split(' · ')[0]))
    const shown = basis.filter(b => { const r = (b.sub ?? '').match(/（([\w.]+)）/)?.[1]; return !r || (rules[r] && (b.sub ?? '').startsWith(rules[r])) })
    check(`${name} 2.1：依据行都先写规则的中文说明（图谱给出说明的 ${[...used].filter(r => rules[r]).length} 条规则）`, shown.length === basis.length, basis.filter(b => !shown.includes(b)).slice(0, 2))
    const late = g.entities.flatMap(e => entityCard(c, e.id)!.statements.flatMap(grp => grp.items.filter((l, i) => l.pills?.length && grp.items.slice(0, i).some(x => !x.pills?.length)).map(l => `${e.id} ${l.to}`)))
    const flagged = g.entities.reduce((n, e) => n + entityCard(c, e.id)!.statements.reduce((k, grp) => k + grp.items.filter(l => l.pills?.length).length, 0), 0)
    check(`${name} 2.1：实体卡的说法分组中，有状态标签的 ${flagged} 行都排在没有标签的前面（不被折叠藏起）`, flagged > 0 && !late.length, late.slice(0, 3))
    const lineUnknown = g.entities.flatMap(e => { const k = entityCard(c, e.id)!; return [...k.timeline, ...k.statements.flatMap(s => s.items)] }).filter(l => l.pills?.some(p => p.value === 'unknown')).length
    const unk = g.events.filter(v => v.realization === 'unknown')
    check(`${name} 2.1：列表行不单独标“未标明”（只说明原文没有标记）；${unk.length} 个这样的事件，卡片顶部仍标出`, lineUnknown === 0 && unk.every(v => eventCard(c, v.id)!.state!.pills.some(p => p.label === '未标明')), lineUnknown)
    // the label legend (0.3.2): its counts against the JSON, counted here without lib/assert.ts
    const all = ([...g.events, ...(g.statements ?? []), ...(g.records ?? [])] as A[]).filter(x => x.realization || x.veracity || x.record_status)
    const n = (f: 'realization' | 'veracity' | 'record_status' | 'qualifiers', v: string) => all.filter(x => f === 'qualifiers' ? (x.qualifiers ?? []).includes(v) : x[f] === v).length
    const lg = legend(all)
    const keyWant = { planned: n('realization', 'planned') + n('record_status', 'planned'), negated: n('realization', 'negated'), unknown: n('realization', 'unknown') + n('record_status', 'unknown'), denied: n('veracity', 'denied') }
    const otherWant = Object.entries({ realization: ['forecast', 'requested', 'proposed', 'hypothetical', 'question'], qualifiers: Object.keys(LBL.qualifiers), veracity: ['confirmed', 'unverified', 'pending', 'reported'], record_status: ['cancelled', 'invalid'] })
      .flatMap(([f, vs]) => vs.map(v => [`${f}:${v}`, n(f as 'realization', v)] as [string, number])).filter(([, k]) => k > 0).sort()
    const otherGot = lg.other.flatMap(gr => gr.rows.map(r => [r.key, r.n] as [string, number])).sort()
    check(`${name} 标签说明：计划 ${keyWant.planned}、否定句 ${keyWant.negated}、未标明 ${keyWant.unknown}、被否认 ${keyWant.denied}，其他 ${otherWant.length} 种标签的条数都与图谱一致`,
      JSON.stringify(Object.fromEntries(lg.key.map(k => [k.key, k.n]))) === JSON.stringify(keyWant) && JSON.stringify(otherGot) === JSON.stringify(otherWant) && lg.items === all.length, { key: lg.key.map(k => [k.key, k.n]), otherGot, otherWant })
    const unexplained = [...used].filter(r => r && !rules[r])
    if (unexplained.length) console.log(`  信息：${name} 有 ${unexplained.length} 条规则图谱没有给出说明，界面照原名显示：${unexplained.join('、')}`)
    if (name === 'dev03') {
      const s72 = statementCard(c, 'S072')!.state!, s23 = statementCard(c, 'S023')!.state!
      check('dev03 2.1：S072 标“被否认”，依据引原文“该说法不属实”', s72.pills.some(p => p.value === 'denied' && p.label.startsWith('被否认') && p.tone === 'bad') && s72.basis.some(b => (b.sub ?? '').includes('原文「该说法不属实」')), s72)
      check('dev03 2.1：S023 标“转述 · 学校”（原文的说话人）', s23.pills.some(p => p.label === '转述 · 学校'), s23.pills)
      // a strike would read as the opposite when the words already say “取消”; only a refuted claim is struck through
      const s58 = statementCard(c, 'S058')!.state!
      check('dev03 2.1：被否认的说法划线（S072）；已取消的说法不划线，只标“已取消”（S058 原文就写着“取消”）', lineState(s72.pills) === 'denied' && lineState(s58.pills) === 'negated' && s58.pills.some(p => p.label === '已取消'), [lineState(s72.pills), lineState(s58.pills)])
    } else {
      const fromPlanned = (g.metrics ?? []).filter(m => m.subject && m.evidence.some(e => c.recByCell.get(e)?.record_status === 'planned'))
      const noted = fromPlanned.filter(m => entityCard(c, m.subject!)!.series.find(s => s.label === (m.label || m.metric))?.points.find(p => p.ev.includes(m.evidence[0]))?.note?.includes('计划中的记录'))
      check(`set_a 2.1：取自计划行的 ${fromPlanned.length} 个数值都注明“计划中的记录”`, fromPlanned.length > 0 && noted.length === fromPlanned.length, fromPlanned.length - noted.length)
      const neg = g.events.find(v => v.realization === 'negated')!, pl = g.events.find(v => v.realization === 'planned')!
      check('set_a 2.1：否定句的事件标“否定句”、灰点不划线（标题常已含“无法”“未”）；计划的事件空心', eventCard(c, neg.id)!.state!.pills.some(p => p.label === '否定句') && lineState(eventCard(c, neg.id)!.state!.pills) === 'negated' && lineState(eventCard(c, pl.id)!.state!.pills) === 'planned', [neg.id, pl.id])
    }
  }
  const c0 = context(load('dev02'))
  check('旧图谱（1.1）：没有状态字段时不显示状态，事件卡 state 为空，行上没有标签', c0.g.events.every(v => eventCard(c0, v.id)!.state === null) && c0.g.entities.every(e => entityCard(c0, e.id)!.timeline.every(l => !l.pills)))
}
{
  // hkg-overview/1.0 (WS3 core accepted 10-05, now in the B1 output above; the WS3 sealed output
  // codex-ws3-core-02/graphs-sealed-candidate, builder 0.7.0-ws3.2, passes the same checks): the overview is shown as written. Every item is a row with its full text, the counts and omissions
  // are the builder's, every detail id resolves. OV_GRAPHS=<a graphs folder> runs the same checks on another output.
  const OVD = process.env.OV_GRAPHS ?? join(__dirname, '..', '..', 'task2-skill', 'out', 'b1-freeze-20261009-01', 'graphs')
  type Sec = { items?: { kind: string; text: string; state?: Record<string, Record<string, unknown>> }[]; candidate_count?: number; omitted?: { count?: number } }
  for (const name of ['dev02', 'dev03', 'set_a']) {
    const g = JSON.parse(readFileSync(join(OVD, name, 'knowledge_graph.json'), 'utf8')) as Graph, c = context(g)
    const ov = g.overview as Record<string, Sec>, keys = Object.keys(ov).filter(k => k !== 'meta'), info = overviewInfo(c)
    check(`${name} 概览层：${keys.length} 个部分都有入口`, !!info && info.tiles.length === keys.length && keys.every(k => info.tiles.some(t => t.key === k)), info?.tiles.map(t => t.key))
    const views = keys.map(k => [k, overviewSection(c, k)!] as const)
    const wrongCount = views.filter(([k, v]) => v.groups.reduce((n, gr) => n + gr.rows.length, 0) !== (ov[k].items?.length ?? 0) || v.omitted !== (ov[k].omitted?.count ?? 0) || v.candidates !== (ov[k].candidate_count ?? v.shown)).map(([k]) => k)
    const n = views.reduce((s, [, v]) => s + v.shown, 0), omitted = views.reduce((s, [, v]) => s + v.omitted, 0)
    check(`${name} 概览层：${n} 个条目逐条成行；列出、候选与省略（共 ${omitted} 条）条数与图谱所写一致`, !wrongCount.length, wrongCount)
    const sameText = views.every(([k, v]) => JSON.stringify(v.groups.flatMap(gr => gr.rows.map(r => r.text)).sort()) === JSON.stringify((ov[k].items ?? []).map(it => it.text).sort()))
    check(`${name} 概览层：每行保留条目原文，与 JSON 一字不差；复制的文字含全部条目`, sameText && views.every(([k]) => (ov[k].items ?? []).every(it => ovText(c, OV + k).includes(it.text))))
    const rows = views.flatMap(([, v]) => v.groups.flatMap(gr => gr.rows))
    const refs = rows.flatMap(r => [...r.refs, ...r.limits]), missing = refs.filter(r => r.missing), cards = refs.filter(r => r.to)
    check(`${name} 概览层：${refs.length} 个明细编号都在图谱中（${cards.length} 个能打开卡片）`, !missing.length && cards.every(r => kindOf(c, r.to!)), missing.slice(0, 3))
    const ev = rows.flatMap(r => r.ev), lost = ev.filter(e => !c.evIds.has(e))
    check(`${name} 概览层：${ev.length} 个出处都在证据表中，都能打开`, !lost.length, [...new Set(lost)].slice(0, 3))
    const badTitle = rows.filter(r => !r.title.trim() || /undefined|\[object |^\s*[{[]|[{}]"/.test(r.title))
    const linked = rows.filter(r => r.to).length
    check(`${name} 概览层：每行有可读的标题（不是 JSON 片段）；${linked}/${rows.length} 行能打开对应卡片`, !badTitle.length && rows.every(r => !r.to || kindOf(c, r.to)), badTitle.slice(0, 2).map(r => r.title.slice(0, 60)))
    const states = keys.flatMap(k => ov[k].items ?? []).filter(it => Object.values(it.state ?? {}).some(s => 'realization' in s || 'veracity' in s)).length
    if (states) check(`${name} 概览层：${states} 个条目带 2.1 状态字段，其中有状态标签的行显示标签`, rows.some(r => r.pills?.length))
  }
  const w1 = JSON.parse(readFileSync(join(__dirname, '..', '..', 'task2-skill', 'out', 'claude-review-0700-02', 'ws1', 'dev02', 'knowledge_graph.json'), 'utf8')) as Graph
  check('没有概览层的图谱（1.1、WS1 的 2.0）不显示概览层', overviewInfo(context(load('dev02'))) === null && overviewInfo(context(w1)) === null)
}
{
  const g = [...guideText('说明一\n\n说明二'), ...guideText({ 先看概览: '按编号核对\n记录日期不是发生日期', 编号: ['Dxx 为文档', 'V 为事件'] })]
  check('读图说明（2.0）：文字、列表与分节都转成段落', JSON.stringify(g) === JSON.stringify(['说明一', '说明二', '先看概览：按编号核对', '先看概览：记录日期不是发生日期', '编号：Dxx 为文档', '编号：V 为事件']), g)
}
console.log(failed ? `失败 ${failed} 项` : '全部通过')
process.exit(failed ? 1 : 0)
