// Layout quality on a real graph (development aid): node overlaps and edge crossings for the entity
// network, plus the timeline grid size. Uses the pure layout functions, no window.
// Usage: npx tsx scripts/layout-check.ts [knowledge_graph.json]
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { organic, timeline, type Box, type Pos } from '../src/renderer/src/lib/graphLayout'

const APP = join(__dirname, '..')
function latestGraph(): string {
  const v = join(APP, 'verification'), run = readdirSync(v).filter(d => d.startsWith('ui-')).sort().pop()!
  const projects = join(v, run, 'data', "用户数据 含空格 $'’", 'projects'), p = readdirSync(projects)[0], runs = readdirSync(join(projects, p, 'runs')).sort()
  for (const r of runs.reverse()) { const f = join(projects, p, 'runs', r, 'graph', 'knowledge_graph.json'); if (existsSync(f)) return f }
  throw new Error('no graph')
}
const file = process.argv[2] ?? latestGraph()
const g = JSON.parse(readFileSync(file, 'utf8'))
const W = (s: string) => [...s].reduce((w, c) => w + (/[\x00-\x7f]/.test(c) ? 7.5 : 12.5), 0)
const ents: Box[] = g.entities.map((e: any) => ({ id: e.id, w: Math.ceil(W(e.name)) + 56, h: 34 }))
const ids = new Set(ents.map(b => b.id))
const links = g.relations.filter((r: any) => ids.has(r.source) && ids.has(r.target)).map((r: any) => ({ s: r.source, t: r.target, dir: r.directed && r.direction_confirmed !== false, len: 64, lw: W(r.label || r.type) }))

function metrics(boxes: Box[], pos: Pos, ls: { s: string; t: string }[]) {
  let overlaps = 0
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j], p = pos.get(a.id)!, q = pos.get(b.id)!
    if (Math.abs(p.x - q.x) < (a.w + b.w) / 2 && Math.abs(p.y - q.y) < (a.h + b.h) / 2) overlaps++
  }
  const seg = ls.map(l => [pos.get(l.s)!, pos.get(l.t)!, l.s, l.t] as const)
  const cross = (a: any, b: any, c: any, d: any) => { const o = (p: any, q: any, r: any) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)); return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0 }
  let crossings = 0
  for (let i = 0; i < seg.length; i++) for (let j = i + 1; j < seg.length; j++) {
    const [a, b, s1, t1] = seg[i], [c, d, s2, t2] = seg[j]
    if (s1 === s2 || s1 === t2 || t1 === s2 || t1 === t2) continue
    if (cross(a, b, c, d)) crossings++
  }
  let through = 0 // edges passing through a third node
  for (const [a, b, s, t] of seg) for (const n of boxes) {
    if (n.id === s || n.id === t) continue
    const p = pos.get(n.id)!
    for (let k = 1; k < 20; k++) { const x = a.x + (b.x - a.x) * k / 20, y = a.y + (b.y - a.y) * k / 20; if (Math.abs(x - p.x) < n.w / 2 && Math.abs(y - p.y) < n.h / 2) { through++; break } }
  }
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const b of boxes) { const p = pos.get(b.id)!; x0 = Math.min(x0, p.x - b.w / 2); x1 = Math.max(x1, p.x + b.w / 2); y0 = Math.min(y0, p.y - b.h / 2); y1 = Math.max(y1, p.y + b.h / 2) }
  return { overlaps, crossings, through, size: `${Math.round(x1 - x0)}×${Math.round(y1 - y0)}` }
}

const net = organic(ents, links, { layers: true })
console.log('实体网络', { nodes: ents.length, links: links.length, layered: net.layered.size, ...metrics(ents, net.pos, links) })
const evs = g.events.map((e: any) => ({ id: e.id, w: 170, h: 46, key: e.date ?? '~', ts: e.date ? Date.parse(e.date.slice(0, 10).length === 7 ? e.date + '-01' : e.date.slice(0, 10)) : undefined, subjects: e.subjects }))
const T = timeline(ents, evs)
const tw = T.cols.length ? T.cols[T.cols.length - 1].x1 : 0, th = T.rows.length ? T.rows[T.rows.length - 1].y1 : 0
console.log('时间轴', { rows: T.rows.length, cols: T.cols.length, dots: T.dots.length, size: `${Math.round(tw)}×${Math.round(th)}`, without: T.without })

// edge cases: nothing visible, a single node, a cycle, events without subjects or dates
{
  const one = [{ id: 'a', w: 100, h: 34 }], cyc = [{ id: 'a', w: 100, h: 34 }, { id: 'b', w: 90, h: 34 }, { id: 'c', w: 80, h: 34 }]
  const cl = [{ s: 'a', t: 'b', dir: true }, { s: 'b', t: 'c', dir: true }, { s: 'c', t: 'a', dir: true }]
  const cases: [string, () => number][] = [
    ['空图', () => organic([], []).pos.size],
    ['单个节点', () => organic(one, [], { layers: true }).pos.size],
    ['有环', () => organic(cyc, cl, { layers: true }).pos.size],
    ['空时间轴', () => timeline([], []).pos.size],
    ['无主体无日期', () => timeline(one, [{ id: 'e', w: 120, h: 30, key: '~', subjects: [] }]).pos.size],
  ]
  for (const [name, f] of cases) { const t0 = performance.now(), n = f(), ms = performance.now() - t0; console.log(`边界：${name} → ${n} 个位置，${ms.toFixed(1)} ms`) }
}

// random graphs: every layout must finish quickly with finite positions and (after separation) no overlaps
let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
let worst = 0, bad = 0
for (let t = 0; t < 60; t++) {
  const n = 2 + Math.floor(rnd() * (t < 50 ? 40 : 260)), boxes: Box[] = Array.from({ length: n }, (_, i) => ({ id: 'n' + i, w: 80 + Math.floor(rnd() * 220), h: rnd() < .2 ? 300 : 34 }))
  const m = Math.floor(rnd() * n * 1.6), ls = Array.from({ length: m }, () => ({ s: 'n' + Math.floor(rnd() * n), t: 'n' + Math.floor(rnd() * n), dir: rnd() < .8, lw: 40 + rnd() * 120 })).filter(l => l.s !== l.t)
  const t0 = performance.now(), r = organic(boxes, ls, { layers: true }), r2 = organic(boxes, ls, { layered: r.layered }), ms = performance.now() - t0
  worst = Math.max(worst, ms)
  for (const p of [...r.pos.values(), ...r2.pos.values()]) if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) { bad++; break }
  if (r.pos.size !== n || r2.pos.size !== n) bad++
  const ov = metrics(boxes, r.pos, []).overlaps
  if (ov) { console.log(`随机图 ${t}：n=${n} m=${ls.length} 重叠 ${ov}`); bad++ }
  const evs = Array.from({ length: Math.floor(rnd() * 40) }, (_, i) => ({ id: 'e' + i, w: 120 + rnd() * 60, h: rnd() < .5 ? 30 : 46, key: rnd() < .2 ? '~' : `2026-06-0${1 + Math.floor(rnd() * 9)}`, ts: undefined as number | undefined, subjects: Array.from({ length: Math.floor(rnd() * 4) }, () => 'n' + Math.floor(rnd() * n)) }))
  evs.forEach(e => { if (e.key !== '~') e.ts = Date.parse(e.key) })
  const T = timeline(boxes, evs)
  for (const p of T.pos.values()) if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) { bad++; break }
}
console.log(`随机图 60 个：${bad ? `有 ${bad} 个问题` : '全部通过'}，最慢 ${Math.round(worst)} ms`)
process.exitCode = bad ? 1 : 0
