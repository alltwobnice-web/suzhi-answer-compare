// Imperative SVG graph engine. One set of nodes and edges, three arrangements:
//  - 关系网 (net): the visible nodes only. Entities whose relations mostly point one way are drawn
//    in left-to-right layers, others by stress layout. When events are shown, each entity's events
//    form a date-sorted list beside it, joined by one comb instead of a fan of arrows;
//  - 时间轴 (time): one row per entity, one column per date (graphLayout.timeline);
//  - 推理路径 (path): the answer's hops alone, laid out left to right.
// Changes animate; smooth zoom, inertial pan, node drag and a minimap. The React view owns the
// toolbars, the legend and the inspector; fitting keeps nodes clear of the legend and minimap.
import type { Fam } from './ui'
import { organic, layered, timeline, type Box, type Pos, type Pt, type Timeline } from './graphLayout'
import { measureChars } from './graphWorker'

const NS = 'http://www.w3.org/2000/svg'
const PAD = 3 // gap between an edge's end and the node outline
const LIST_GAP = 46, ITEM_GAP = 6, INDENT = 34 // net: entity → a list beside it; between items; indent of a list under it
const ORPHANS = '\u0000orphans'
/** Character advances by font and character (`font NUL char`), for every engine: text widths are sums of these. The
 *  first measurement of a glyph costs far more than later ones (a set-A graph's labels: ~70 ms on the page's
 *  thread), so the worker measures a graph's characters before its first layout (GraphEngine.prepare). */
const ADV = new Map<string, number>()
/** Camera easing time constant, ms (zoom, fit, centring): about the old 0.16 per frame at 240 Hz, faster at 60 Hz. */
const CAM_EASE = 32

export type Form = 'pill' | 'row' | 'card' | 'full'
export type EdgeKind = 'rel' | 'part' | 'unres'
type Flow = { t: 'flow'; a: number; b: number } // a, b: where the curve leaves and enters, relative to the node centres
type Route = { t: 'line'; off: number } | { t: 'comb'; side: 1 | -1 } | { t: 'tree' } | { t: 'side'; side: 1 | -1; d: number } | { t: 'drop'; x: number; y: number } | Flow | { t: 'none' }
/** `state` (events only): 'plan' = not confirmed as executed (planned, forecast, requested…), 'neg' = denied,
 *  negated or cancelled (lib/assert.ts eventState). */
export interface GNodeIn { id: string; type: string; fam: Fam; icon: string; label: string; full: string; date?: string; ts?: number; state?: 'plan' | 'neg' }
export interface GNode extends GNodeIn { form?: Form; sig?: string; w: number; h: number; x: number; y: number; el: SVGGElement }
export interface GEdge { id: string; s: string; t: string; label: string; status: string; dir: boolean; dirUnknown?: boolean; kind: EdgeKind; virtual?: boolean; gap?: boolean }
interface Edge extends GEdge { route: Route; el: SVGGElement; pathEl: SVGPathElement; lblEl: SVGTextElement; text: string; lw: number }
export interface PathHop { nodes: [string, string]; label: string; gap?: boolean }
/** `edges` and `nodes` sit in one base layer; `litE` and `litN` (above it) hold what an emphasis lifts out of it. */
interface Els { stage: HTMLElement; svg: SVGSVGElement; cam: SVGGElement; axis: SVGGElement; edges: SVGGElement; nodes: SVGGElement; litE: SVGGElement; litN: SVGGElement; mini: SVGSVGElement }
interface Hooks {
  onSelect(id: string | null): void; onHover(id: string | null, x: number, y: number): void; onZoom(k: number): void
  onPathEnd(): void; onLayout(l: 'net' | 'time'): void; onFamilies(f: Record<Fam, boolean>): void
}
type Rect = { x0: number; y0: number; x1: number; y1: number }

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const ease = (t: number) => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
const f1 = (v: number) => v.toFixed(1)

/** Timeline column heading: 6月2日; the year on the first column and when it changes; month-only dates. */
function heading(key: string, prevYear: string | null): { text: string; sub?: string; year: string | null } {
  if (key === '~') return { text: '日期不详', year: prevYear }
  const m = key.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/)
  if (!m) return { text: key, year: prevYear }
  const y = m[1] !== prevYear ? `${m[1]}年` : ''
  return m[3] ? { text: `${y}${+m[2]}月${+m[3]}日`, year: m[1] } : { text: `${y}${+m[2]}月`, sub: '只写到月', year: m[1] }
}

export class GraphEngine {
  nodes: GNode[] = []; edges: Edge[] = []; byId = new Map<string, GNode>()
  famOn: Record<Fam, boolean> = { thing: true, org: true, place: true, event: true }
  layout: 'net' | 'time' = 'net'; sel: string | null = null
  path: { hops: (PathHop & { edge: Edge })[]; virtual: Edge[]; ids: Set<string>; edges: Set<Edge> } | null = null
  /** Width the inspector panel covers at the stage's right edge while a node is selected (set by the view). */
  panelWidth = 0
  private panel() { return this.sel ? this.panelWidth : 0 }
  cam = { x: 0, y: 0, k: 1 }; private goal: typeof this.cam | null = null; private vel: { x: number; y: number } | null = null; private raf = 0
  private shown = new Set<string>(); private anim = 0
  private ownerOf = new Map<string, string>(); private sideOf = new Map<string, 1 | -1 | 0>() // 0: list under the entity
  private tl: Timeline | null = null; private captions: { x: number; y: number; text: string }[] = []
  private oneYear = false
  private drag: { x: number; y: number; lx: number; ly: number; lt: number; moved: boolean; group: { n: GNode; ox: number; oy: number }[]; vx: number; vy: number } | null = null
  private mm: { s: number; ox: number; oy: number } | null = null
  private off: (() => void)[] = []
  /** Emphasis: elements lifted out of the base layer (with where they came from, to put them back in order), the
   *  edges marked hot, and the node under the pointer. */
  private lifted: { el: Element; from: Element; next: Node | null }[] = []; private hot: Edge[] = []; private hovered: string | null = null; private unlift = 0
  private litIds = new Set<string>()
  private ctx = document.createElement('canvas').getContext('2d')!
  private fonts = (() => {
    const cs = getComputedStyle(document.documentElement), sans = cs.getPropertyValue('--sans').trim() || 'sans-serif', mono = cs.getPropertyValue('--mono').trim() || 'monospace'
    return { ent: `600 12.5px ${sans}`, ev: `550 12px ${sans}`, date: `500 10.5px ${mono}`, lbl: `500 11px ${sans}` }
  })()

  constructor(private e: Els, private h: Hooks) {
    const st = e.stage
    const wheel = (ev: WheelEvent) => this.onWheel(ev), down = (ev: PointerEvent) => this.onDown(ev), move = (ev: PointerEvent) => this.onMove(ev), up = () => this.onUp()
    st.addEventListener('wheel', wheel, { passive: false }); st.addEventListener('pointerdown', down); addEventListener('pointermove', move); addEventListener('pointerup', up)
    // Hover from what the pointer is over, read at each crossing on the stage. An emphasis moves the hovered node to
    // another layer, and Chromium then loses track of it: its own pointerleave may never come.
    const over = (ev: PointerEvent) => { const g = (ev.target as Element).closest('.gn') as SVGGElement | null; this.hover(g?.dataset.id ?? null) }, leave = () => this.hover(null)
    st.addEventListener('pointerover', over); st.addEventListener('pointerleave', leave)
    let md = false
    const mdn = (ev: PointerEvent) => { md = true; e.mini.setPointerCapture(ev.pointerId); this.miniJump(ev, false); ev.stopPropagation() }, mmv = (ev: PointerEvent) => { if (md) this.miniJump(ev, true) }, mup = () => { md = false }
    e.mini.addEventListener('pointerdown', mdn); e.mini.addEventListener('pointermove', mmv); e.mini.addEventListener('pointerup', mup)
    const rs = () => this.minimap(); addEventListener('resize', rs)
    this.off.push(() => { st.removeEventListener('wheel', wheel); st.removeEventListener('pointerover', over); st.removeEventListener('pointerleave', leave); st.removeEventListener('pointerdown', down); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('resize', rs); cancelAnimationFrame(this.raf); cancelAnimationFrame(this.anim); clearTimeout(this.unlift) })
  }
  destroy() { this.off.forEach(f => f()) }

  /* ---------- data & DOM ---------- */
  setData(nodes: GNodeIn[], edges: GEdge[], famOn?: Record<Fam, boolean>) {
    this.snap = null; const rect = this.rect(), obs = this.obstacles(); this.snap = { rect, obs }
    if (famOn) this.famOn = { ...famOn }
    const years = nodes.map(n => n.date?.match(/^(\d{4})-/)?.[1]).filter(Boolean)
    this.oneYear = years.length > 0 && years.every(y => y === years[0])
    this.e.nodes.innerHTML = ''; this.e.edges.innerHTML = ''; this.e.axis.innerHTML = ''; this.e.litN.innerHTML = ''; this.e.litE.innerHTML = ''
    clearTimeout(this.unlift); this.lifted = []; this.hot = []; this.hovered = null; this.e.svg.classList.remove('focus')
    this.nodes = nodes.map(n => {
      const el = document.createElementNS(NS, 'g') as SVGGElement
      el.setAttribute('class', 'gn gone' + (n.fam === 'event' ? ' event' : '') + (n.state ? ' st-' + n.state : '')); el.dataset.id = n.id; el.style.setProperty('--c', `var(--fam-${n.fam})`)
      this.e.nodes.appendChild(el)
      return { ...n, w: 0, h: 0, x: 0, y: 0, el }
    })
    this.byId = new Map(this.nodes.map(n => [n.id, n]))
    this.edges = edges.filter(x => this.byId.has(x.s) && this.byId.has(x.t)).map(x => this.makeEdge(x))
    this.layout = 'net'; this.path = null; this.sel = null; this.shown = new Set()
    this.relayout(true)
    this.snap = null
  }
  private makeEdge(x: GEdge): Edge {
    const g = document.createElementNS(NS, 'g') as SVGGElement
    const evrel = x.kind === 'rel' && this.byId.get(x.s)!.fam === 'event' && this.byId.get(x.t)!.fam === 'event'
    g.setAttribute('class', `ge na ${x.kind} ${x.status}${evrel ? ' evrel' : ''}`); g.dataset.id = x.id
    const text = x.kind === 'part' ? '' : x.label + (x.dirUnknown ? ' · 方向未确认' : '')
    g.innerHTML = `<path class="ln"/><text class="ge-lbl" text-anchor="middle">${esc(text)}</text>`
    this.e.edges.appendChild(g)
    return { ...x, route: { t: 'none' }, el: g, pathEl: g.firstChild as SVGPathElement, lblEl: g.lastChild as SVGTextElement, text, lw: this.mw(text, this.fonts.lbl) }
  }
  private setText(x: Edge, text: string) { x.text = text; x.lblEl.textContent = text; x.lw = this.mw(text, this.fonts.lbl) }
  private allEdges() { return this.path ? this.edges.concat(this.path.virtual) : this.edges }

  /* ---------- node shapes ---------- */
  /** Advance of one character, from the shared table (measured here only when the worker did not). */
  private adv(c: string, font: string) {
    const k = font + '\u0000' + c
    let w = ADV.get(k)
    if (w === undefined) { if (this.font !== font) this.ctx.font = this.font = font; w = this.ctx.measureText(c).width; ADV.set(k, w) }
    return w
  }
  private font = ''
  /** Text width as the sum of its characters' advances: no kerning, which CJK text does not have and which moves a
   *  Latin label by about a pixel, inside the node's padding. */
  private mw(t: string, font: string) { let w = 0; for (const c of t) w += this.adv(c, font); return w }
  /** Before the first layout of a graph: the worker measures the characters its nodes and edges will show. */
  async prepare(nodes: GNodeIn[], edges: GEdge[]) {
    const F = this.fonts, want = new Map<string, Set<string>>()
    const add = (font: string, t: string) => { let s = want.get(font); if (!s) want.set(font, s = new Set()); for (const c of t) if (!ADV.has(font + '\u0000' + c)) s.add(c) }
    for (const n of nodes) if (n.fam === 'event') { add(F.ev, n.full + '…'); add(F.date, n.date ?? '日期不详') } else add(F.ent, n.label)
    for (const x of edges) if (x.kind !== 'part') add(F.lbl, x.label + ' · 方向未确认')
    const chars = Object.fromEntries([...want].filter(([, s]) => s.size).map(([f, s]) => [f, [...s].join('')]))
    if (!Object.keys(chars).length) return
    const widths = await measureChars(chars)
    for (const [f, s] of Object.entries(chars)) [...s].forEach((c, i) => ADV.set(f + '\u0000' + c, widths[f][i]))
  }
  /** Wrap to at most `lines` lines of `max` px, breaking after punctuation when close; ellipsis at the end. */
  private wrap(text: string, font: string, max: number, lines: number): string[] {
    const ch = [...text.replace(/\s+/g, ' ').trim()], cw = ch.map(c => this.adv(c, font)), out: string[] = []
    let i = 0
    while (i < ch.length && out.length < lines) {
      let j = i, w = 0
      while (j < ch.length && w + cw[j] <= max) w += cw[j++]
      if (j === i) j = i + 1
      if (j < ch.length && out.length === lines - 1) {
        const ell = this.adv('…', font)
        while (j - i > 1 && w + ell > max) w -= cw[--j]
        out.push(ch.slice(i, j).join('').trimEnd() + '…'); return out
      }
      if (j < ch.length) for (let k = j - 1; k > j - 6 && k > i; k--) if (/[\s、，,。；;：:）)】」/]/.test(ch[k])) { j = k + 1; break }
      out.push(ch.slice(i, j).join('').trim()); i = j
      while (ch[i] === ' ') i++
    }
    return out.length ? out : ['']
  }
  private shortDate(n: GNode) {
    const d = n.date ?? '日期不详'
    return this.oneYear && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d.slice(5) : d
  }
  private radius(n: GNode) { return n.fam !== 'event' ? n.h / 2 : 9 }
  /** (Re)draw a node in a form: entities are pills; events are a one-line row (关系网; `dots` mark the
   *  other entities it involves), a title card (时间轴, the column gives the date) or a full card with
   *  date and two-line title (推理路径). */
  private shape(n: GNode, form: Form, dots: Fam[] = []) {
    n.form = form
    const F = this.fonts, ic = (x: number, y: number, s: number) => `<svg x="${f1(x)}" y="${f1(y)}" width="${s}" height="${s}" viewBox="0 0 24 24"><use class="gn-ic" href="#${n.icon}"/></svg>`
    let w: number, h: number, body: string
    if (n.fam !== 'event') {
      w = Math.ceil(this.mw(n.label, F.ent)) + 56; h = 34; const x0 = -w / 2
      body = `<circle class="gn-ic-bg" cx="${x0 + 19}" cy="0" r="12"/>${ic(x0 + 11, -8, 16)}<text class="gn-lbl" x="${x0 + 38}" y="4.5">${esc(n.label)}</text>`
    } else if (form === 'row') {
      const d = this.shortDate(n), dw = this.mw(d, F.date), t = this.wrap(n.full, F.ev, 172, 1)[0], tw = this.mw(t, F.ev)
      w = Math.ceil(28 + dw + 8 + tw + 12 + (dots.length ? 6 + dots.length * 9 : 0)); h = 28; const x0 = -w / 2, te = x0 + 28 + dw + 8 + tw
      body = `${ic(x0 + 8.5, -6.5, 13)}<text class="gn-sub" x="${f1(x0 + 28)}" y="3.7">${esc(d)}</text><text class="gn-lbl" x="${f1(x0 + 28 + dw + 8)}" y="4.2">${esc(t)}</text>` +
        dots.map((f, i) => `<circle class="gn-dot" cx="${f1(te + 10 + i * 9)}" cy="0" r="3.2" style="fill:var(--fam-${f})"/>`).join('')
    } else if (form === 'card') {
      const L = this.wrap(n.full, F.ev, 158, 2), tw = Math.max(...L.map(l => this.mw(l, F.ev)))
      w = Math.ceil(tw + 26); h = 14 + 16 * L.length; const x0 = -w / 2, y0 = -h / 2
      body = L.map((l, i) => `<text class="gn-lbl" x="${f1(x0 + 13)}" y="${f1(y0 + 19.3 + i * 16)}">${esc(l)}</text>`).join('')
    } else {
      const d = n.date ?? '日期不详', dw = this.mw(d, F.date), L = this.wrap(n.full, F.ev, 196, 2), tw = Math.max(...L.map(l => this.mw(l, F.ev)))
      w = Math.ceil(32 + Math.max(dw, tw) + 14); h = 26 + 16 * L.length; const x0 = -w / 2, y0 = -h / 2
      body = `${ic(x0 + 10, y0 + 7, 14)}<text class="gn-sub" x="${f1(x0 + 32)}" y="${f1(y0 + 17)}">${esc(d)}</text>` + L.map((l, i) => `<text class="gn-lbl" x="${f1(x0 + 32)}" y="${f1(y0 + 35 + i * 16)}">${esc(l)}</text>`).join('')
    }
    n.w = w; n.h = h
    const r = this.radius(n)
    n.el.innerHTML = `<rect class="gn-halo" x="${f1(-w / 2 - 4)}" y="${f1(-h / 2 - 4)}" width="${w + 8}" height="${h + 8}" rx="${r + 4}"/><rect class="gn-bg" x="${f1(-w / 2)}" y="${f1(-h / 2)}" width="${w}" height="${h}" rx="${r}"/>${body}`
  }

  /* ---------- arrangements ---------- */
  setFamilies(on: Record<Fam, boolean>) { this.famOn = { ...on }; this.relayout() }
  setLayout(l: 'net' | 'time') { if (l === this.layout) return; this.layout = l; this.relayout() }

  /** Compute the current arrangement and animate to it (camera included). Returns the targets. */
  private relayout(instant = false): Pos {
    const dots = new Map<string, Fam[]>()
    if (!this.path && this.layout === 'net' && this.famOn.event) {
      const { evs, E } = this.visibleSet(), { subj, own } = this.owners(E, evs)
      for (const ev of evs) dots.set(ev.id, (subj.get(ev.id) ?? []).filter(s => s !== own.get(ev.id)).map(s => this.byId.get(s)!.fam))
    }
    for (const n of this.nodes) {
      const f: Form = n.fam !== 'event' ? 'pill' : this.path ? (this.path.ids.has(n.id) ? 'full' : n.form ?? 'row') : this.layout === 'time' ? 'card' : 'row'
      const d = f === 'row' ? dots.get(n.id) ?? [] : [], sig = f + d.join()
      if (n.sig !== sig) { n.sig = sig; this.shape(n, f, d) }
    }
    for (const x of this.allEdges()) x.route = { t: 'none' }
    this.tl = null; this.captions = []; this.ownerOf.clear(); this.sideOf.clear()
    const target = this.path ? this.pathLayout() : this.layout === 'time' ? this.timeLayout() : this.netLayout()
    const was = this.shown; this.shown = new Set(target.keys())
    for (const n of this.nodes) {
      const on = this.shown.has(n.id); n.el.classList.toggle('gone', !on)
      if (on && !was.has(n.id)) Object.assign(n, target.get(n.id)) // newcomers fade in where they belong
    }
    for (const x of this.allEdges()) this.styleEdge(x)
    this.e.svg.classList.toggle('time', this.layout === 'time' && !this.path)
    this.e.svg.classList.toggle('pathmode', !!this.path)
    this.drawDecor()
    if (this.sel && !this.shown.has(this.sel)) this.clearSelection(); else if (this.sel) this.emphasize(this.sel)
    this.fitTo(this.boundsOf(target), instant, undefined, target)
    this.animateTo(target, instant)
    return target
  }
  private visibleSet() {
    const vis = this.nodes.filter(n => this.famOn[n.fam]), ids = new Set(vis.map(n => n.id))
    return { ents: vis.filter(n => n.fam !== 'event'), evs: vis.filter(n => n.fam === 'event'), E: this.edges.filter(x => ids.has(x.s) && ids.has(x.t)) }
  }
  private subjects(E: Edge[]) {
    const m = new Map<string, string[]>()
    for (const x of E) if (x.kind === 'part') { const l = m.get(x.t); if (l) l.push(x.s); else m.set(x.t, [x.s]) }
    return m
  }
  /** 关系网: every event joins the list of its busiest visible subject (ties: the backend's order). */
  private owners(E: Edge[], evs: GNode[]) {
    const subj = this.subjects(E), busy = new Map<string, number>(), own = new Map<string, string | null>()
    for (const l of subj.values()) for (const s of l) busy.set(s, (busy.get(s) ?? 0) + 1)
    for (const ev of evs) { const l = subj.get(ev.id) ?? []; own.set(ev.id, l.length ? l.reduce((a, b) => busy.get(b)! > busy.get(a)! ? b : a) : null) }
    return { subj, own }
  }
  private routeLines(E: Edge[]) {
    const groups = new Map<string, Edge[]>()
    for (const x of E) { const k = x.s < x.t ? `${x.s}|${x.t}` : `${x.t}|${x.s}`; const g = groups.get(k); if (g) g.push(x); else groups.set(k, [x]) }
    for (const g of groups.values()) g.forEach((x, i) => { const off = (i - (g.length - 1) / 2) * 16; x.route = { t: 'line', off: x.s < x.t ? off : -off } })
  }
  private netLayout(): Pos {
    const { ents, evs, E } = this.visibleSet(), isEv = (id: string) => this.byId.get(id)!.fam === 'event'
    // the entities decide the shape (left-to-right layers where relations mostly point one way, stress
    // layout elsewhere); events, when shown, hang off that shape without changing it
    const rel = E.filter(x => x.kind !== 'part' && !isEv(x.s) && !isEv(x.t))
    const links = rel.map(x => ({ s: x.s, t: x.t, len: x.kind === 'unres' ? 44 : 64, dir: x.kind === 'rel' && x.dir && !x.dirUnknown, lw: x.lw }))
    const fit = this.room(), skel = organic(ents, links, { layers: true, fit }), flat = skel.layered
    this.routeLines(E)
    for (const x of rel) if (flat.has(x.s) && flat.has(x.t) && x.kind === 'rel' && x.dir && !x.dirUnknown) x.route = { t: 'flow', a: 0, b: 0 }
    if (!evs.length) { this.ports(E, skel.pos); return skel.pos }

    // each event joins the list of its busiest subject: under the entity in a layered flow, beside it
    // elsewhere; events without a visible subject get a list of their own
    const { own } = this.owners(E, evs), lists = new Map<string, GNode[]>()
    for (const ev of evs) {
      const o = own.get(ev.id) ?? ORPHANS
      if (o !== ORPHANS) this.ownerOf.set(ev.id, o)
      const arr = lists.get(o); if (arr) arr.push(ev); else lists.set(o, [ev])
    }
    const order = new Map(this.nodes.map((n, i) => [n.id, i]))
    for (const l of lists.values()) l.sort((a, b) => (a.ts ?? Infinity) - (b.ts ?? Infinity) || order.get(a.id)! - order.get(b.id)!)
    const span = (items: GNode[]) => ({ lw: Math.max(0, ...items.map(i => i.w)), lh: items.reduce((s, i) => s + i.h, 0) + ITEM_GAP * Math.max(0, items.length - 1) })
    type Block = Box & { ent: GNode | null; items: GNode[]; lw: number; lh: number; under: boolean }
    const blocks: Block[] = ents.map(ent => {
      const items = lists.get(ent.id) ?? [], { lw, lh } = span(items), under = flat.has(ent.id)
      const w = !items.length ? ent.w : under ? Math.max(ent.w, INDENT + lw) : ent.w + LIST_GAP + lw
      const h = !items.length ? ent.h : under ? ent.h + 10 + lh : Math.max(ent.h, lh)
      return { id: ent.id, ent, items, lw, lh, under, w, h }
    })
    const orphans = lists.get(ORPHANS)
    if (orphans) { const { lw, lh } = span(orphans); blocks.push({ id: ORPHANS, ent: null, items: orphans, lw, lh, under: false, w: lw, h: lh + 28 }) }
    const bpos = organic(blocks, links, { layered: flat, fit }).pos
    // a list beside its entity opens away from the entity's neighbours (or from the middle)
    let mid = 0; for (const b of blocks) mid += bpos.get(b.id)!.x / blocks.length
    const away = (id: string, x: number): 1 | -1 => {
      const xs = links.filter(l => l.s === id || l.t === id).map(l => bpos.get(l.s === id ? l.t : l.s)!.x)
      return (xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : mid) > x ? -1 : 1
    }
    const pos: Pos = new Map()
    for (const b of blocks) {
      const c = bpos.get(b.id)!, x0 = c.x - b.w / 2, y0 = c.y - b.h / 2
      if (!b.ent) {
        let y = y0 + 28
        for (const i of b.items) { pos.set(i.id, { x: x0 + i.w / 2, y: y + i.h / 2 }); y += i.h + ITEM_GAP }
        this.captions.push({ x: x0 + 2, y: y0 + 12, text: '未关联实体的事件' }); continue
      }
      if (!b.items.length) { pos.set(b.ent.id, { x: c.x, y: c.y }); continue }
      if (b.under) {
        this.sideOf.set(b.ent.id, 0); pos.set(b.ent.id, { x: x0 + b.ent.w / 2, y: y0 + b.ent.h / 2 })
        let y = y0 + b.ent.h + 10
        for (const i of b.items) { pos.set(i.id, { x: x0 + INDENT + i.w / 2, y: y + i.h / 2 }); y += i.h + ITEM_GAP }
        continue
      }
      const side = away(b.id, c.x), ex = c.x - side * (b.w / 2 - b.ent.w / 2)
      this.sideOf.set(b.ent.id, side); pos.set(b.ent.id, { x: ex, y: c.y })
      const edge = ex + side * (b.ent.w / 2 + LIST_GAP); let y = c.y - b.lh / 2
      for (const i of b.items) { pos.set(i.id, { x: edge + side * i.w / 2, y: y + i.h / 2 }); y += i.h + ITEM_GAP }
    }
    const rank = new Map<string, number>(); for (const l of lists.values()) l.forEach((ev, k) => rank.set(ev.id, k))
    const listOf = (id: string) => isEv(id) ? this.ownerOf.get(id) ?? ORPHANS : id
    for (const x of E) {
      if (x.kind === 'part' && this.ownerOf.get(x.t) === x.s) { const sd = this.sideOf.get(x.s)!; x.route = sd ? { t: 'comb', side: sd } : { t: 'tree' } }
      else if (rank.has(x.s) && rank.has(x.t) && listOf(x.s) === listOf(x.t)) x.route = { t: 'side', side: this.sideOf.get(listOf(x.s)) || 1, d: 12 + 7 * Math.abs(rank.get(x.s)! - rank.get(x.t)!) }
    }
    this.ports(E, pos)
    return pos
  }
  private timeLayout(): Pos {
    const { ents, evs, E } = this.visibleSet(), subj = this.subjects(E)
    const T = timeline(ents, evs.map(ev => ({ id: ev.id, w: ev.w, h: ev.h, key: ev.ts == null ? '~' : ev.date ?? '~', ts: ev.ts, subjects: subj.get(ev.id) ?? [] })))
    this.tl = T
    const dot = new Map(T.dots.map(d => [`${d.ev}|${d.ent}`, d]))
    for (const x of E) {
      const d = x.kind === 'part' ? dot.get(`${x.t}|${x.s}`) : undefined
      if (d) x.route = { t: 'drop', x: d.x, y: d.y }
      else if (x.kind === 'rel' && this.byId.get(x.s)!.fam === 'event' && this.byId.get(x.t)!.fam === 'event') x.route = { t: 'flow', a: 0, b: 0 }
    }
    return T.pos
  }
  private pathLayout(): Pos {
    const p = this.path!, ids = [...p.ids], first = new Map<string, number>()
    p.hops.forEach((h, k) => h.nodes.forEach(i => { if (!first.has(i)) first.set(i, k) }))
    const sorted = [...ids].sort((a, b) => (this.byId.get(a)!.ts ?? Infinity) - (this.byId.get(b)!.ts ?? Infinity) || first.get(a)! - first.get(b)!)
    const rk = new Map(sorted.map((id, i) => [id, i])), lw = Math.min(230, Math.max(0, ...p.hops.map(h => h.edge.lw)))
    // room above every node for the caption of the hop that leads into it
    const pos = layered(ids.map(i => this.byId.get(i)!), p.hops.map(h => ({ s: h.nodes[0], t: h.nodes[1] })), { gapX: () => 60 + Math.min(lw, 150), gapY: 30, rank: id => rk.get(id)! })
    for (const h of p.hops) h.edge.route = { t: 'flow', a: 0, b: 0 }
    this.ports(p.hops.map(h => h.edge), pos)
    return pos
  }
  /** Spread the ends of curves that share a node so they leave and arrive as separate strands,
   *  ordered by where the other end is (no crossings at the node). */
  private ports(E: Edge[], pos: Pos) {
    const at = (id: string) => pos.get(id) ?? this.byId.get(id)!, outs = new Map<string, Edge[]>(), ins = new Map<string, Edge[]>()
    const add = (m: Map<string, Edge[]>, k: string, x: Edge) => { const l = m.get(k); if (l) l.push(x); else m.set(k, [x]) }
    for (const x of E) if (x.route.t === 'flow') { add(outs, x.s, x); add(ins, x.t, x) }
    const spread = (m: Map<string, Edge[]>, other: (x: Edge) => string, set: (r: Flow, v: number) => void) => {
      for (const [id, xs] of m) {
        const n = this.byId.get(id)!, sp = xs.length > 1 ? Math.min(7, (n.h - 12) / (xs.length - 1)) : 0
        xs.sort((p, q) => at(other(p)).y - at(other(q)).y).forEach((x, i) => set(x.route as Flow, (i - (xs.length - 1) / 2) * sp))
      }
    }
    spread(outs, x => x.t, (r, v) => { r.a = v }); spread(ins, x => x.s, (r, v) => { r.b = v })
  }
  private styleEdge(x: Edge) {
    const c = x.el.classList, r = x.route.t
    c.toggle('na', r === 'none' || !this.shown.has(x.s) || !this.shown.has(x.t))
    for (const t of ['line', 'comb', 'tree', 'side', 'drop', 'flow']) c.toggle('r-' + t, r === t)
    c.toggle('tether', x.kind === 'part' && r === 'line')
    this.setMarker(x)
  }
  private setMarker(x: Edge) {
    const r = x.route.t, directed = x.virtual ? !x.gap : x.kind === 'part' ? !!this.path?.edges.has(x) : x.kind === 'rel' && x.dir && !x.dirUnknown
    const m = !directed || !(r === 'line' || r === 'side' || r === 'flow') ? null
      : `url(#${this.path?.edges.has(x) ? 'arrPath' : x.el.classList.contains('hot') ? 'arrHot' : r === 'side' || (r === 'line' && x.el.classList.contains('evrel')) ? 'arrSoft' : 'arr'})`
    // hover re-checks every edge: write only when the marker changes, so the rest of the drawing is left alone
    if (x.pathEl.getAttribute('marker-end') === m) return
    if (m) x.pathEl.setAttribute('marker-end', m); else x.pathEl.removeAttribute('marker-end')
  }
  private animateTo(target: Pos, instant: boolean) {
    cancelAnimationFrame(this.anim)
    const from = new Map(this.nodes.map(n => [n.id, { x: n.x, y: n.y }])), t0 = performance.now(), D = instant || reduce() ? 0 : 720
    this.e.svg.classList.add('moving')
    const settle = () => { this.anim = 0; this.e.svg.classList.remove('moving'); this.placeLabels(); this.minimap() }
    const tick = (now: number) => {
      const p = D ? Math.min(1, (now - t0) / D) : 1, k = ease(p)
      for (const n of this.nodes) { const b = target.get(n.id); if (!b) continue; const a = from.get(n.id)!; n.x = a.x + (b.x - a.x) * k; n.y = a.y + (b.y - a.y) * k }
      this.place()
      if (p < 1) this.anim = requestAnimationFrame(tick); else if (D) settle()
    }
    if (D) { this.anim = requestAnimationFrame(tick); return }
    // Without animation (a new graph) the nodes are placed now, the edge labels (hidden while .moving) and the minimap
    // after the drawing's first frame: measuring along the edges is then not part of the same long task.
    tick(t0); this.anim = requestAnimationFrame(() => { this.anim = requestAnimationFrame(settle) })
  }
  private place() {
    for (const n of this.nodes) if (this.shown.has(n.id)) n.el.setAttribute('transform', `translate(${f1(n.x)},${f1(n.y)})`)
    for (const x of this.allEdges()) if (!x.el.classList.contains('na')) x.pathEl.setAttribute('d', this.geom(x))
  }

  /* ---------- decorations: timeline grid, captions ---------- */
  private drawDecor() {
    let h = ''
    for (const c of this.captions) h += `<text class="cap" x="${f1(c.x)}" y="${f1(c.y)}">${esc(c.text)}</text>`
    const T = this.tl
    if (T && T.rows.length) {
      const heads = T.rows.map(r => r.ent ? this.byId.get(r.ent)! : null), top = T.rows[0].y0, bot = T.rows[T.rows.length - 1].y1
      const left = Math.min(-T.head - 96, ...heads.filter((n): n is GNode => !!n).map(n => T.pos.get(n.id)!.x - n.w / 2)) - 18
      const right = T.cols.length ? T.cols[T.cols.length - 1].x1 : 0
      T.rows.forEach((r, i) => {
        const n = heads[i]
        h += `<rect class="band${i % 2 ? ' alt' : ''}" x="${f1(left)}" y="${f1(r.y0 + 2)}" width="${f1(right - left)}" height="${f1(r.y1 - r.y0 - 4)}" rx="10"/>`
        if (n) h += `<rect class="stripe" x="${f1(left)}" y="${f1(r.y0 + 10)}" width="3" height="${f1(r.y1 - r.y0 - 20)}" rx="1.5" style="fill:var(--fam-${n.fam})"/>`
        else h += `<text class="cap" x="${-T.head}" y="${f1((r.y0 + r.y1) / 2 + 4)}" text-anchor="end">未关联实体</text>`
      })
      let year: string | null = null
      T.cols.forEach((c, i) => {
        const hd = heading(c.key, year); year = hd.year
        if (i) h += `<line class="colline" x1="${f1(c.x0)}" y1="${f1(top + 6)}" x2="${f1(c.x0)}" y2="${f1(bot - 6)}"/>`
        h += `<text class="tick" x="${f1(c.x0 + c.pad)}" y="${f1(top - 13)}">${esc(hd.text)}${hd.sub ? `<tspan class="sub" dx="6">${hd.sub}</tspan>` : ''}</text>`
      })
      for (const d of T.dots) h += `<circle class="tdot" cx="${f1(d.x)}" cy="${f1(d.y)}" r="3.6" style="fill:var(--fam-${this.byId.get(d.ent)!.fam})"/>`
      if (T.without) h += `<text class="cap note" x="${f1(left + 4)}" y="${f1(top - 13)}">另有 ${T.without} 个实体没有事件，见关系网</text>`
    }
    this.e.axis.innerHTML = h
  }

  /* ---------- edge geometry ---------- */
  private geom(x: Edge): string {
    const a = this.byId.get(x.s)!, b = this.byId.get(x.t)!, r = x.route
    switch (r.t) {
      case 'line': return this.line(a, b, r.off)
      case 'comb': return this.comb(a, b, r.side)
      case 'tree': return this.tree(a, b)
      case 'side': return this.side(a, b, r.side, r.d)
      case 'drop': return this.drop(b, r.x, r.y)
      case 'flow': return this.flow(a, b, r)
      default: return ''
    }
  }
  /** Leave node n: the point where the segment p→q crosses n's outline (plus the gap). */
  private exit(n: GNode, p: Pt, q: Pt): Pt {
    const r = this.radius(n) + PAD, hw = n.w / 2 + PAD, hh = n.h / 2 + PAD
    const inside = (x: number, y: number) => { const dx = Math.max(Math.abs(x - n.x) - (hw - r), 0), dy = Math.max(Math.abs(y - n.y) - (hh - r), 0); return dx * dx + dy * dy <= r * r }
    if (inside(q.x, q.y)) return q
    let lo = 0, hi = 1
    for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (inside(p.x + (q.x - p.x) * m, p.y + (q.y - p.y) * m)) lo = m; else hi = m }
    return { x: p.x + (q.x - p.x) * hi, y: p.y + (q.y - p.y) * hi }
  }
  /** Straight edge ends: vertical or horizontal when the two nodes overlap on that axis, otherwise
   *  from the part of each pill nearest the other, so edges into a node spread along its width. */
  private ends(a: GNode, b: GNode): [Pt, Pt] {
    const ra = this.radius(a), rb = this.radius(b)
    const lo = Math.max(a.x - a.w / 2 + ra, b.x - b.w / 2 + rb), hi = Math.min(a.x + a.w / 2 - ra, b.x + b.w / 2 - rb)
    if (hi - lo > 6) { const x = (lo + hi) / 2, s = b.y > a.y ? 1 : -1; return [{ x, y: a.y + s * (a.h / 2 + PAD) }, { x, y: b.y - s * (b.h / 2 + PAD) }] }
    const lo2 = Math.max(a.y - a.h / 2 + 5, b.y - b.h / 2 + 5), hi2 = Math.min(a.y + a.h / 2 - 5, b.y + b.h / 2 - 5)
    if (hi2 - lo2 > 1) { const y = (lo2 + hi2) / 2, s = b.x > a.x ? 1 : -1; return [{ x: a.x + s * (a.w / 2 + PAD), y }, { x: b.x - s * (b.w / 2 + PAD), y }] }
    const pa = { x: Math.max(a.x - a.w / 2 + ra, Math.min(a.x + a.w / 2 - ra, b.x)), y: a.y }, pb = { x: Math.max(b.x - b.w / 2 + rb, Math.min(b.x + b.w / 2 - rb, a.x)), y: b.y }
    return [this.exit(a, pa, pb), this.exit(b, pb, pa)]
  }
  private line(a: GNode, b: GNode, off: number) {
    const [p, q] = this.ends(a, b)
    if (!off) return `M${f1(p.x)},${f1(p.y)}L${f1(q.x)},${f1(q.y)}`
    const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1
    return `M${f1(p.x)},${f1(p.y)}Q${f1((p.x + q.x) / 2 - dy / d * off * 2)},${f1((p.y + q.y) / 2 + dx / d * off * 2)} ${f1(q.x)},${f1(q.y)}`
  }
  /** Entity → its event list: along to a spine, down the spine, across to the item. */
  private comb(e: GNode, i: GNode, s: 1 | -1) {
    const x0 = e.x + s * (e.w / 2 + PAD), sx = e.x + s * (e.w / 2 + LIST_GAP / 2), x1 = i.x - s * (i.w / 2 + PAD), dy = i.y - e.y
    if (Math.abs(dy) < 1.5) return `M${f1(x0)},${f1(e.y)}H${f1(x1)}`
    const r = Math.min(9, Math.abs(dy) / 2), v = Math.sign(dy)
    return `M${f1(x0)},${f1(e.y)}H${f1(sx - s * r)}Q${f1(sx)},${f1(e.y)} ${f1(sx)},${f1(e.y + v * r)}V${f1(i.y - v * r)}Q${f1(sx)},${f1(i.y)} ${f1(sx + s * r)},${f1(i.y)}H${f1(x1)}`
  }
  /** Entity → an item of the list under it: down a spine near the entity's left end, across to the item. */
  private tree(e: GNode, i: GNode) {
    const sx = e.x - e.w / 2 + 16, y0 = e.y + e.h / 2 + PAD, x1 = i.x - i.w / 2 - PAD, r = Math.max(0, Math.min(8, (i.y - y0) / 2, x1 - sx))
    return `M${f1(sx)},${f1(y0)}V${f1(i.y - r)}Q${f1(sx)},${f1(i.y)} ${f1(sx + r)},${f1(i.y)}H${f1(x1)}`
  }
  /** Arc on one side of two stacked nodes (causes within a list or a timeline column). */
  private side(a: GNode, b: GNode, s: 1 | -1, d: number) {
    const ax = a.x + s * (a.w / 2 + PAD), bx = b.x + s * (b.w / 2 + PAD), cx = (s > 0 ? Math.max(ax, bx) : Math.min(ax, bx)) + s * d
    return `M${f1(ax)},${f1(a.y)}C${f1(cx)},${f1(a.y)} ${f1(cx)},${f1(b.y)} ${f1(bx)},${f1(b.y)}`
  }
  /** Timeline: from an event card into its column's gutter and down (or up) to a subject's dot. */
  private drop(ev: GNode, dx: number, dy: number) {
    const x0 = ev.x - ev.w / 2 - PAD, v = Math.sign(dy - ev.y) || 1, r = Math.max(0, Math.min(7, Math.abs(dy - ev.y) / 2, x0 - dx))
    return `M${f1(x0)},${f1(ev.y)}H${f1(dx + r)}Q${f1(dx)},${f1(ev.y)} ${f1(dx)},${f1(ev.y + v * r)}V${f1(dy - v * 4.5)}`
  }
  /** Curve between node sides with horizontal ends (layers, reasoning path, timeline causes). */
  private flow(a: GNode, b: GNode, r: Flow) {
    const ar = a.x + a.w / 2, bl = b.x - b.w / 2, al = a.x - a.w / 2, br = b.x + b.w / 2, y1 = a.y + r.a, y2 = b.y + r.b
    if (bl - ar > 18) { const x1 = ar + PAD, x2 = bl - PAD, k = Math.max(24, (x2 - x1) * .5); return `M${f1(x1)},${f1(y1)}C${f1(x1 + k)},${f1(y1)} ${f1(x2 - k)},${f1(y2)} ${f1(x2)},${f1(y2)}` }
    if (al - br > 18) { const x1 = al - PAD, x2 = br + PAD, k = Math.max(24, (x1 - x2) * .5); return `M${f1(x1)},${f1(y1)}C${f1(x1 - k)},${f1(y1)} ${f1(x2 + k)},${f1(y2)} ${f1(x2)},${f1(y2)}` }
    return this.side(a, b, 1, 16)
  }

  /* ---------- labels ---------- */
  /** Place edge labels where they hit neither nodes nor other labels; those that only fit on top of
   *  something show only while their edge is highlighted. On the reasoning path a hop's words sit
   *  above the node it leads into, or beside where it leaves when several hops meet at one node. */
  private placeLabels() {
    const rects: Rect[] = []
    for (const n of this.nodes) if (this.shown.has(n.id)) rects.push({ x0: n.x - n.w / 2 - 2, y0: n.y - n.h / 2 - 2, x1: n.x + n.w / 2 + 2, y1: n.y + n.h / 2 + 2 })
    const hit = (r: Rect) => rects.some(q => r.x0 < q.x1 && r.x1 > q.x0 && r.y0 < q.y1 && r.y1 > q.y0)
    const L = this.allEdges().filter(x => x.text && !x.el.classList.contains('na') && x.route.t !== 'comb' && x.route.t !== 'tree' && x.route.t !== 'drop')
    const ins = new Map<string, number>(), outs = new Map<string, number>()
    for (const x of L) if (x.route.t === 'flow') { ins.set(x.t, (ins.get(x.t) ?? 0) + 1); outs.set(x.s, (outs.get(x.s) ?? 0) + 1) }
    const pri = (x: Edge) => this.path?.edges.has(x) ? 0 : x.el.classList.contains('evrel') ? 2 : 1
    L.sort((a, b) => pri(a) - pri(b) || a.lw - b.lw)
    for (const x of L) {
      const cands: Pt[] = [], r = x.route
      if (r.t === 'flow' && this.path) {
        const a = this.byId.get(x.s)!, b = this.byId.get(x.t)!
        if (ins.get(x.t) === 1) cands.push({ x: b.x - b.w / 2 + x.lw / 2 + 2, y: b.y - b.h / 2 - 11 })
        if (outs.get(x.s) === 1) { const fwd = b.x > a.x, up = b.y + r.b < a.y + r.a; cands.push({ x: fwd ? a.x + a.w / 2 + PAD + 8 + x.lw / 2 : a.x - a.w / 2 - PAD - 8 - x.lw / 2, y: a.y + r.a + (up ? 11 : -11) }) }
      }
      const len = x.pathEl.getTotalLength()
      for (const t of [.5, .4, .6, .3, .7, .2, .8]) { const p = x.pathEl.getPointAtLength(len * t); cands.push({ x: p.x, y: p.y }) }
      let best: Pt | null = null
      for (const p of cands) { const q = { x0: p.x - x.lw / 2 - 4, y0: p.y - 9, x1: p.x + x.lw / 2 + 4, y1: p.y + 7 }; if (!hit(q)) { best = p; rects.push(q); break } }
      const p = best ?? cands[0]
      x.lblEl.setAttribute('x', f1(p.x)); x.lblEl.setAttribute('y', f1(p.y + 3.8))
      x.el.classList.toggle('lv', !!best)
    }
    this.placeHot()
  }
  /** An emphasis shows the labels of all the item's edges, also those that found no free spot at rest (above): those
   *  move to the first spot clear of the lifted nodes and of each other, along the edge and then stepping off it to
   *  either side (below or right first: the hover card sits above the node), avoiding the faded nodes too when it can.
   *  At rest they are hidden again, and the next placeLabels or emphasis places them anew. */
  private placeHot() {
    if (this.anim || !this.hot.length) return
    const box = (n: GNode): Rect => ({ x0: n.x - n.w / 2 - 2, y0: n.y - n.h / 2 - 2, x1: n.x + n.w / 2 + 2, y1: n.y + n.h / 2 + 2 })
    const meets = (r: Rect, rs: Rect[]) => rs.some(q => r.x0 < q.x1 && r.x1 > q.x0 && r.y0 < q.y1 && r.y1 > q.y0)
    const lit: Rect[] = [], faded: Rect[] = []
    for (const n of this.nodes) if (this.shown.has(n.id)) (this.litIds.has(n.id) ? lit : faded).push(box(n))
    const L = this.hot.filter(x => x.text && !x.el.classList.contains('na'))
    // labels that fit at rest stay where they are
    for (const x of L) if (x.el.classList.contains('lv')) { const p = { x: +x.lblEl.getAttribute('x')!, y: +x.lblEl.getAttribute('y')! - 3.8 }; lit.push({ x0: p.x - x.lw / 2 - 4, y0: p.y - 9, x1: p.x + x.lw / 2 + 4, y1: p.y + 7 }) }
    for (const x of L.filter(x => !x.el.classList.contains('lv')).sort((a, b) => a.lw - b.lw)) {
      const len = x.pathEl.getTotalLength(), cands: Pt[] = []
      const along = [.5, .4, .6, .3, .7, .2, .8].map(t => {
        const p = x.pathEl.getPointAtLength(len * t), a = x.pathEl.getPointAtLength(Math.max(0, len * t - 2)), b = x.pathEl.getPointAtLength(Math.min(len, len * t + 2))
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, s = dx < 0 || (dx === 0 && dy > 0) ? -1 : 1
        return { p, nx: -dy / d * s, ny: dx / d * s } // the normal pointing down (or right, on a vertical stretch)
      })
      // one step is the label's half-extent along the normal plus a little: the first step clears the line
      for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4]) for (const { p, nx, ny } of along) {
        const e = Math.abs(nx) * (x.lw / 2 + 4) + Math.abs(ny) * 8 + 3
        cands.push({ x: p.x + nx * e * k, y: p.y + ny * e * k })
      }
      const rect = (p: Pt): Rect => ({ x0: p.x - x.lw / 2 - 4, y0: p.y - 9, x1: p.x + x.lw / 2 + 4, y1: p.y + 7 })
      const p = cands.find(c => !meets(rect(c), lit) && !meets(rect(c), faded)) ?? cands.find(c => !meets(rect(c), lit))
      if (!p) continue
      lit.push(rect(p)); x.lblEl.setAttribute('x', f1(p.x)); x.lblEl.setAttribute('y', f1(p.y + 3.8))
    }
  }

  /* ---------- camera ---------- */
  /** The stage's and overlays' boxes, read at the start of setData before it writes the drawing: read after, each
   *  forced a layout of the whole new drawing. */
  private snap: { rect: DOMRect; obs: Rect[] } | null = null
  private rect() { return this.snap?.rect ?? this.e.stage.getBoundingClientRect() }
  private applyCam() {
    const c = this.cam
    this.e.cam.setAttribute('transform', `translate(${c.x.toFixed(2)},${c.y.toFixed(2)}) scale(${c.k.toFixed(4)})`)
    this.e.svg.classList.toggle('lod', c.k >= .72); this.miniVP(); this.h.onZoom(c.k)
  }
  private loop() {
    if (this.raf) return
    let last = performance.now()
    const step = (now: number) => {
      let moving = false; const k0 = this.cam.k, dt = Math.min(100, Math.max(0, now - last)); last = now
      if (this.vel) { this.cam.x += this.vel.x; this.cam.y += this.vel.y; this.vel.x *= .9; this.vel.y *= .9; if (Math.abs(this.vel.x) + Math.abs(this.vel.y) < .25) this.vel = null; else moving = true }
      if (this.goal) {
        // the camera closes on its goal by elapsed time (time constant CAM_EASE), not by a share per frame: frames
        // made slow by a hover during the ease made it last 0.5–0.9 s after the wheel stopped, every frame a rescale
        const g = this.goal, f = 1 - Math.exp(-dt / CAM_EASE); this.cam.x += (g.x - this.cam.x) * f; this.cam.y += (g.y - this.cam.y) * f; this.cam.k += (g.k - this.cam.k) * f
        if (Math.abs(g.x - this.cam.x) + Math.abs(g.y - this.cam.y) < .4 && Math.abs(g.k - this.cam.k) < .001) { this.cam = { ...g }; this.goal = null } else moving = true
      }
      this.applyCam(); this.raf = moving ? requestAnimationFrame(step) : 0
      // while the scale changes the stage drops what repaints every frame (graph.css); it comes back at rest
      if (this.cam.k !== k0) this.e.stage.classList.add('zooming')
      if (!moving) this.e.stage.classList.remove('zooming')
    }
    this.raf = requestAnimationFrame(step)
  }
  private camTo(goal: typeof this.cam, instant?: boolean) { this.vel = null; if (instant || reduce()) { this.goal = null; this.cam = { ...goal }; this.applyCam() } else { this.goal = goal; this.loop() } }
  private boundsOf(pos: Pos | Map<string, Pt>): Rect | null {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
    for (const [id, p] of pos) { const n = this.byId.get(id)!; x0 = Math.min(x0, p.x - n.w / 2); x1 = Math.max(x1, p.x + n.w / 2); y0 = Math.min(y0, p.y - n.h / 2); y1 = Math.max(y1, p.y + n.h / 2) }
    if (x0 === Infinity) return null
    for (const c of this.captions) y0 = Math.min(y0, c.y - 14)
    if (this.tl && !this.path) { y0 -= 34; x0 -= 24 }
    return { x0, x1, y0, y1 }
  }
  private current() { return new Map([...this.shown].map(id => { const n = this.byId.get(id)!; return [id, { x: n.x, y: n.y }] as [string, Pt] })) }
  /** Room for the picture in the network arrangement: stage size less margins and inspector, zoom cap. */
  private room() { const r = this.rect(); return { w: Math.max(200, r.width - this.panel() - 144), h: Math.max(200, r.height - 140), k: 1.2 } }
  /** The floating legend and minimap, in stage coordinates, with a margin. */
  private obstacles(): Rect[] {
    if (this.snap) return this.snap.obs
    const s = this.rect()
    return [...this.e.stage.querySelectorAll('.glegend, .gcorner')].map(el => { const r = el.getBoundingClientRect(); return { x0: r.left - s.left - 12, y0: r.top - s.top - 12, x1: r.right - s.left + 12, y1: r.bottom - s.top + 12 } })
  }
  private blocked(c: { k: number; x: number; y: number }, pos: Map<string, Pt>, obs: Rect[]) {
    for (const [id, p] of pos) {
      const n = this.byId.get(id)!, x0 = c.x + (p.x - n.w / 2) * c.k, x1 = c.x + (p.x + n.w / 2) * c.k, y0 = c.y + (p.y - n.h / 2) * c.k, y1 = c.y + (p.y + n.h / 2) * c.k
      if (obs.some(o => x0 < o.x1 && x1 > o.x0 && y0 < o.y1 && y1 > o.y0)) return true
    }
    return false
  }
  /** Fit bounds into the stage. With node positions given, zoom out a little until no node sits
   *  under the legend or the minimap (a timeline moves right of the legend instead). */
  private fitTo(b: Rect | null, instant?: boolean, maxK?: number, pos?: Map<string, Pt>) {
    if (!b) return
    const r = this.rect(), padX = 72, padT = this.path ? 150 : 84, padB = 56, w = r.width - this.panel() - padX * 2, h = r.height - padT - padB
    const time = !!this.tl && !this.path, bw = Math.max(1, b.x1 - b.x0), bh = Math.max(1, b.y1 - b.y0), obs = pos ? this.obstacles() : []
    if (time) { // timelines read left to right: fit the height, start at the left edge
      const k = Math.max(.55, Math.min(maxK ?? 1, h / bh)), y = bh * k <= h ? padT + h / 2 - (b.y0 + b.y1) / 2 * k : padT - b.y0 * k
      let x = bw * k <= w ? padX + w / 2 - (b.x0 + b.x1) / 2 * k : padX - b.x0 * k
      const legend = obs.filter(o => o.x1 < r.width / 2)
      if (pos && legend.length && this.blocked({ k, x, y }, pos, legend)) x = Math.max(x, Math.max(...legend.map(o => o.x1)) - b.x0 * k)
      this.camTo({ k, x, y }, instant); return
    }
    let k = Math.max(.25, Math.min(maxK ?? (this.path ? 1.15 : 1.2), w / bw, h / bh)), c = { k, x: 0, y: 0 }
    for (let i = 0; i < 16; i++) {
      c = { k, x: padX + w / 2 - (b.x0 + b.x1) / 2 * k, y: padT + h / 2 - (b.y0 + b.y1) / 2 * k }
      if (!pos || k <= .25 || !this.blocked(c, pos, obs)) break
      k = Math.max(.25, k * .94)
    }
    this.camTo(c, instant)
  }
  fit(instant?: boolean) { const pos = this.current(); this.fitTo(this.boundsOf(pos), instant, undefined, pos) }
  zoomBy(f: number) { const r = this.rect(), base = this.goal ?? this.cam, k = Math.max(.25, Math.min(3, base.k * f)), mx = r.width / 2, my = r.height / 2; this.camTo({ k, x: mx - (mx - base.x) / base.k * k, y: my - (my - base.y) / base.k * k }) }
  private onWheel(ev: WheelEvent) {
    ev.preventDefault(); const r = this.rect(), mx = ev.clientX - r.left, my = ev.clientY - r.top, base = this.goal ?? this.cam
    const k = Math.max(.25, Math.min(3, base.k * Math.exp(-ev.deltaY * (ev.ctrlKey ? .01 : .0017))))
    this.goal = { k, x: mx - (mx - base.x) / base.k * k, y: my - (my - base.y) / base.k * k }; this.vel = null; this.loop()
  }
  private toWorld(cx: number, cy: number): [number, number] { const r = this.rect(); return [(cx - r.left - this.cam.x) / this.cam.k, (cy - r.top - this.cam.y) / this.cam.k] }
  screenOf(id: string): { x: number; y: number } | null { const n = this.byId.get(id); return n ? { x: this.cam.x + n.x * this.cam.k, y: this.cam.y + (n.y - n.h / 2) * this.cam.k } : null }

  /* ---------- pointer ---------- */
  private onDown(ev: PointerEvent) {
    if (ev.button !== 0 || (ev.target as Element).closest('.gbar,.glegend,.gcorner,.insp,.gpath')) return
    const nodeEl = (ev.target as Element).closest('.gn') as SVGGElement | null
    const node = nodeEl ? this.byId.get(nodeEl.dataset.id!) : undefined
    // dragging an entity in the network carries its event list along
    const members = node ? [node, ...(!this.path && this.layout === 'net' ? this.nodes.filter(n => this.ownerOf.get(n.id) === node.id) : [])] : []
    const [wx, wy] = this.toWorld(ev.clientX, ev.clientY)
    this.drag = { x: ev.clientX, y: ev.clientY, lx: ev.clientX, ly: ev.clientY, lt: performance.now(), moved: false, group: members.map(n => ({ n, ox: n.x - wx, oy: n.y - wy })), vx: 0, vy: 0 }
    this.goal = null; this.vel = null
  }
  private onMove(ev: PointerEvent) {
    const d = this.drag; if (!d) return
    if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 4) {
      d.moved = true; cancelAnimationFrame(this.anim)
      if (d.group.length) { d.group[0].n.el.classList.add('dragging'); this.e.svg.classList.add('moving') } else this.e.svg.classList.add('panning')
      this.hover(null)
    }
    if (!d.moved) return
    const now = performance.now(), dt = Math.max(1, now - d.lt), dx = ev.clientX - d.lx, dy = ev.clientY - d.ly
    if (d.group.length) { const [wx, wy] = this.toWorld(ev.clientX, ev.clientY); for (const g of d.group) { g.n.x = wx + g.ox; g.n.y = wy + g.oy } this.place() }
    else { this.cam.x += dx; this.cam.y += dy; this.applyCam(); d.vx = dx / dt * 16; d.vy = dy / dt * 16 }
    d.lx = ev.clientX; d.ly = ev.clientY; d.lt = now
  }
  private onUp() {
    const d = this.drag; if (!d) return; this.drag = null
    this.e.svg.classList.remove('panning'); d.group[0]?.n.el.classList.remove('dragging')
    if (!d.moved) { if (d.group.length) this.select(d.group[0].n.id); else if (!this.path) this.clearSelection(); return }
    if (d.group.length) { this.e.svg.classList.remove('moving'); this.placeLabels(); this.minimap() }
    else if (performance.now() - d.lt < 60 && !reduce()) { this.vel = { x: Math.max(-40, Math.min(40, d.vx)), y: Math.max(-40, Math.min(40, d.vy)) }; this.loop() }
  }

  /* ---------- hover & selection ---------- */
  neighbors(id: string) {
    const s = new Set([id])
    for (const x of this.allEdges()) { if (!this.shown.has(x.s) || !this.shown.has(x.t)) continue; if (x.s === id) s.add(x.t); if (x.t === id) s.add(x.s) }
    return s
  }
  /** Emphasis dims the whole drawing at once (one opacity on the base layer, svg.focus) and lifts the item, its
   *  neighbours and the edges between them into the layer above, so a hover touches only those few elements. Dimming
   *  each node and edge restyled and faded all of them on every hover: frames of ~50 ms when sweeping the pointer
   *  across a set-A graph with events shown. */
  private emphasize(id: string | null) {
    clearTimeout(this.unlift)
    for (const x of this.hot) { x.el.classList.remove('hot'); this.setMarker(x) }
    this.hot = []
    const on = !!id && !this.path && this.shown.has(id)
    this.e.svg.classList.toggle('focus', on)
    // the base layer fades back in: the lifted elements stay above it until it has, or they would dip with it
    if (!on) { if (this.lifted.length) this.unlift = window.setTimeout(() => this.unliftAll(), 320); return }
    this.unliftAll()
    const lift = (el: Element, from: Element, to: Element) => { this.lifted.push({ el, from, next: el.nextSibling }); to.appendChild(el) }
    for (const x of this.edges) if (x.s === id || x.t === id) {
      x.el.classList.add('hot'); this.setMarker(x); this.hot.push(x)
      if (!x.el.classList.contains('na')) lift(x.el, this.e.edges, this.e.litE)
    }
    const nb = this.neighbors(id!)
    for (const n of this.nodes) if (nb.has(n.id)) lift(n.el, this.e.nodes, this.e.litN)
    this.litIds = nb; this.placeHot()
  }
  /** Lifted elements back to their old places, in reverse order (each goes before the sibling it had). */
  private unliftAll() {
    for (let i = this.lifted.length - 1; i >= 0; i--) { const l = this.lifted[i]; l.from.insertBefore(l.el, l.next?.parentNode === l.from ? l.next : null) }
    this.lifted = []
  }
  private hover(id: string | null) {
    if (this.drag?.moved) return
    // a node lifted from under the pointer is entered again on the next move: nothing to change
    if (id === this.hovered) return
    this.hovered = id
    if (!this.sel) this.emphasize(id)
    const p = id ? this.screenOf(id) : null
    this.h.onHover(id, p?.x ?? 0, p?.y ?? 0)
  }
  select(id: string, center?: boolean) {
    const n = this.byId.get(id); if (!n) return
    if (this.path) { this.exitPath(); this.h.onPathEnd() }
    let at: Pt = n
    if (!this.shown.has(id)) { // a hidden family, or an entity without events in the timeline
      if (!this.famOn[n.fam]) { this.famOn[n.fam] = true; this.h.onFamilies({ ...this.famOn }) }
      if (this.layout === 'time' && n.fam !== 'event') { this.layout = 'net'; this.h.onLayout('net') }
      at = this.relayout().get(id) ?? n
    }
    this.sel = id; this.nodes.forEach(x => x.el.classList.toggle('sel', x.id === id)); this.emphasize(id); this.h.onSelect(id)
    if (center) { const r = this.rect(), k = Math.max(this.cam.k, 1.05); this.camTo({ k, x: (r.width - this.panel()) / 2 - at.x * k, y: r.height / 2 - at.y * k }) }
    else this.reveal(n, at)
  }
  /** Pan the least distance that brings a node clear of the inspector panel (and of the stage's left edge). */
  private reveal(n: GNode, at: Pt) {
    const r = this.rect(), c = this.goal ?? this.cam, m = 24, right = r.width - this.panel() - m
    const x0 = c.x + (at.x - n.w / 2) * c.k, x1 = c.x + (at.x + n.w / 2) * c.k
    const dx = x1 > right ? Math.max(right - x1, m - x0) : x0 < m ? m - x0 : 0
    if (Math.abs(dx) > .5) this.camTo({ ...c, x: c.x + dx })
  }
  clearSelection() { this.sel = null; this.nodes.forEach(x => x.el.classList.remove('sel')); this.emphasize(null); this.h.onSelect(null) }

  /* ---------- path (a cause chain sent from the 检索 page) ---------- */
  /** Show only the path's hops, laid out left to right, with each hop's own label. */
  showPath(hops: PathHop[]) {
    this.clearPath(); this.clearSelection()
    const usable = hops.filter(h => this.byId.has(h.nodes[0]) && this.byId.has(h.nodes[1]))
    if (!usable.length) return 0
    const p: NonNullable<GraphEngine['path']> = { hops: [], virtual: [], ids: new Set(usable.flatMap(h => h.nodes)), edges: new Set() }
    for (const h of usable) {
      let x = !h.gap ? this.edges.find(y => !p.edges.has(y) && ((y.s === h.nodes[0] && y.t === h.nodes[1]) || (y.s === h.nodes[1] && y.t === h.nodes[0]))) : undefined
      if (x) this.setText(x, h.label)
      else { x = this.makeEdge({ id: 'V' + p.virtual.length, s: h.nodes[0], t: h.nodes[1], label: h.gap ? '缺口 · ' + h.label : h.label, status: 'virtual', dir: !h.gap, kind: 'rel', virtual: true, gap: h.gap }); p.virtual.push(x) }
      x.el.classList.add(h.gap ? 'gapedge' : 'path'); p.edges.add(x); p.hops.push({ ...h, edge: x })
    }
    this.path = p
    this.nodes.forEach(n => n.el.classList.toggle('path', p.ids.has(n.id)))
    this.relayout()
    return usable.length
  }
  focusHop(i: number) {
    const p = this.path; if (!p || i < 0 || i >= p.hops.length) return
    const h = p.hops[i]
    this.nodes.forEach(n => n.el.classList.toggle('pathcur', h.nodes.includes(n.id)))
    p.hops.forEach((x, j) => x.edge.el.classList.toggle('hot', j === i))
    const pos = new Map(h.nodes.map(id => [id, this.byId.get(id)! as Pt])), b = this.boundsOf(pos)
    if (b) { b.y0 -= 50; b.y1 += 50; b.x0 -= 40; b.x1 += 40; this.fitTo(b, false, 1.3, pos) }
  }
  /** Leave the path and return to the current arrangement. */
  exitPath() { if (this.clearPath()) this.relayout() }
  private clearPath() {
    const p = this.path; if (!p) return false
    p.virtual.forEach(x => x.el.remove())
    for (const x of this.edges) { x.el.classList.remove('path', 'gapedge', 'hot'); if (p.edges.has(x)) this.setText(x, x.kind === 'part' ? '' : x.label + (x.dirUnknown ? ' · 方向未确认' : '')) }
    this.nodes.forEach(n => n.el.classList.remove('path', 'pathcur'))
    this.path = null
    return true
  }

  /* ---------- minimap ---------- */
  minimap() {
    const b = this.boundsOf(this.current()); if (!b) { this.e.mini.innerHTML = ''; return }
    const W = 176, H = 116, pad = 10, s = Math.min((W - pad * 2) / Math.max(1, b.x1 - b.x0), (H - pad * 2) / Math.max(1, b.y1 - b.y0))
    const ox = (W - (b.x1 - b.x0) * s) / 2 - b.x0 * s, oy = (H - (b.y1 - b.y0) * s) / 2 - b.y0 * s
    this.mm = { s, ox, oy }
    const ns = this.nodes.filter(n => this.shown.has(n.id))
    this.e.mini.innerHTML = this.allEdges().filter(x => !x.el.classList.contains('na')).map(x => { const a = this.byId.get(x.s)!, c = this.byId.get(x.t)!; return `<line x1="${f1(a.x * s + ox)}" y1="${f1(a.y * s + oy)}" x2="${f1(c.x * s + ox)}" y2="${f1(c.y * s + oy)}" style="stroke:var(--line-2);stroke-width:1"/>` }).join('') +
      ns.map(n => `<rect x="${f1((n.x - n.w / 2) * s + ox)}" y="${f1((n.y - n.h / 2) * s + oy)}" width="${f1(Math.max(3, n.w * s))}" height="${f1(Math.max(2, n.h * s))}" rx="1.5" style="fill:var(--fam-${n.fam});opacity:.75"/>`).join('') + '<rect class="vp" id="mmvp"/>'
    this.miniVP()
  }
  private miniVP() {
    const vp = this.e.mini.querySelector('#mmvp'), m = this.mm; if (!vp || !m) return
    const r = this.rect(), x0 = -this.cam.x / this.cam.k, y0 = -this.cam.y / this.cam.k
    vp.setAttribute('x', String(x0 * m.s + m.ox)); vp.setAttribute('y', String(y0 * m.s + m.oy)); vp.setAttribute('width', String(r.width / this.cam.k * m.s)); vp.setAttribute('height', String(r.height / this.cam.k * m.s)); vp.setAttribute('rx', '3')
  }
  private miniJump(ev: PointerEvent, instant: boolean) {
    const m = this.mm; if (!m) return
    const rr = this.e.mini.getBoundingClientRect(), r = this.rect(), wx = (ev.clientX - rr.left - m.ox) / m.s, wy = (ev.clientY - rr.top - m.oy) / m.s
    this.camTo({ k: this.cam.k, x: r.width / 2 - wx * this.cam.k, y: r.height / 2 - wy * this.cam.k }, instant)
  }
}
