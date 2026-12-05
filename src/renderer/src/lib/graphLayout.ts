// Layout algorithms for the graph view: pure functions over node boxes and links that return node
// centres. Deterministic, so the same graph always gives the same picture.

export interface Box { id: string; w: number; h: number }
export interface Link { s: string; t: string; len?: number; dir?: boolean }
export interface Pt { x: number; y: number }
export type Pos = Map<string, Pt>

/** Connected components (ids keep input order), largest first. */
export function components(ids: string[], links: Link[]): string[][] {
  const parent = new Map(ids.map(i => [i, i]))
  const find = (i: string): string => { while (parent.get(i) !== i) { const p = parent.get(parent.get(i)!)!; parent.set(i, p); i = p } return i }
  for (const l of links) if (parent.has(l.s) && parent.has(l.t)) parent.set(find(l.s), find(l.t))
  const groups = new Map<string, string[]>()
  for (const i of ids) { const r = find(i); const g = groups.get(r); if (g) g.push(i); else groups.set(r, [i]) }
  return [...groups.values()].sort((a, b) => b.length - a.length)
}

/** Effective radius of a box for distance targets: wide pills count for less than their full width,
 *  and big blocks (an entity with its event list) much less than their size. */
const radius = (b: Box) => Math.min(.3 * b.w + .32 * b.h, .35 * Math.sqrt(b.w * b.h) + 30)

/** Size-aware stress majorization of one connected component (classical MDS start, then SMACOF).
 *  The target distance of two nodes is their shortest-path distance, where each link is its gap plus
 *  both radii. The result is turned so its long axis is horizontal and directed links point right. */
export function stress(boxes: Box[], links: Link[], gap = 64): Pos {
  const n = boxes.length, ix = new Map(boxes.map((b, i) => [b.id, i])), out: Pos = new Map()
  if (n === 1) { out.set(boxes[0].id, { x: 0, y: 0 }); return out }
  const rad = boxes.map(radius), adj: { j: number; L: number }[][] = boxes.map(() => [])
  for (const l of links) {
    const a = ix.get(l.s), b = ix.get(l.t)
    if (a === undefined || b === undefined || a === b) continue
    const L = (l.len ?? gap) + rad[a] + rad[b]; adj[a].push({ j: b, L }); adj[b].push({ j: a, L })
  }
  const D = new Float64Array(n * n).fill(Infinity)
  for (let s = 0; s < n; s++) {
    const done = new Uint8Array(n); D[s * n + s] = 0
    for (let k = 0; k < n; k++) {
      let u = -1, best = Infinity
      for (let v = 0; v < n; v++) if (!done[v] && D[s * n + v] < best) { best = D[s * n + v]; u = v }
      if (u < 0) break
      done[u] = 1
      for (const { j, L } of adj[u]) if (best + L < D[s * n + j]) D[s * n + j] = best + L
    }
  }
  let far = 0; for (const v of D) if (v < Infinity && v > far) far = v
  for (let i = 0; i < D.length; i++) if (D[i] === Infinity) D[i] = far + gap

  // classical MDS: top two eigenvectors of the double-centred squared distances (power iteration)
  const B = new Float64Array(n * n), rm = new Float64Array(n); let gm = 0
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const q = D[i * n + j] ** 2; B[i * n + j] = q; rm[i] += q / n; gm += q / (n * n) }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) B[i * n + j] = -.5 * (B[i * n + j] - rm[i] - rm[j] + gm)
  const eig = (prev?: { v: Float64Array; l: number }) => {
    let v = new Float64Array(n).map((_, i) => Math.cos(i * 1.37 + (prev ? .9 : .2))), l = 0
    for (let it = 0; it < 160; it++) {
      const w = new Float64Array(n)
      for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < n; j++) s += B[i * n + j] * v[j]; w[i] = s }
      if (prev) { let d = 0; for (let i = 0; i < n; i++) d += prev.v[i] * v[i]; for (let i = 0; i < n; i++) w[i] -= prev.l * d * prev.v[i] }
      let norm = 0; for (let i = 0; i < n; i++) norm += w[i] * w[i]
      norm = Math.sqrt(norm); if (norm < 1e-9) break
      l = norm; for (let i = 0; i < n; i++) v[i] = w[i] / norm
    }
    return { v, l }
  }
  const e1 = eig(), e2 = eig(e1)
  const X = new Float64Array(n), Y = new Float64Array(n)
  for (let i = 0; i < n; i++) { X[i] = e1.v[i] * Math.sqrt(e1.l) + i * 1e-3; Y[i] = e2.v[i] * Math.sqrt(e2.l) + (i % 3) * 1e-3 }

  // SMACOF (weights 1/d²), Gauss–Seidel updates
  for (let it = 0; it < 400; it++) {
    let delta = 0
    for (let i = 0; i < n; i++) {
      let nx = 0, ny = 0, ws = 0
      for (let j = 0; j < n; j++) {
        if (i === j) continue
        const d = D[i * n + j], w = 1 / (d * d), dx = X[i] - X[j], dy = Y[i] - Y[j], dist = Math.hypot(dx, dy) || 1e-6
        nx += w * (X[j] + d * dx / dist); ny += w * (Y[j] + d * dy / dist); ws += w
      }
      const x = nx / ws, y = ny / ws; delta += Math.abs(x - X[i]) + Math.abs(y - Y[i]); X[i] = x; Y[i] = y
    }
    if (delta / n < .02) break
  }

  // long axis horizontal; directed links point right; heavier half on top
  let cx = 0, cy = 0; for (let i = 0; i < n; i++) { cx += X[i] / n; cy += Y[i] / n }
  let sxx = 0, syy = 0, sxy = 0
  for (let i = 0; i < n; i++) { const dx = X[i] - cx, dy = Y[i] - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy }
  const a = -.5 * Math.atan2(2 * sxy, sxx - syy), ca = Math.cos(a), sa = Math.sin(a)
  for (let i = 0; i < n; i++) { const dx = X[i] - cx, dy = Y[i] - cy; X[i] = dx * ca - dy * sa; Y[i] = dx * sa + dy * ca }
  let flow = 0
  for (const l of links) { const p = ix.get(l.s), q = ix.get(l.t); if (l.dir && p !== undefined && q !== undefined) flow += X[q] - X[p] }
  if (flow < 0) for (let i = 0; i < n; i++) X[i] = -X[i]
  boxes.forEach((b, i) => out.set(b.id, { x: X[i], y: Y[i] }))
  return out
}

/** Push overlapping boxes apart (keeping gaps); each pair moves along its axis of least overlap. */
export function separate(boxes: Box[], pos: Pos, gx = 28, gy = 18, iters = 160) {
  const B = boxes.map(b => ({ b, p: pos.get(b.id)! }))
  for (let it = 0; it < iters; it++) {
    let moved = false
    for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
      const a = B[i], c = B[j], dx = c.p.x - a.p.x, dy = c.p.y - a.p.y
      const ox = (a.b.w + c.b.w) / 2 + gx - Math.abs(dx), oy = (a.b.h + c.b.h) / 2 + gy - Math.abs(dy)
      if (ox <= 0 || oy <= 0) continue
      moved = true
      if (ox / (a.b.w + c.b.w) < oy / (a.b.h + c.b.h)) { const s = dx < 0 ? -1 : 1, m = ox / 2 + .05; a.p.x -= s * m; c.p.x += s * m }
      else { const s = dy < 0 || (dy === 0 && j % 2) ? -1 : 1, m = oy / 2 + .05; a.p.y -= s * m; c.p.y += s * m }
    }
    if (!moved) break
  }
}

/** Shelf-pack laid-out groups: biggest first, rows centred, aiming for the given aspect ratio. */
/** `fit` (stage size and zoom cap) lets ties at the cap prefer fewer rows. */
export function pack(groups: { boxes: Box[]; pos: Pos }[], aspect = 1.7, gap = 48, fit?: { w: number; h: number; k: number }): Pos {
  if (!groups.length) return new Map() // every family switched off
  const G = groups.map(g => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
    for (const b of g.boxes) { const p = g.pos.get(b.id)!; x0 = Math.min(x0, p.x - b.w / 2); x1 = Math.max(x1, p.x + b.w / 2); y0 = Math.min(y0, p.y - b.h / 2); y1 = Math.max(y1, p.y + b.h / 2) }
    return { g, x0, y0, w: x1 - x0, h: y1 - y0 }
  })
  // shelf rows at the width that lets the whole picture show largest in a stage of this aspect
  const shelves = (W: number) => {
    const rows: (typeof G)[] = [[]]; let x = 0
    for (const q of G) {
      if (x > 0 && x + q.w > W) { rows.push([]); x = 0 }
      rows[rows.length - 1].push(q); x += q.w + gap
    }
    const bw = Math.max(...rows.map(r => r.reduce((s, q) => s + q.w, 0) + gap * (r.length - 1)))
    const bh = rows.reduce((s, r) => s + Math.max(...r.map(q => q.h)), 0) + gap * (rows.length - 1)
    return { rows, W: Math.max(W, bw), score: fit ? Math.min(fit.w / bw, fit.h / bh, fit.k) : Math.min(aspect / bw, 1 / bh) }
  }
  const maxW = Math.max(...G.map(q => q.w)), total = G.reduce((s, q) => s + q.w + gap, 0)
  let best = shelves(maxW)
  for (let W = maxW * 1.1; W < total + gap; W *= 1.1) {
    const s = shelves(W)
    if (s.score > best.score * 1.001 || (s.score >= best.score * .999 && s.rows.length < best.rows.length)) best = s
  }
  // the narrowest width that keeps that many rows balances them (no lone straggler on the last row)
  let lo = maxW, hi = best.W
  for (let i = 0; i < 24 && hi - lo > 1; i++) { const m = (lo + hi) / 2; if (shelves(m).rows.length <= best.rows.length) hi = m; else lo = m }
  const { rows, W } = shelves(hi)
  const out: Pos = new Map(); let y = 0
  for (const row of rows) {
    const rw = row.reduce((s, q) => s + q.w, 0) + gap * (row.length - 1), rh = Math.max(...row.map(q => q.h))
    let rx = (W - rw) / 2
    for (const q of row) {
      const dx = rx - q.x0, dy = y + (rh - q.h) / 2 - q.y0
      for (const b of q.g.boxes) { const p = q.g.pos.get(b.id)!; out.set(b.id, { x: p.x + dx, y: p.y + dy }) }
      rx += q.w + gap
    }
    y += rh + gap
  }
  return out
}

/** Layout of a whole (possibly disconnected) graph, packed. A component whose links mostly point one
 *  way is drawn in left-to-right layers when that stays wider than tall (`layered` lists its node
 *  ids; pass a previous result as `o.layered` to keep the same choice for bigger boxes); the rest get
 *  stress layout with overlaps removed. */
export function organic(boxes: Box[], links: (Link & { lw?: number })[], o: { gap?: number; gx?: number; gy?: number; aspect?: number; layers?: boolean; layered?: Set<string>; fit?: { w: number; h: number; k: number } } = {}): { pos: Pos; layered: Set<string> } {
  const by = new Map(boxes.map(b => [b.id, b])), order = new Map(boxes.map((b, i) => [b.id, i])), flat = new Set<string>()
  const groups = components(boxes.map(b => b.id), links).map(ids => {
    const bs = ids.map(i => by.get(i)!), set = new Set(ids), ls = links.filter(l => set.has(l.s) && set.has(l.t)), dl = ls.filter(l => l.dir)
    const forced = o.layered && ids.every(i => o.layered!.has(i))
    if (forced || (o.layers && !o.layered && bs.length >= 3 && dl.length >= Math.max(2, ls.length * .75))) {
      const lw = Math.min(150, Math.max(0, ...dl.map(l => l.lw ?? 0)))
      const pos = layered(bs, dl, { gapX: () => 64 + lw, gapY: forced ? 30 : 22, rank: id => order.get(id)!, tallLast: forced })
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
      for (const b of bs) { const p = pos.get(b.id)!; x0 = Math.min(x0, p.x - b.w / 2); x1 = Math.max(x1, p.x + b.w / 2); y0 = Math.min(y0, p.y - b.h / 2); y1 = Math.max(y1, p.y + b.h / 2) }
      if (forced || y1 - y0 <= (x1 - x0) * 1.1) { ids.forEach(i => flat.add(i)); return { boxes: bs, pos } }
    }
    const pos = stress(bs, ls, o.gap); separate(bs, pos, o.gx, o.gy)
    return { boxes: bs, pos }
  })
  return { pos: pack(groups, o.aspect, undefined, o.fit), layered: flat }
}

/** Left-to-right layered drawing of a small directed graph (an answer's reasoning path). Nodes in a
 *  layer are left-aligned and ordered by barycentre, ties by rank (date, then path order). */
export function layered(boxes: Box[], links: Link[], o: { gapX: (layer: number) => number; gapY: number; rank: (id: string) => number; tallLast?: boolean }): Pos {
  const n = boxes.length, ix = new Map(boxes.map((b, i) => [b.id, i]))
  const E: [number, number][] = []
  for (const l of links) { const a = ix.get(l.s), b = ix.get(l.t); if (a !== undefined && b !== undefined && a !== b && !E.some(([p, q]) => p === a && q === b)) E.push([a, b]) }
  const outs = boxes.map(() => [] as number[]); E.forEach(([a, b]) => outs[a].push(b))
  const state = new Uint8Array(n), back = new Set<string>()
  const dfs = (u: number) => { state[u] = 1; for (const v of outs[u]) { if (state[v] === 1) back.add(`${u}>${v}`); else if (!state[v]) dfs(v) } state[u] = 2 }
  for (let i = 0; i < n; i++) if (!state[i]) dfs(i)
  const succ = boxes.map(() => [] as number[]), pred = boxes.map(() => [] as number[]), indeg = new Array(n).fill(0)
  for (const [a, b] of E) { const [p, q] = back.has(`${a}>${b}`) ? [b, a] : [a, b]; succ[p].push(q); pred[q].push(p); indeg[q]++ }
  const layer = new Array(n).fill(0), queue = boxes.map((_, i) => i).filter(i => !indeg[i]), topo: number[] = []
  while (queue.length) { const u = queue.shift()!; topo.push(u); for (const v of succ[u]) { layer[v] = Math.max(layer[v], layer[u] + 1); if (!--indeg[v]) queue.push(v) } }
  for (const u of [...topo].reverse()) if (!pred[u].length && succ[u].length) layer[u] = Math.min(...succ[u].map(v => layer[v])) - 1
  const byLayer = new Map<number, number[]>()
  for (let i = 0; i < n; i++) { const l = byLayer.get(layer[i]); if (l) l.push(i); else byLayer.set(layer[i], [i]) }
  const L = [...byLayer.keys()].sort((a, b) => a - b).map(k => byLayer.get(k)!)
  L.forEach(l => l.sort((a, b) => o.rank(boxes[a].id) - o.rank(boxes[b].id)))
  const li = new Array(n).fill(0); L.forEach((l, i) => l.forEach(v => { li[v] = i }))
  const at = new Array(n).fill(0), upd = (M: number[][]) => M.forEach(l => l.forEach((v, k) => { at[v] = k }))
  const bary = (vs: number[], fallback: number) => vs.length ? vs.reduce((s, v) => s + at[v], 0) / vs.length : fallback
  const crossings = (M: number[][]) => {
    upd(M); let c = 0
    for (let i = 0; i + 1 < M.length; i++) {
      const es: [number, number][] = []
      for (const u of M[i]) for (const v of succ[u]) if (li[v] === i + 1) es.push([at[u], at[v]])
      for (let p = 0; p < es.length; p++) for (let q = p + 1; q < es.length; q++) if ((es[p][0] - es[q][0]) * (es[p][1] - es[q][1]) < 0) c++
    }
    return c
  }
  // order each layer: barycentre sweeps, then neighbour swaps that remove crossings; from the rank
  // order and a few fixed shuffles of it (one start can get stuck), keeping the fewest crossings
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  let best = L, bestC = Infinity
  for (let t = 0; t < 16 && bestC > 0; t++) {
    const M = L.map(l => { const c = [...l]; if (t) for (let k = c.length - 1; k > 0; k--) { const j = Math.floor(rnd() * (k + 1)); [c[k], c[j]] = [c[j], c[k]] } return c })
    upd(M)
    for (let s = 0; s < 4; s++) {
      for (let i = 1; i < M.length; i++) { const k = new Map(M[i].map(v => [v, bary(pred[v], at[v])])); M[i].sort((a, b) => k.get(a)! - k.get(b)!); upd(M) }
      for (let i = M.length - 2; i >= 0; i--) { const k = new Map(M[i].map(v => [v, bary(succ[v], at[v])])); M[i].sort((a, b) => k.get(a)! - k.get(b)!); upd(M) }
    }
    let c = crossings(M)
    for (let pass = 0; pass < 8 && c > 0; pass++) {
      let better = false
      for (const l of M) for (let k = 0; k + 1 < l.length; k++) {
        [l[k], l[k + 1]] = [l[k + 1], l[k]]
        const d = crossings(M)
        if (d < c) { c = d; better = true } else [l[k], l[k + 1]] = [l[k + 1], l[k]]
      }
      if (!better) break
    }
    if (c < bestC) { bestC = c; best = M }
  }
  L.splice(0, L.length, ...best)
  // a tall box (an entity with a long event list) goes last in its layer, so its list hangs below
  // the others instead of pushing them away from their neighbours
  if (o.tallLast) for (const l of L) { const tall = (v: number) => boxes[v].h > 160; l.sort((a, b) => Number(tall(a)) - Number(tall(b))) }
  upd(L)
  const X = new Array(n).fill(0), Y = new Array(n).fill(0); let x = 0
  L.forEach((l, i) => { const w = Math.max(0, ...l.map(v => boxes[v].w)); l.forEach(v => { X[v] = x + boxes[v].w / 2 }); x += w + o.gapX(i) })
  const stack = (l: number[], centre: number) => {
    const h = l.reduce((s, v) => s + boxes[v].h, 0) + o.gapY * (l.length - 1); let y = centre - h / 2
    l.forEach(v => { Y[v] = y + boxes[v].h / 2; y += boxes[v].h + o.gapY })
  }
  const mid = (vs: number[]) => vs.length ? vs.reduce((s, v) => s + Y[v], 0) / vs.length : NaN
  L.forEach((l, i) => { const m = mid(l.flatMap(v => pred[v])); stack(l, i && !isNaN(m) ? m : 0) })
  for (let i = L.length - 2; i >= 0; i--) { const l = L[i]; if (l.every(v => !pred[v].length)) { const m = mid(l.flatMap(v => succ[v])); if (!isNaN(m)) stack(l, m) } }
  const out: Pos = new Map(); boxes.forEach((b, i) => out.set(b.id, { x: X[i], y: Y[i] }))
  return out
}

/* ---------- timeline ---------- */

export interface TEvent extends Box { key: string; ts?: number; subjects: string[] }
export interface TCol { key: string; x0: number; x1: number; pad: number }
export interface TRow { ent: string | null; y0: number; y1: number }
export interface TDot { ev: string; ent: string; x: number; y: number }
export interface Timeline { pos: Pos; cols: TCol[]; rows: TRow[]; dots: TDot[]; primary: Map<string, string | null>; head: number; without: number }

/** Swimlanes: one row per entity that has events (busiest first), one column per distinct date
 *  (month-only dates get their own column, undated last). Each event sits in the row of its busiest
 *  subject; its other subjects get a dot in their own row, in the column's left gutter. A cell with
 *  more than three events continues in a second sub-column. Entities without events are left out
 *  (`without` counts them). */
export function timeline(ents: Box[], evs: TEvent[], o = { colGap: 40, rowPad: 10, stackGap: 6, headGap: 34, perStack: 3, subGap: 10 }): Timeline {
  const count = new Map<string, number>()
  for (const e of evs) for (const s of e.subjects) count.set(s, (count.get(s) ?? 0) + 1)
  const rowEnts = ents.filter(b => count.has(b.id)).sort((a, b) => count.get(b.id)! - count.get(a.id)!)
  const rowOf = new Map(rowEnts.map((b, i) => [b.id, i]))
  const primary = new Map<string, string | null>()
  for (const e of evs) { const s = e.subjects.filter(x => rowOf.has(x)).sort((a, b) => rowOf.get(a)! - rowOf.get(b)!)[0]; primary.set(e.id, s ?? null) }
  const others = (e: TEvent) => e.subjects.filter(s => rowOf.has(s) && s !== primary.get(e.id))
  const orphan = evs.some(e => primary.get(e.id) === null)
  const nRows = rowEnts.length + (orphan ? 1 : 0), rowIx = (e: TEvent) => primary.get(e.id) == null ? rowEnts.length : rowOf.get(primary.get(e.id)!)!

  const keys = [...new Set(evs.map(e => e.key))]
  const tsOf = new Map(evs.map(e => [e.key, e.ts]))
  keys.sort((p, q) => { const a = tsOf.get(p), b = tsOf.get(q); if (a == null) return b == null ? 0 : 1; if (b == null) return -1; return a - b || p.length - q.length })
  const colIx = new Map(keys.map((k, i) => [k, i]))
  // within a cell, events linked to other rows come first so their connectors leave from the first sub-column
  const cells = new Map<string, TEvent[]>(), at = new Map(evs.map((e, i) => [e.id, i]))
  for (const e of [...evs].sort((a, b) => Number(others(b).length > 0) - Number(others(a).length > 0) || (a.ts ?? Infinity) - (b.ts ?? Infinity) || at.get(a.id)! - at.get(b.id)!)) {
    const k = `${rowIx(e)}|${colIx.get(e.key)}`; const c = cells.get(k); if (c) c.push(e); else cells.set(k, [e])
  }
  const subs = keys.map((_, c) => Math.max(1, ...Array.from({ length: nRows }, (_, r) => Math.ceil((cells.get(`${r}|${c}`)?.length ?? 0) / o.perStack))))
  const cw = keys.map(k => Math.max(...evs.filter(e => e.key === k).map(e => e.w)))
  const cols: TCol[] = []; let x = 0
  keys.forEach((k, c) => { const w = subs[c] * cw[c] + (subs[c] - 1) * o.subGap + o.colGap; cols.push({ key: k, x0: x, x1: x + w, pad: o.colGap / 2 }); x += w })
  const stackOf = (c: TEvent[], j: number) => c.slice(j * o.perStack, (j + 1) * o.perStack)
  const height = (c: TEvent[] | undefined) => {
    if (!c) return 0
    let h = 0
    for (let j = 0; j * o.perStack < c.length; j++) { const s = stackOf(c, j); h = Math.max(h, s.reduce((t, e) => t + e.h, 0) + o.stackGap * (s.length - 1)) }
    return h
  }
  const rows: TRow[] = []; let y = 0
  for (let r = 0; r < nRows; r++) {
    const ent = r < rowEnts.length ? rowEnts[r] : null
    const h = Math.max(ent ? ent.h : 30, ...keys.map((_, c) => height(cells.get(`${r}|${c}`)))) + o.rowPad * 2
    rows.push({ ent: ent?.id ?? null, y0: y, y1: y + h }); y += h
  }
  const pos: Pos = new Map()
  rowEnts.forEach((b, r) => pos.set(b.id, { x: -o.headGap - b.w / 2, y: rows[r].y0 + o.rowPad + Math.max(b.h, 30) / 2 }))
  for (const [k, c] of cells) {
    const [r, ci] = k.split('|').map(Number), col = cols[ci]
    for (let j = 0; j * o.perStack < c.length; j++) {
      let cy = rows[r].y0 + o.rowPad
      for (const e of stackOf(c, j)) { pos.set(e.id, { x: col.x0 + col.pad + j * (cw[ci] + o.subGap) + e.w / 2, y: cy + e.h / 2 }); cy += e.h + o.stackGap }
    }
  }
  const dots: TDot[] = [], slots = new Map<number, number>()
  for (const e of [...evs].sort((a, b) => pos.get(a.id)!.y - pos.get(b.id)!.y)) {
    const os = others(e); if (!os.length) continue
    const ci = colIx.get(e.key)!, slot = slots.get(ci) ?? 0; slots.set(ci, slot + 1)
    const gx = cols[ci].x0 + 6 + (slot % 3) * 7
    for (const s of os) { const row = rows[rowOf.get(s)!]; dots.push({ ev: e.id, ent: s, x: gx, y: (row.y0 + row.y1) / 2 }) }
  }
  return { pos, cols, rows, dots, primary, head: o.headGap, without: ents.length - rowEnts.length }
}
