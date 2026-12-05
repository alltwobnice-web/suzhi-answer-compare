// Adapters from the backend's graph JSON to what the graph view and reader draw. Keep format knowledge here
// (and in lib/browse.ts for the 检索 page).
import type { Graph, GraphEvent } from './model'
import { typeInfo } from './ui'
import type { GNodeIn, GEdge } from './graphEngine'
import { eventState } from './assert'

const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** Event date as shown, plus a sortable timestamp when the date has at least month precision. */
export function eventDate(e: GraphEvent): { label?: string; ts?: number } {
  const d = e.date
  if (!d) return {}
  const m = d.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/)
  return m ? { label: d, ts: Date.UTC(+m[1], +m[2] - 1, m[3] ? +m[3] : 1) } : { label: d }
}

/** Nodes and edges for the graph view. An event's subjects keep the backend's order (the view uses it
 *  to break ties when it groups events by entity). */
export function graphModel(g: Graph): { nodes: GNodeIn[]; edges: GEdge[] } {
  const nodes: GNodeIn[] = [
    ...g.entities.map(e => { const t = typeInfo(e.type); return { id: e.id, type: e.type, fam: t.fam, icon: t.icon, label: short(e.name, 20), full: e.name } }),
    ...g.events.map(e => { const d = eventDate(e); return { id: e.id, type: 'event', fam: 'event' as const, icon: 'i-event', label: short(e.title, 18), full: e.title, date: d.label, ts: d.ts, state: eventState(e) } })
  ]
  const edges: GEdge[] = g.relations.map(r => ({ id: r.id, s: r.source, t: r.target, label: r.label || r.type, status: r.status, dir: r.directed, dirUnknown: r.directed && r.direction_confirmed === false, kind: 'rel' as const }))
  g.uncertain.filter(u => u.kind === 'unresolved_match' && u.entities?.length === 2).forEach((u, i) => edges.push({ id: `U${i}`, s: u.entities![0], t: u.entities![1], label: '疑似同名 · 未合并', status: 'unresolved', dir: false, kind: 'unres' }))
  g.events.forEach(ev => ev.subjects.forEach(s => edges.push({ id: `S-${ev.id}-${s}`, s, t: ev.id, label: '涉及', status: 'confirmed', dir: true, kind: 'part' })))
  return { nodes, edges }
}

export { evidenceMap } from './model'

/** Evidence ids that support an entity or event: its own, its aliases/attributes/codes, and its relations. */
export function evidenceFor(g: Graph, id: string, limit = 14): string[] {
  const out = new Set<string>()
  const e = g.entities.find(x => x.id === id), ev = g.events.find(x => x.id === id)
  ev?.evidence.forEach(x => out.add(x))
  e?.aliases.forEach(a => a.evidence?.forEach(x => out.add(x)))
  e?.attributes?.forEach(a => a.evidence?.forEach(x => out.add(x)))
  e?.codes?.forEach(c => c.evidence?.forEach(x => out.add(x)))
  g.relations.filter(r => r.source === id || r.target === id).forEach(r => r.evidence.forEach(x => out.add(x)))
  return [...out].slice(0, limit)
}
