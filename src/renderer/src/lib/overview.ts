// The graph's overview layer (`overview`, hkg-overview/1.0, WS3): the compact part a model reads first, as rows
// the 检索 page can show. Pure, no React (checked by scripts/browse-check.ts). A row's title comes from the graph
// object the item points at when there is one (event title, claim text, note, conflict topic…); every row keeps
// the item's full text exactly as the model reads it, its detail ids and its evidence. Nothing is recomputed.
import { kindOf, nameOf, ROLE, ST_KIND, type Ctx } from './browse'
import { hasAssertions, pills, type Pill } from './assert'

/** Card ids for overview sections: `@ov:timelines`. */
export const OV = '@ov:'
export const isOv = (id: string | null | undefined): id is string => !!id && id.startsWith(OV)

export interface OvRef { section: string; id?: string; doc?: string; value?: string; pointer?: string }
export interface OvItem {
  kind: string; text: string; detail_refs?: OvRef[]; evidence?: string[]; evidence_more?: number; evidence_note?: string
  subjects?: string[]; state?: Record<string, Record<string, unknown>>; limitations?: OvRef[]; [k: string]: unknown
}
export interface OvSection {
  items?: OvItem[]; candidate_count?: number; shortened_count?: number
  omitted?: { count?: number; detail_sections?: string[]; reason?: string; text?: string }
  unavailable_reason?: string; path_stats?: { max_hops?: number; enumerated_paths?: number; unexpanded_branches?: Record<string, unknown> }
}
export interface OvMeta { version?: string; target_chars?: number; budget_chars?: number; serialized_chars?: number; state_note?: string; source_note?: string }

/** Sections in the order of the plan's overview table (§3.2), with what each is for. */
const SECTIONS: [key: string, label: string, purpose: string][] = [
  ['documents', '文档', '文档编号、文件名、格式与角色'],
  ['evidence_index', '证据索引', '每份文档已保存的证据条数与类型'],
  ['entity_cards', '实体卡', '各格式中的名称、编号、属性与数值、直接关系、陈述'],
  ['timelines', '时间线', '按实体与日期排列的事件，注明日期角色；以及图谱已保存的推导'],
  ['causes', '因果', '图谱记录的因果、归因、应对说法，以及至多 3 跳的因果链'],
  ['aggregates', '合计', '实体 × 指标 × 期间的合计'],
  ['tables', '表格', '跨页表与续表的结构，以及表格行'],
  ['hidden', '隐藏与备注', '隐藏行列与工作表、批注、演讲者备注、备注线索'],
  ['identifiers', '编号', '同一编号出现的各个场景；同号不等于同一对象'],
  ['routes', '图中路线', '图中有向连线组成的分段序列，不判定实际可达'],
  ['conflicts', '冲突与未确认', '材料之间的冲突与未确认事项，各方说法不拆开']
]
const KIND: Record<string, string> = {
  document: '文档', document_evidence: '证据', entity_names: '名称', entity_properties: '属性', attribute: '属性',
  metric_series: '指标序列', observation_series: '矩阵属性', observation: '矩阵属性', relation_series: '直接关系', relation: '关系',
  statement: '陈述', event: '事件', derivation: '推导', causal: '因果说法', attribution: '归因', exemption: '不受影响', response: '应对',
  causal_chain: '因果链', table_structure: '表结构', table_record: '表格行', note_clue: '备注线索', hidden_location: '隐藏位置',
  visibility_evidence: '隐藏或备注原文', visibility_statement: '隐藏或备注陈述', identifier_contexts: '编号场景', diagram_route: '图中路线',
  blocked_link: '有限制的连线', conflicts: '冲突', uncertain: '未确认'
}
const OMIT_REASON: Record<string, string> = { budget: '体积预算', none: '', no_graph_items: '图谱中没有可列条目' }
const ID_STATUS: Record<string, string> = { reused: '同号多用', unique: '只出现在一个场景', ambiguous: '含义不明' }
const BLOCKED: Record<string, string> = { direction_unconfirmed: '方向未确认', proposed: '待确认', missing_evidence: '缺证据', denied: '被否认' }
const PRECISION: Record<string, string> = { day: '日', month: '月', quarter: '季度', year: '年' }
const HIDDEN: Record<string, string> = { has_hidden_rows: '含隐藏行', has_hidden_columns: '含隐藏列', has_hidden_cols: '含隐藏列', 'hidden:sheet': '隐藏工作表', hidden_sheet: '隐藏工作表', 'hidden:row': '隐藏行', 'hidden:column': '隐藏列', speaker_notes: '演讲者备注', comment: '批注', comments: '批注' }
/** Flags written in an item's text as a JSON array (`["has_hidden_rows"]`), in words. */
const flagsIn = (text: string) => { try { return (JSON.parse(text.match(/\[("[^\]]*)\]/)?.[0] ?? '[]') as string[]).map(f => HIDDEN[f] ?? f) } catch { return [] } }

export interface RefChip { key: string; label: string; tip: string; to?: string; missing?: boolean }
export interface OvRow { title: string; sub?: string; text: string; to?: string; refs: RefChip[]; ev: string[]; more: number; limits: RefChip[]; pills?: Pill[]; diag?: boolean }
export interface OvGroup { kind: string; label: string; rows: OvRow[] }
export interface OvTile { key: string; label: string; purpose: string; shown: number; candidates: number; omitted: number; chars: number; unavailable?: string }
export interface OvSecView extends OvTile { omittedText?: string; omittedReason?: string; shortened: number; stats?: string; groups: OvGroup[] }
export interface OvInfo { version: string; chars?: number; target?: number; budget?: number; notes: string[]; tiles: OvTile[] }

const clip = (s: string, n = 90) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const sectionsOf = (c: Ctx) => (c.g.overview ?? null) as (Record<string, unknown> & { meta?: OvMeta }) | null
const sectionKeys = (ov: Record<string, unknown>) => [...SECTIONS.map(s => s[0]).filter(k => k in ov), ...Object.keys(ov).filter(k => k !== 'meta' && !SECTIONS.some(s => s[0] === k))]
const labelOf = (key: string) => SECTIONS.find(s => s[0] === key)?.[1] ?? key

/* ------------------------------------------------------------------ lookups (one per graph) */

type Obj = Record<string, unknown> & { id?: string }
interface Look { by: Map<string, Map<string, Obj>> }
const looks = new WeakMap<Ctx, Look>()
function look(c: Ctx): Look {
  let l = looks.get(c)
  if (!l) {
    const g = c.g as unknown as Record<string, unknown>, by = new Map<string, Map<string, Obj>>()
    for (const s of ['relations', 'metrics', 'observations', 'records', 'notes', 'derivations', 'conflicts', 'uncertain', 'tables']) {
      const xs = Array.isArray(g[s]) ? (g[s] as Obj[]) : []
      by.set(s, new Map(xs.filter(x => typeof x.id === 'string').map(x => [x.id as string, x])))
    }
    by.set('evidence', new Map(c.g.evidence.map(e => [e.id, e as unknown as Obj])))
    l = { by }; looks.set(c, l)
  }
  return l
}
const get = (c: Ctx, section: string, id?: string) => (id ? look(c).by.get(section)?.get(id) : undefined)
const str = (x: unknown) => (typeof x === 'string' ? x : x == null ? '' : String(x))

/** A detail reference as a small tag: what it is (tooltip), and the card it opens when the app has one. */
export function refChip(c: Ctx, r: OvRef): RefChip {
  const s = r.section, id = r.id ?? ''
  const card = (to: string | undefined) => (to && kindOf(c, to) ? to : undefined)
  if (s === 'documents') {
    const d = c.g.documents.find(x => x.doc === r.doc)
    return { key: `doc:${r.doc}`, label: r.doc ?? '', tip: d ? `文档 ${d.doc}：${d.file}` : '图谱中没有这份文档', missing: !d }
  }
  if (s === 'identifiers') return { key: `idf:${r.value}`, label: r.value ?? '', tip: `编号 ${r.value}`, to: card(r.value), missing: !c.idf.has(r.value ?? '') }
  if (s === 'entities') return { key: id, label: id, tip: `对象：${nameOf(c, id)}`, to: card(id), missing: !c.ent.has(id) }
  if (s === 'events') return { key: id, label: id, tip: `事件：${c.evt.get(id)?.title ?? '图谱中没有'}`, to: card(id), missing: !c.evt.has(id) }
  if (s === 'statements') return { key: id, label: id, tip: `说法：${clip(c.st.get(id)?.text ?? '图谱中没有')}`, to: card(id), missing: !c.st.has(id) }
  if (s === 'evidence') return { key: `ev:${id}`, label: id, tip: `证据 ${id}`, missing: !c.evIds.has(id) }
  const x = get(c, s, id)
  if (!x) return { key: `${s}:${id}`, label: id, tip: `图谱中没有 ${s} ${id}`, missing: true }
  if (s === 'relations') return { key: id, label: id, tip: `关系：${nameOf(c, str(x.source))} —${str(x.label) || str(x.type)}→ ${nameOf(c, str(x.target))}（点开看起点的卡片）`, to: card(str(x.source)) }
  if (s === 'metrics') return { key: id, label: id, tip: `数值：${str(x.label) || str(x.metric)} ${str(x.value)}${str(x.unit)}${x.period ? ` · ${str(x.period)}` : ''}`, to: card(str(x.subject)) }
  if (s === 'observations') return { key: id, label: id, tip: `${str(x.subject_label)}：${str(x.attribute)}=${str(x.value)}`, to: card(str(x.subject)) }
  if (s === 'records') return { key: id, label: id, tip: `表格行 ${str(x.cite) || `${str(x.table)} 第${str(x.row)}行`}` }
  if (s === 'notes') return { key: id, label: id, tip: `备注：${clip(str(x.text))}`, to: card(str(x.linked_event)) }
  if (s === 'derivations') return { key: id, label: id, tip: `推导：${clip(str(x.conclusion) || str(x.text))}` }
  if (s === 'conflicts') return { key: id, label: id, tip: `冲突：${str(x.topic) || str(x.kind)}`, to: card(str(x.event)) ?? card(str(x.identifier)) }
  if (s === 'uncertain') return { key: id, label: id, tip: `未确认：${clip(str(x.text) || str(x.kind))}`, to: card((x.entities as string[] | undefined)?.[0]) }
  if (s === 'tables') return { key: id, label: id, tip: `表：${str(x.caption) || id}${x.cite ? ` · ${str(x.cite)}` : ''}` }
  return { key: `${s}:${id}`, label: id, tip: `${s} ${id}` }
}

/* ------------------------------------------------------------------ rows */

/** The item's own words before the id list the builder appends (“（V001；D05:b8~74）”), without the JSON dumps
 *  (“已有结构 {…}”, “属性={…}”) that are there for a model. Only for display; the full text stays on the row. */
export function headOf(it: OvItem): string {
  const firsts = [...(it.detail_refs ?? []).map(r => r.id ?? r.doc ?? r.value), ...(it.evidence ?? [])].filter((x): x is string => !!x)
  let cut = -1
  for (const f of firsts) { const i = it.text.indexOf('（' + f); if (i >= 0 && (cut < 0 || i < cut)) cut = i }
  return stripJson(cut >= 0 ? it.text.slice(0, cut) : it.text)
}
function stripJson(s: string): string {
  const re = /[；;]?\s*(?:已有结构|原有属性|已保存结构|原文属性|未确认字段|属性=|依据=|原有状态：[^；{]*)\s*[{[]/g
  let out = s, m: RegExpExecArray | null
  re.lastIndex = 0
  while ((m = re.exec(out))) {
    let i = m.index + m[0].length - 1, depth = 0, inStr = false
    for (; i < out.length; i++) {
      const ch = out[i]
      if (inStr) { if (ch === '\\') i++; else if (ch === '"') inStr = false; continue }
      if (ch === '"') inStr = true
      else if (ch === '{' || ch === '[') depth++
      else if (ch === '}' || ch === ']') { depth--; if (depth === 0) break }
    }
    out = out.slice(0, m.index) + out.slice(i + 1)
    re.lastIndex = m.index
  }
  return out.replace(/^[；\s]+|[；\s]+$/g, '')
}
const rest = (head: string) => head.split('；').slice(1).join('；')
const names = (c: Ctx, ids?: string[]) => (ids ?? []).filter(x => c.ent.has(x)).map(x => nameOf(c, x)).join('、')
const firstRef = (it: OvItem, section: string) => it.detail_refs?.find(r => r.section === section)?.id

function titleOf(c: Ctx, it: OvItem): { title: string; sub?: string; to?: string } {
  const head = headOf(it), subj = names(c, it.subjects), s0 = it.subjects?.find(x => c.ent.has(x))
  switch (it.kind) {
    case 'document': case 'document_evidence': {
      const doc = it.detail_refs?.find(r => r.section === 'documents')?.doc, d = c.g.documents.find(x => x.doc === doc)
      if (!d) break
      const role = d.role === 'material' ? '材料' : d.role === 'question' ? '问题文档（不是事实来源）' : d.role
      return it.kind === 'document' ? { title: `${d.doc} · ${d.file}`, sub: [d.format_label ?? d.format, role].filter(Boolean).join(' · ') }
        : { title: `${d.doc} · ${d.file}`, sub: `已保存 ${str(it.count)} 条证据` }
    }
    case 'event': {
      const v = c.evt.get(str(it.event)); if (!v) break
      const dates = (it.dates as { value: string; role?: string; precision?: string }[] | undefined ?? [])
        .map(d => `${ROLE[d.role ?? ''] ?? '日期'} ${d.value}${d.precision && PRECISION[d.precision] ? `（精确到${PRECISION[d.precision]}）` : ''}`)
      return { title: v.title, sub: [dates.join('；'), subj && `${str(it.subject_role) || '主体'}：${subj}`].filter(Boolean).join(' · '), to: v.id }
    }
    case 'derivation': {
      const d = get(c, 'derivations', firstRef(it, 'derivations')), ev = firstRef(it, 'events')
      if (!d) break
      if (!d.conclusion && d.target) { // a claim's state taken from a neighbouring sentence (2.1 claim_status_link)
        const t = c.st.get(str(d.target)), lab = d.veracity ? pills({ veracity: str(d.veracity) })[0]?.label : ''
        return { title: `${t ? `「${clip(t.text, 50)}」` : str(d.target)}${lab ? `：${lab}` : ''}${d.annotation ? `（依据 ${str(d.annotation)}）` : ''}`, sub: c.rules[str(d.rule)] ?? (d.rule ? `规则：${str(d.rule)}` : undefined), to: t?.id }
      }
      return { title: str(d.conclusion) || `${str(d.kind)}：${str(d.rule)}`, sub: d.rule ? `规则：${clip(c.rules[str(d.rule)] ?? str(d.rule), 120)}` : undefined, to: ev && c.evt.has(ev) ? ev : undefined }
    }
    case 'statement': case 'causal': case 'attribution': case 'exemption': case 'response': case 'visibility_statement': {
      const s = c.st.get(firstRef(it, 'statements') ?? ''); if (!s) break
      const linked = (it.linked as { factor?: string; value?: number; unit?: string }[] | undefined ?? []).map(f => `${f.factor ?? ''} ${f.value ?? ''}${f.unit ?? ''}`.trim())
      return { title: s.text, sub: [ST_KIND[s.kind] ?? s.kind, linked.length ? `贡献：${linked.join('；')}` : '', subj].filter(Boolean).join(' · '), to: s.id }
    }
    case 'causal_chain': case 'diagram_route': {
      const nodes = (it.nodes as string[] | undefined ?? []), hops = (it.hops as { relation?: string; state?: { status?: string }; line_label?: string }[] | undefined ?? [])
      if (!nodes.length) break
      const sub = it.kind === 'causal_chain'
        ? `${hops.length} 跳${hops.some(h => h.state?.status === 'derived') ? ' · 含推导关系' : ''}${it.end_note ? ` · ${str(it.end_note)}` : ''}`
        : [`线路标注：${(it.line_labels as string[] | undefined ?? []).join('、') || '未标注'}`, it.mixed_line_labels ? '不同线路标签不表示同线直达' : '', it.labels_incomplete ? '部分连线没有标注' : '', str(it.end_note)].filter(Boolean).join(' · ')
      return { title: nodes.map(n => nameOf(c, n)).join(' → '), sub, to: nodes.find(n => kindOf(c, n)) }
    }
    case 'blocked_link': case 'relation': {
      const r = get(c, 'relations', firstRef(it, 'relations')); if (!r) break
      const why = (it.blocked_reasons as string[] | undefined ?? []).map(x => BLOCKED[x] ?? x)
      return { title: `${nameOf(c, str(r.source))} —${str(r.label) || str(r.type)}→ ${nameOf(c, str(r.target))}`, sub: why.length ? `限制：${why.join('、')}` : rest(head) || undefined, to: kindOf(c, str(r.source)) ? str(r.source) : undefined }
    }
    case 'table_record': {
      const rc = get(c, 'records', firstRef(it, 'records'))
      return { title: [rc ? str(rc.cite) || `${str(rc.table)} 第${str(rc.row)}行` : `${str(it.table)} 第${str(it.row)}行`, subj].filter(Boolean).join(' · '), sub: rest(head) || undefined, to: s0 }
    }
    case 'table_structure': {
      const t = get(c, 'tables', firstRef(it, 'tables')); if (!t) break
      const flags = (t.flags as string[] | undefined ?? []), pages = (t.pages as number[] | undefined ?? [])
      return { title: `${str(t.caption) || str(t.id)}`, sub: [str(t.cite), t.rows != null ? `${str(t.rows)} 行` : '', pages.length > 1 ? `跨 ${pages.join('、')} 页` : '', flags.includes('continuation_without_header') ? '续表没有表头' : '', ...(t.notes as string[] | undefined ?? [])].filter(Boolean).join(' · ') }
    }
    case 'note_clue': {
      const n = get(c, 'notes', firstRef(it, 'notes')); if (!n) break
      const ev = str(it.linked_event), where = [str(n.table_caption), n.row != null ? `第${str(n.row)}行` : '', n.column ? `「${str(n.column)}」` : ''].join(' ').trim()
      return { title: str(n.text), sub: [where, it.row_related === false ? '与所在行无关' : '', ev && c.evt.has(ev) ? `对应事件：${c.evt.get(ev)!.title}` : ''].filter(Boolean).join(' · '), to: ev && c.evt.has(ev) ? ev : s0 }
    }
    case 'observation': {
      const o = get(c, 'observations', firstRef(it, 'observations')); if (!o) break
      return { title: `${str(o.subject_label) || nameOf(c, str(o.subject))}：${str(o.attribute)} = ${str(o.value)}`, sub: str(o.table) || undefined, to: kindOf(c, str(o.subject)) ? str(o.subject) : undefined }
    }
    case 'hidden_location': case 'visibility_evidence': {
      const t = get(c, 'tables', firstRef(it, 'tables')), e = get(c, 'evidence', it.detail_refs?.find(r => r.section === 'evidence')?.id)
      const flags = flagsIn(it.text)
      if (t) return { title: `${str(t.caption) || str(t.id)}${t.cite ? `（${str(t.cite)}）` : ''}`, sub: flags.join('、') || undefined }
      if (e) return { title: it.kind === 'visibility_evidence' ? str(e.quote) : `${str(e.cite)}`, sub: [str(e.cite), ...flags].filter(Boolean).join(' · ') || undefined }
      break
    }
    case 'identifier_contexts': {
      const v = str(it.value)
      return { title: `编号 ${v}`, sub: [ID_STATUS[str(it.status)] ?? str(it.status), it.contexts_count != null ? `${str(it.contexts_count)} 个场景` : ''].filter(Boolean).join(' · '), to: c.idf.has(v) ? v : undefined }
    }
    case 'conflicts': {
      const x = get(c, 'conflicts', firstRef(it, 'conflicts')); if (!x) break
      const claims = (x.claims as { value?: unknown; docs?: string[] }[] | undefined ?? []).map(cl => `${str(cl.value)}${cl.docs?.length ? `（${cl.docs.join('、')}）` : ''}`)
      return { title: str(x.topic) || str(x.kind), sub: [claims.join(' ／ '), str(x.resolution)].filter(Boolean).join(' · '), to: kindOf(c, str(x.event)) ? str(x.event) : kindOf(c, str(x.identifier)) ? str(x.identifier) : undefined }
    }
    case 'uncertain': {
      const x = get(c, 'uncertain', firstRef(it, 'uncertain')); if (!x) break
      const ents = x.entities as string[] | undefined
      return { title: str(x.text) || str(x.kind), sub: str(x.kind), to: ents?.find(e => c.ent.has(e)) }
    }
  }
  // entity cards and the rest: the subject, then the item's own words
  const parts = head.split('；'), lead = parts[0] ?? ''
  if (s0 && (lead === nameOf(c, s0) || subj.startsWith(lead))) {
    const second = it.kind === 'metric_series' ? parts[1] : ''
    return { title: [subj, second].filter(Boolean).join(' · '), sub: (second ? parts.slice(2) : parts.slice(1)).join('；') || undefined, to: s0 }
  }
  return { title: clip(head || it.text, 120), sub: undefined, to: s0 }
}

function rowOf(c: Ctx, it: OvItem): OvRow {
  const t = titleOf(c, it)
  const refs = (it.detail_refs ?? []).filter(r => r.section !== 'evidence').map(r => refChip(c, r))
  const ev = [...new Set([...(it.evidence ?? []), ...(it.detail_refs ?? []).filter(r => r.section === 'evidence' && r.id).map(r => r.id!)])]
  // the state of the item's own object, when it carries 2.1 fields (a bare 未标明 is left off, as on other lines)
  const own = (it.detail_refs ?? []).map(r => r.id).find(id => id && it.state?.[id] && hasAssertions(it.state[id]))
  const ps = own ? pills(it.state![own]).filter(p => p.value !== 'unknown') : []
  return {
    title: t.title || clip(it.text, 120), sub: t.sub, text: it.text, to: t.to, refs, ev, more: Number(it.evidence_more) || 0,
    limits: (it.limitations ?? []).map(r => refChip(c, r)), pills: ps.length ? ps : undefined, diag: it.diagnostic === true || it.kind === 'diagnostic'
  }
}

/* ------------------------------------------------------------------ sections */

const charsOf = (x: unknown) => JSON.stringify(x ?? null).length
function tileOf(key: string, sec: OvSection): OvTile {
  const purpose = SECTIONS.find(s => s[0] === key)?.[2] ?? ''
  const shown = sec.items?.length ?? 0
  return { key, label: labelOf(key), purpose, shown, candidates: sec.candidate_count ?? shown, omitted: sec.omitted?.count ?? 0, chars: charsOf(sec), unavailable: sec.unavailable_reason }
}

/** The overview at a glance (null when the graph has none): version, size against its target, notes, one tile per section. */
export function overviewInfo(c: Ctx): OvInfo | null {
  const ov = sectionsOf(c); if (!ov) return null
  const m = (ov.meta ?? {}) as OvMeta
  return {
    version: m.version ?? '概览层', chars: m.serialized_chars, target: m.target_chars, budget: m.budget_chars,
    notes: [m.state_note, m.source_note].filter((x): x is string => !!x),
    tiles: sectionKeys(ov).map(k => tileOf(k, (ov[k] ?? {}) as OvSection))
  }
}

/** One section as grouped rows, in the order the builder wrote them (it sorts by importance). */
export function overviewSection(c: Ctx, key: string): OvSecView | null {
  const ov = sectionsOf(c), sec = ov?.[key] as OvSection | undefined
  if (!ov || !sec || key === 'meta') return null
  const groups = new Map<string, OvGroup>()
  for (const it of sec.items ?? []) {
    const g = groups.get(it.kind) ?? { kind: it.kind, label: KIND[it.kind] ?? it.kind, rows: [] }
    groups.set(it.kind, g); g.rows.push(rowOf(c, it))
  }
  const ps = sec.path_stats
  return {
    ...tileOf(key, sec), shortened: sec.shortened_count ?? 0,
    omittedText: sec.omitted?.count ? sec.omitted.text : undefined, omittedReason: OMIT_REASON[sec.omitted?.reason ?? ''] ?? sec.omitted?.reason,
    stats: ps ? [ps.max_hops != null ? `最多 ${ps.max_hops} 跳` : '', ps.enumerated_paths != null ? `列出 ${ps.enumerated_paths} 条连贯路径` : '', Object.keys(ps.unexpanded_branches ?? {}).length ? `${Object.keys(ps.unexpanded_branches!).length} 处未展开` : ''].filter(Boolean).join(' · ') : undefined,
    groups: [...groups.values()]
  }
}

/** Breadcrumb label for a section card. */
export const ovLabel = (id: string) => `概览层 · ${labelOf(id.slice(OV.length))}`

/** A section as plain text: the items exactly as the model reads them. */
export function ovText(c: Ctx, id: string): string {
  const key = id.slice(OV.length), sec = sectionsOf(c)?.[key] as OvSection | undefined
  if (!sec) return ''
  return [`概览层 · ${labelOf(key)}（列出 ${sec.items?.length ?? 0} 条，候选 ${sec.candidate_count ?? 0} 条）`, '',
    ...(sec.items ?? []).map(it => `- ${it.text}`), ...(sec.omitted?.count ? ['', sec.omitted.text ?? ''] : []), ...(sec.unavailable_reason ? ['', sec.unavailable_reason] : [])].join('\n')
}
