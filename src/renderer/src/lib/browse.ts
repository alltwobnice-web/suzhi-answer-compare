// Search and browse over the graph JSON: what the 检索 page shows. Pure functions, no React, so they
// can be checked against real graphs (scripts/browse-check.ts). Every line keeps its evidence ids.
import type { Graph, Entity, GraphEvent, Relation, Statement, Metric, Identifier, Note, TableRecord } from './model'
import { pills, basisLines, hasAssertions, lineState, type Pill, type BasisLine } from './assert'

export type Kind = 'entity' | 'event' | 'statement' | 'identifier'
export interface Hit { kind: Kind; id: string; title: string; type: string; sub: string; score: number; via?: string }
/** One line of a card. `to` opens another card; `ev` are evidence ids for the reader; `sub` is a second, quieter line;
 *  `pills` are the item's assertion states (hkg-graph/2.1, lib/assert.ts). */
export interface Line { text: string; ev: string[]; to?: string; tag?: string; tone?: 'warn' | 'muted'; date?: string; sub?: string; pills?: Pill[] }
/** An item's assertion states and the basis of each, when the graph carries them (2.1). */
export interface StateView { pills: Pill[]; basis: BasisLine[] }

const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
const uniq = <T,>(xs: T[]) => [...new Set(xs)]
export const ROLE: Record<string, string> = { occurred: '发生', planned: '计划', recorded: '记录' }
/** Relation status as shown. `confirmed` only means the extraction rule accepted it (the graph's reading guide says
 *  so; it is not veracity=confirmed), and covers name-rule relations too: it gets no label, the basis line says
 *  where the relation came from. */
export const REL_STATUS: Record<string, string> = { confirmed: '', derived: '推导', proposed: '待确认' }
export const ST_KIND: Record<string, string> = { attribution: '归因', causal: '因果', risk: '风险', response: '应对', exemption: '不受影响', exclusivity: '独有说明', metric_claim: '数值说法', no_change: '未调整', hidden_text: '隐藏文字', out_of_view: '隐藏内容', omission: '另附未列', action_assertion: '行内动作', source_statement: '原文说法' }
const ST_ORDER = Object.keys(ST_KIND)
const FMT_ORDER = ['pdf', 'docx', 'xlsx', 'pptx', 'image', 'text', 'csv']
/** How the builder arrived at a relation (`bases`), in words. */
const BASIS: Record<string, string> = { cause_column: '表格原因列', causal_sentence: '因果句', cause_list: '原因列举', attribution: '归因说明', section_heading: '章节标题', diagram_edge: '图中连线', feedback_table: '反馈表', name_rule: '名称规则', transactions: '交易记录', text: '正文' }
const basisOf = (r: Relation) => (r.bases ?? []).map(b => b.startsWith('table_column:') ? `表格「${b.slice(13)}」列` : BASIS[b] ?? b).join('、') || undefined

/* ------------------------------------------------------------------ lookups */

export interface Ctx {
  g: Graph
  ent: Map<string, Entity>; evt: Map<string, GraphEvent>; st: Map<string, Statement>; idf: Map<string, Identifier>
  docFormat: Map<string, string>
  causesOut: Map<string, Relation[]>; causesIn: Map<string, Relation[]>
  /** unit conversions the builder wrote on table cells, by cell evidence id */
  conv: Map<string, { text: string; basis?: string }>
  evIds: Set<string>
  /** table records by the evidence id of each of their cells (for a value's record status) */
  recByCell: Map<string, TableRecord>
  /** rule name → explanation (hkg-graph/2.1 assertion_rules) */
  rules: Record<string, string>
}
/** An item's states and their basis, or null when the graph has no assertion fields for it. */
export const stateOf = (c: Ctx, x: Parameters<typeof pills>[0] & { evidence?: string[] }): StateView | null =>
  hasAssertions(x) ? { pills: pills(x), basis: basisLines(x, c.rules) } : null
export function context(g: Graph): Ctx {
  const causesOut = new Map<string, Relation[]>(), causesIn = new Map<string, Relation[]>()
  for (const r of g.relations) if (r.type === 'causes') {
    causesOut.set(r.source, [...(causesOut.get(r.source) ?? []), r]); causesIn.set(r.target, [...(causesIn.get(r.target) ?? []), r])
  }
  const conv = new Map<string, { text: string; basis?: string }>(), recByCell = new Map<string, TableRecord>()
  for (const rc of g.records ?? []) for (const f of rc.fields ?? []) {
    if (f.evidence) recByCell.set(f.evidence, rc)
    const cv = f.converted?.[0]
    if (cv && f.evidence) conv.set(f.evidence, { text: `${cv.value}${cv.unit}`, basis: cv.basis })
  }
  return {
    g, ent: new Map(g.entities.map(e => [e.id, e])), evt: new Map(g.events.map(e => [e.id, e])),
    st: new Map((g.statements ?? []).map(s => [s.id, s])), idf: new Map((g.identifiers ?? []).map(i => [i.value, i])),
    docFormat: new Map(g.documents.map(d => [d.doc, d.format])), causesOut, causesIn, conv, evIds: new Set(g.evidence.map(e => e.id)),
    recByCell, rules: g.assertion_rules ?? {}
  }
}
export const kindOf = (c: Ctx, id: string): Kind | null => c.ent.has(id) ? 'entity' : c.evt.has(id) ? 'event' : c.st.has(id) ? 'statement' : c.idf.has(id) ? 'identifier' : null
export const nameOf = (c: Ctx, id: string) => c.ent.get(id)?.name ?? c.evt.get(id)?.title ?? id
const formatOfEv = (c: Ctx, ev: string) => c.docFormat.get(ev.split(':')[0]) ?? ''

/** Date as shown: "2026-06-02" or "2026-06-02 至 2026-06-04"; sortable key (undated sort last). */
export function when(v: GraphEvent): { label: string; key: string } {
  const d = v.date || v.recorded_dates?.[0]?.value || v.planned_dates?.[0]?.value || ''
  return { label: d ? (v.date_end && v.date_end !== d ? `${d} 至 ${v.date_end}` : d) : '日期不明', key: d || '9999' }
}
export function roleLabel(v: GraphEvent): string {
  // hkg-graph/2.1: realization and friends say what happened (shown as pills; events.status and modality are
  // the old fields, spec §9.1). Only the date's own note stays here: a date that is just the record's date.
  if (hasAssertions(v)) return !v.date && v.recorded_dates?.length ? '记录日期' : ''
  if (v.modality === 'forecast') return '预计'
  if (v.status === 'planned' || v.date_role === 'planned') return '计划'
  if (v.status === 'recurring') return '例行'
  if (!v.date && v.recorded_dates?.length) return '记录日期'
  return ROLE[v.date_role ?? ''] ?? ''
}
/** The role as a list tag: only when it is not the usual “发生”, so plans, forecasts and record dates stand out. */
const roleTag = (v: GraphEvent) => { const r = roleLabel(v); return r && r !== ROLE.occurred ? r : '' }
/** An item's assertion pills as a line field, only when the graph has them (older graphs keep their lines as they were).
 *  Lines leave out “未标明” (realization or record status unknown): it only says the text carries no marker, and in
 *  graphs that mark actual only on a positive basis (spec §9.13) it sits on most lines. Cards show it, with its basis. */
const withPills = (x: Parameters<typeof pills>[0]): { pills?: Pill[] } => (hasAssertions(x) ? { pills: pills(x).filter(p => p.value !== 'unknown') } : {})

/* ------------------------------------------------------------------ search */

interface Doc { kind: Kind; id: string; title: string; type: string; sub: string; keys: { k: string; w: number; via?: string }[]; rank: number }
export interface Index { docs: Doc[] }

export function buildIndex(c: Ctx): Index {
  const docs: Doc[] = []
  for (const e of c.g.entities) docs.push({
    kind: 'entity', id: e.id, title: e.name, type: e.type, sub: e.type_label, rank: e.mention_count,
    keys: [{ k: norm(e.name), w: 100 }, ...e.aliases.filter(a => norm(a.name) !== norm(e.name)).map(a => ({ k: norm(a.name), w: 95, via: a.name })),
      ...(e.codes ?? []).map(x => ({ k: norm(x.code), w: 90, via: x.code })), ...(e.attributes ?? []).map(a => ({ k: norm(a.value), w: 30, via: `${a.name}：${a.value}` }))]
  })
  for (const i of c.g.identifiers ?? []) docs.push({
    kind: 'identifier', id: i.value, title: i.value, type: 'identifier', sub: i.status === 'reused' ? '编号 · 同号多用' : '编号', rank: i.occurrences ?? 1,
    keys: [{ k: norm(i.value), w: 92 }]
  })
  for (const v of c.g.events) docs.push({
    kind: 'event', id: v.id, title: v.title, type: 'event', sub: [when(v).label, v.type_label].filter(Boolean).join(' · '), rank: 0,
    keys: [{ k: norm(v.title), w: 60 }, ...(v.date ? [{ k: norm(v.date), w: 55 }] : []), ...(v.descriptions ?? []).map(d => ({ k: norm(d.text), w: 40, via: d.text }))]
  })
  const seen = new Set<string>()
  for (const s of c.g.statements ?? []) {
    const t = norm(s.text); if (seen.has(t)) continue; seen.add(t)
    docs.push({ kind: 'statement', id: s.id, title: s.text, type: 'statement', sub: ST_KIND[s.kind] ?? s.kind, rank: 0, keys: [{ k: t, w: 35 }] })
  }
  return { docs }
}

const KIND_ORDER: Record<Kind, number> = { entity: 0, identifier: 1, event: 2, statement: 3 }
export function search(ix: Index, query: string, limit = 80): Hit[] {
  const terms = query.split(/\s+/).map(norm).filter(Boolean)
  if (!terms.length) return []
  const hits: Hit[] = []
  for (const d of ix.docs) {
    let total = 0, via: string | undefined
    for (const t of terms) {
      let best = 0, bestVia: string | undefined
      for (const k of d.keys) {
        const s = k.k === t ? k.w : k.k.startsWith(t) ? k.w - 15 : k.k.includes(t) ? k.w - 30 : 0
        if (s > best) { best = s; bestVia = k.via }
      }
      if (!best) { total = 0; break }
      total += best; via ??= bestVia
    }
    if (total) hits.push({ kind: d.kind, id: d.id, title: d.title, type: d.type, sub: d.sub, score: total / terms.length + Math.min(d.rank, 40) / 100, via })
  }
  return hits.sort((a, b) => b.score - a.score || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.title.length - b.title.length).slice(0, limit)
}

/* ------------------------------------------------------------------ entity card */

export interface RelItem { other: string; otherName: string; otherType: string; dir: 'out' | 'in' | 'none'; status: string; dirUnknown: boolean; ev: string[]; detail?: string; basis?: string }
export interface Series { label: string; points: { period: string; value: string; ev: string[]; note?: string; alt?: string; altBasis?: string }[] }
export interface EntityCard {
  e: Entity
  formats: { format: string; observed: Line[]; declared: Line[] }[]
  facts: Line[]
  relations: { label: string; items: RelItem[] }[]
  timeline: Line[]
  statements: { kind: string; label: string; items: Line[] }[]
  series: Series[]
  notes: Line[]
  identifiers: Line[]
  flags: Line[]
}

function relDetail(r: Relation): string | undefined {
  const a = r.attributes as Record<string, unknown> | undefined
  if (!a) return undefined
  if (r.type === 'purchased' && a.orders) return `${a.orders} 笔订单 · ${a.first_date ?? ''} 至 ${a.last_date ?? ''}${Array.isArray(a.unit_prices) && a.unit_prices.length ? ` · 单价 ${(a.unit_prices as number[]).join(' / ')}` : ''}`
  if (r.type === 'causes') return [a.factor && `因素：${a.factor}`, a.contribution && `贡献 ${a.contribution}`, typeof a.cause === 'string' && a.cause && `原文「${a.cause}」`].filter(Boolean).join(' · ') || undefined
  if (r.type === 'diagram_link' && typeof a.line_label === 'string') return `图中连线文字「${a.line_label}」`
  return undefined
}

/** A remark as a card line: where it sits, and the event it was matched to (by the builder, with its basis). */
function noteLine(c: Ctx, n: Note, opts: { link: boolean; rowOf?: boolean }): Line {
  const row = n.row != null ? `第 ${n.row} 行` : ''
  const rowNames = opts.rowOf ? (n.row_subjects ?? []).filter(x => c.ent.has(x)).map(x => nameOf(c, x)).join('、') : ''
  return {
    text: n.text, ev: n.evidence, tag: n.status === 'routine' ? '例行备注' : '备注',
    sub: [n.table_caption, n.column && `「${n.column}」列${row}`, rowNames && `所在行：${rowNames}`, !opts.link && n.link_basis].filter(Boolean).join(' · ') || undefined,
    to: opts.link && n.linked_event && c.evt.has(n.linked_event) ? n.linked_event : undefined,
    date: opts.link && n.linked_event ? n.event_date : undefined
  }
}

export function entityCard(c: Ctx, id: string): EntityCard | null {
  const e = c.ent.get(id); if (!e) return null
  const formats = FMT_ORDER.map(f => {
    const observed: Line[] = [], declared: Line[] = []
    for (const a of e.aliases) {
      const ev = (a.evidence ?? []).filter(x => formatOfEv(c, x) === f)
      if (a.observed_in?.includes(f)) observed.push({ text: a.name, ev })
      if (a.declared_for?.includes(f)) declared.push({ text: a.name, ev: ev.length ? ev : (a.evidence ?? []).slice(0, 2), tag: '对照表声称' })
    }
    return { format: f, observed, declared }
  }).filter(x => x.observed.length || x.declared.length)

  // Attributes read from one table row belong together (e.g. a channel and its old and new price): one line
  // per row, pointing at the row's evidence when the registry has it.
  const rowOf = (ev?: string[]) => ev?.[0]?.match(/^(D\d+:t\d+:r\d+):/)?.[1]
  const attrGroups: { key: string; parts: string[]; ev: string[] }[] = [], byRow = new Map<string, { key: string; parts: string[]; ev: string[] }>()
  for (const [i, a] of (e.attributes ?? []).entries()) {
    const key = rowOf(a.evidence) ?? `#${i}`
    let gp = byRow.get(key); if (!gp) { gp = { key, parts: [], ev: [] }; byRow.set(key, gp); attrGroups.push(gp) }
    gp.parts.push(`${a.name}：${a.value}`); gp.ev.push(...(a.evidence ?? []))
  }
  const facts: Line[] = [
    ...(e.codes ?? []).map(x => ({ text: `编号 ${x.code}${x.scheme ? `（${x.scheme}）` : ''}`, ev: x.evidence ?? [] })),
    ...attrGroups.map(gp => gp.parts.length > 1 ? { text: gp.parts.join(' · '), ev: c.evIds.has(gp.key) ? [gp.key] : uniq(gp.ev), tag: '同一行' } : { text: gp.parts[0], ev: uniq(gp.ev) })
  ]

  const groups = new Map<string, RelItem[]>()
  for (const r of c.g.relations) {
    if (r.type === 'causes' || (r.source !== id && r.target !== id)) continue
    const out = r.source === id, other = out ? r.target : r.source
    const item: RelItem = { other, otherName: nameOf(c, other), otherType: c.ent.get(other)?.type ?? 'event', dir: !r.directed ? 'none' : out ? 'out' : 'in', status: r.status, dirUnknown: r.direction_confirmed === false, ev: r.evidence, detail: relDetail(r), basis: basisOf(r) }
    const label = r.label || r.type
    groups.set(label, [...(groups.get(label) ?? []), item])
  }

  const timeline = c.g.events
    .filter(v => v.subjects.includes(id) || v.mentioned?.includes(id))
    .sort((a, b) => when(a).key.localeCompare(when(b).key))
    .map(v => ({ text: v.title, ev: v.evidence, to: v.id, date: when(v).label, tag: [roleTag(v), v.subjects.includes(id) ? '' : '提及'].filter(Boolean).join(' · ') || undefined, tone: v.date_conflict ? 'warn' as const : undefined, ...withPills(v) }))

  const byKind = new Map<string, Map<string, Line>>()
  for (const s of c.g.statements ?? []) {
    if (!s.subjects?.includes(id)) continue
    const m = byKind.get(s.kind) ?? new Map<string, Line>(); byKind.set(s.kind, m)
    // The same words in several documents make one line, unless the states it shows differ (2.1): a denied copy stays apart.
    const ps = withPills(s), key = norm(s.text) + (ps.pills ? '|' + ps.pills.map(p => p.label).join(',') : ''), prev = m.get(key)
    if (prev) prev.ev = uniq([...prev.ev, ...s.evidence]); else m.set(key, { text: s.text, ev: [...s.evidence], to: s.id, ...ps })
  }
  // Within a group, claims with states come first (2.1), so a long group does not fold them away: denied, negated or
  // cancelled, then unverified or pending, then planned, then other labels; otherwise in document order.
  const rank = (l: Line) => {
    if (!l.pills?.length) return 4
    const s = lineState(l.pills)
    return s === 'denied' || s === 'negated' ? 0 : l.pills.some(p => p.tone === 'warn' || p.tone === 'bad') ? 1 : s === 'planned' ? 2 : 3
  }
  const statements = [...byKind.entries()].sort((a, b) => ST_ORDER.indexOf(a[0]) - ST_ORDER.indexOf(b[0])).map(([k, m]) => ({ kind: k, label: ST_KIND[k] ?? k, items: [...m.values()].sort((a, b) => rank(a) - rank(b)) }))

  const series = new Map<string, Series>()
  for (const m of (c.g.metrics ?? []) as Metric[]) {
    if (m.subject !== id) continue
    const label = m.label || m.metric, s = series.get(label) ?? { label, points: [] }; series.set(label, s)
    // A value read from a planned, cancelled or void table row says so (record_status, 2.1); executed or
    // unmarked rows carry no note here.
    const rs = m.evidence.map(x => c.recByCell.get(x)?.record_status).find(Boolean)
    const status = rs === 'planned' ? '计划中的记录' : rs === 'cancelled' ? '已取消的记录' : rs === 'invalid' ? '作废的记录' : ''
    const note = [m.duplicate_of ? '疑似重复记录' : '', m.as_of ? '截至该日' : '', status].filter(Boolean).join(' · ') || undefined
    const cv = m.evidence.map(x => c.conv.get(x)).find(Boolean)
    s.points.push({ period: m.period ?? '', value: `${m.value}${m.unit ?? ''}`, ev: m.evidence, note, alt: cv?.text, altBasis: cv?.basis })
  }
  for (const s of series.values()) s.points.sort((a, b) => a.period.localeCompare(b.period))

  // Remarks in this entity's rows first, then remarks elsewhere that mention it.
  const notes = [
    ...(c.g.notes ?? []).filter(n => n.row_subjects?.includes(id)).map(n => noteLine(c, n, { link: true })),
    ...(c.g.notes ?? []).filter(n => !n.row_subjects?.includes(id) && n.mentions?.includes(id)).map(n => ({ ...noteLine(c, n, { link: true, rowOf: true }), tag: '备注中提及' }))
  ]

  const identifiers = (c.g.identifiers ?? []).filter(i => i.contexts.some(x => x.subjects?.includes(id)))
    .map(i => ({ text: i.value, ev: uniq(i.contexts.flatMap(x => x.evidence ?? [])).slice(0, 3), to: i.value, tag: i.status === 'reused' ? '同号多用' : undefined, tone: i.status === 'reused' ? 'warn' as const : undefined }))

  const flags: Line[] = [
    ...(c.g.conflicts ?? []).filter(x => JSON.stringify(x).includes(`"${id}"`)).map(x => ({ text: `材料之间不一致：${x.topic ?? x.kind}`, ev: uniq((x.claims ?? []).flatMap(cl => cl.evidence ?? [])).slice(0, 4), tone: 'warn' as const })),
    ...c.g.uncertain.filter(u => u.entities?.includes(id)).map(u => ({ text: u.kind === 'unresolved_match' ? `疑似同名但未合并：${(u.entities ?? []).filter(x => x !== id).map(x => nameOf(c, x)).join('、')}` : `待确认：${u.text ?? u.kind}`, ev: u.evidence ?? [], to: (u.entities ?? []).find(x => x !== id), tone: 'warn' as const }))
  ]

  return { e, formats, facts, relations: [...groups.entries()].map(([label, items]) => ({ label, items })), timeline, statements, series: [...series.values()], notes, identifiers, flags }
}

/* ------------------------------------------------------------------ event card */

/** One cause link reached from the card's event; `edge` is the relation's [source, target]. */
export interface Step { id: string; title: string; date: string; depth: number; status: string; label: string; detail?: string; basis?: string; contribution?: string; ev: string[]; edge: [string, string]; pills?: Pill[] }
export interface EventCard {
  v: GraphEvent; date: string; role: string
  candidates: Line[]; subjects: Line[]; mentioned: Line[]
  causes: Step[]; effects: Step[]; plans: Line[]; related: Line[]; descriptions: Line[]; notes: Line[]; identifiers: Line[]
  /** the event's own assertion states and their basis (2.1), else null */
  state: StateView | null
}

function walk(c: Ctx, start: string, dir: 'up' | 'down', depth = 3): Step[] {
  const out: Step[] = [], seen = new Set([start])
  let frontier = [start]
  for (let d = 1; d <= depth && frontier.length; d++) {
    const next: string[] = []
    for (const id of frontier) for (const r of (dir === 'up' ? c.causesIn.get(id) : c.causesOut.get(id)) ?? []) {
      const other = dir === 'up' ? r.source : r.target
      if (seen.has(other)) continue
      seen.add(other); next.push(other)
      const v = c.evt.get(other), a = r.attributes as Record<string, unknown> | undefined
      out.push({ id: other, title: v?.title ?? nameOf(c, other), date: v ? when(v).label : '', depth: d, status: r.status, label: r.label || '导致', detail: relDetail(r), basis: basisOf(r), contribution: typeof a?.contribution === 'string' ? a.contribution : undefined, ev: r.evidence, edge: [r.source, r.target], ...(v ? withPills(v) : {}) })
    }
    frontier = next
  }
  return out
}

/** Steps as a tree under the card's event: a cause hangs under the effect it leads to, an effect under its cause. */
export interface CauseNode extends Step { children: CauseNode[] }
export function causeTree(steps: Step[], root: string, dir: 'up' | 'down'): CauseNode[] {
  const nodes = new Map(steps.map(s => [s.id, { ...s, children: [] as CauseNode[] }]))
  const top: CauseNode[] = []
  for (const n of nodes.values()) {
    const parent = dir === 'up' ? n.edge[1] : n.edge[0]
    if (parent === root) top.push(n); else nodes.get(parent)?.children.push(n)
  }
  const byDate = (xs: CauseNode[]) => { xs.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999')); xs.forEach(x => byDate(x.children)); return xs }
  return byDate(top)
}

/** The card's cause links as graph path hops (for the graph view's path replay). */
export const causeHops = (card: EventCard) => [...[...card.causes].reverse(), ...card.effects].map(s => ({ nodes: s.edge, label: s.contribution ? `${s.label} ${s.contribution}` : s.label }))

export function eventCard(c: Ctx, id: string): EventCard | null {
  const v = c.evt.get(id); if (!v) return null
  const ent = (xs: string[] | undefined) => (xs ?? []).filter(x => c.ent.has(x)).map(x => ({ text: nameOf(c, x), ev: [], to: x, tag: c.ent.get(x)!.type_label }))
  const candidates = (v.date_candidates ?? []).length > 1 || v.date_conflict
    ? (v.date_candidates ?? []).map(d => ({ text: d.value, ev: d.evidence ?? [], tag: [ROLE[d.role ?? ''] ?? '', (d.docs ?? []).join('、')].filter(Boolean).join(' · ') || undefined }))
    : []
  const plans = [
    ...(v.actual_events ?? []).map(x => ({ text: `实际执行：${nameOf(c, x)}`, ev: c.evt.get(x)?.evidence ?? [], to: x, date: c.evt.has(x) ? when(c.evt.get(x)!).label : undefined, ...(c.evt.has(x) ? withPills(c.evt.get(x)!) : {}) })),
    ...(v.planned_events ?? []).map(x => ({ text: `原计划：${nameOf(c, x)}`, ev: c.evt.get(x)?.evidence ?? [], to: x, date: c.evt.has(x) ? when(c.evt.get(x)!).label : undefined, ...(c.evt.has(x) ? withPills(c.evt.get(x)!) : {}) }))
  ]
  const related = (c.g.statements ?? []).filter(s => JSON.stringify(s).includes(`"${id}"`))
    .map(s => ({ text: s.text, ev: s.evidence, to: s.id, tag: ST_KIND[s.kind] ?? s.kind, ...withPills(s) }))
  const seen = new Set<string>()
  const descriptions = (v.descriptions ?? []).filter(d => { const k = norm(d.text); if (seen.has(k) || k === norm(v.title)) return false; seen.add(k); return true })
    .map(d => ({ text: d.text, ev: d.evidence ?? [] }))
  const identifiers = (v.identifiers ?? []).map(x => ({ text: x, ev: [], to: c.idf.has(x) ? x : undefined, tag: c.idf.get(x)?.status === 'reused' ? '同号多用' : undefined }))
  const notes = (c.g.notes ?? []).filter(n => n.linked_event === id).map(n => noteLine(c, n, { link: false, rowOf: true }))
  return { v, date: when(v).label, role: roleLabel(v), candidates, subjects: ent(v.subjects), mentioned: ent(v.mentioned), causes: walk(c, id, 'up'), effects: walk(c, id, 'down'), plans, related, descriptions, notes, identifiers, state: stateOf(c, v) }
}

/* ------------------------------------------------------------------ statement and identifier cards */

export interface StatementCard { s: Statement; label: string; context?: string; subjects: Line[]; events: Line[]; state: StateView | null }
export function statementCard(c: Ctx, id: string): StatementCard | null {
  const s = c.st.get(id); if (!s) return null
  const evIds = uniq((JSON.stringify(s).match(/"(V\d+)"/g) ?? []).map(x => x.slice(1, -1))).filter(x => c.evt.has(x))
  return { s, label: ST_KIND[s.kind] ?? s.kind, context: typeof s.context === 'string' ? s.context : undefined, subjects: (s.subjects ?? []).filter(x => c.ent.has(x)).map(x => ({ text: nameOf(c, x), ev: [], to: x, tag: c.ent.get(x)!.type_label })), events: evIds.map(x => ({ text: nameOf(c, x), ev: c.evt.get(x)!.evidence, to: x, date: when(c.evt.get(x)!).label, ...withPills(c.evt.get(x)!) })), state: stateOf(c, s) }
}

export interface IdentifierCard { i: Identifier; scenes: Line[]; conflicts: Line[] }
export function identifierCard(c: Ctx, value: string): IdentifierCard | null {
  const i = c.idf.get(value); if (!i) return null
  // A scene links to its event when it has one; the objects it involves are named underneath (they open from there).
  const scenes = i.contexts.map(x => {
    const names = (x.subjects ?? []).filter(s => c.ent.has(s)).map(s => nameOf(c, s))
    return { text: x.title ?? x.text ?? x.label ?? x.kind, ev: x.evidence ?? [], to: x.event && c.evt.has(x.event) ? x.event : undefined, date: x.date ?? undefined, tag: x.record_kind ?? x.label, sub: names.length ? `涉及：${names.join('、')}` : undefined }
  })
  const conflicts = (c.g.conflicts ?? []).filter(x => x.identifier === value || JSON.stringify(x).includes(`"${value}"`))
    .map(x => ({ text: `登记为冲突：${x.topic ?? x.kind}`, ev: uniq((x.claims ?? []).flatMap(cl => cl.evidence ?? [])).slice(0, 4), tone: 'warn' as const }))
  return { i, scenes, conflicts }
}

/* ------------------------------------------------------------------ landing */

/** hkg-graph/2.0's reading guide as plain paragraphs, whatever its final shape (text, list, or titled sections). */
export function guideText(x: unknown, head = ''): string[] {
  if (typeof x === 'string') return x.split(/\n+/).map(s => s.trim()).filter(Boolean).map(s => head ? `${head}：${s}` : s)
  if (Array.isArray(x)) return x.flatMap(y => guideText(y, head))
  if (x && typeof x === 'object') return Object.entries(x as Record<string, unknown>).flatMap(([k, v]) => guideText(v, /^\d+$/.test(k) ? head : k))
  return x == null ? [] : [String(x)]
}

export interface Landing { top: Entity[]; dated: Line[]; attention: Line[]; counts: { label: string; n: number }[]; guide: string[] }
export function landing(c: Ctx): Landing {
  const g = c.g
  const top = [...g.entities].sort((a, b) => b.mention_count - a.mention_count).slice(0, 12)
  const dated = g.events.filter(v => v.date).sort((a, b) => when(a).key.localeCompare(when(b).key))
    .map(v => ({ text: v.title, ev: v.evidence, to: v.id, date: when(v).label, tag: roleTag(v) || undefined, ...withPills(v) }))
  const attention: Line[] = [
    ...(g.conflicts ?? []).map(x => ({ text: `材料之间不一致：${x.topic ?? x.kind}`, ev: uniq((x.claims ?? []).flatMap(cl => cl.evidence ?? [])).slice(0, 4), to: x.identifier && c.idf.has(x.identifier) ? x.identifier : undefined, tone: 'warn' as const })),
    ...g.uncertain.filter(u => u.kind === 'unresolved_match').map(u => ({ text: `疑似同名但未合并：${(u.entities ?? []).map(x => nameOf(c, x)).join(' 与 ')}`, ev: u.evidence ?? [], to: u.entities?.[0], tone: 'warn' as const })),
    ...(g.identifiers ?? []).filter(i => i.status === 'reused').map(i => ({ text: `同号多用：${i.value}`, ev: uniq(i.contexts.flatMap(x => x.evidence ?? [])).slice(0, 3), to: i.value, tone: 'warn' as const })),
    ...g.events.filter(v => v.date_conflict).map(v => ({ text: `日期说法不一致：${v.title}`, ev: v.evidence, to: v.id, date: when(v).label, tone: 'warn' as const })),
    ...g.gaps.map(x => ({ text: `未完成的解析或识别：${x.issue}`, ev: [], tone: 'warn' as const }))
  ]
  const counts = [
    { label: '对象', n: g.entities.length }, { label: '事件', n: g.events.length }, { label: '关系', n: g.relations.length },
    { label: '说法', n: (g.statements ?? []).length }, { label: '编号', n: (g.identifiers ?? []).length }, { label: '证据', n: g.evidence.length }
  ]
  return { top, dated, attention, counts, guide: guideText(g.reading_guide) }
}
