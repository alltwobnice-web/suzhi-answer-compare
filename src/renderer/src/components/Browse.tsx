// 检索 page (replaces 问答 from 0.2.0): search the graph JSON by name, alias, identifier or event, browse
// cards, and open any line's evidence in the reader, with a thread to the highlighted place. The app no
// longer runs the query engine; it shows what the graph JSON contains and where each piece comes from.
import { Fragment, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './Icons'
import { useApp } from '../state/store'
import { Reader, toCite } from './Reader'
import { LegendButton, hasStates } from './StateLegend'
import { EnvCtx, CardView, cardText, cardLabel, cardOrigin, type Env, type ReaderCtx } from './BrowseCards'
import { evidenceMap } from '../lib/data'
import { famVar, typeInfo } from '../lib/ui'
import { context, buildIndex, search, kindOf, eventCard, causeHops, when, ST_KIND, type Ctx, type Hit, type Index, type Kind } from '../lib/browse'
import type { Evidence } from '../lib/model'

const KIND_LABEL: Record<Kind, string> = { entity: '对象', identifier: '编号', event: '事件', statement: '说法' }
const KINDS: Kind[] = ['entity', 'identifier', 'event', 'statement']
/** Sheet scroll per history step, so going back lands where you were. Kept while the app runs. */
const scrolls = new Map<string, number>()

function asHit(c: Ctx, id: string): Hit | null {
  const k = kindOf(c, id)
  if (k === 'entity') { const e = c.ent.get(id)!; return { kind: k, id, title: e.name, type: e.type, sub: `${e.type_label} · 提及 ${e.mention_count} 次`, score: 0 } }
  if (k === 'event') { const v = c.evt.get(id)!; return { kind: k, id, title: v.title, type: 'event', sub: [when(v).label, v.type_label].filter(Boolean).join(' · '), score: 0 } }
  if (k === 'statement') { const s = c.st.get(id)!; return { kind: k, id, title: s.text, type: 'statement', sub: ST_KIND[s.kind] ?? s.kind, score: 0 } }
  if (k === 'identifier') { const i = c.idf.get(id)!; return { kind: k, id, title: i.value, type: 'identifier', sub: i.status === 'reused' ? '编号 · 同号多用' : '编号', score: 0 } }
  return null
}

function HitIcon({ h, c }: { h: Hit; c: Ctx }) {
  if (h.kind === 'entity') { const t = c.ent.get(h.id)?.type ?? 'other'; return <span className="hit-i" style={{ ['--c' as string]: famVar(t) }}><Icon id={typeInfo(t).icon} /></span> }
  return <span className={'hit-i ' + h.kind}><Icon id={h.kind === 'event' ? 'i-event' : h.kind === 'identifier' ? 'i-hash' : 'i-ask'} /></span>
}

/** The query's first word, set in bold where it occurs in a title. */
function Marked({ text, q }: { text: string; q: string }) {
  const t = q.trim().split(/\s+/)[0], i = t ? text.toLowerCase().indexOf(t.toLowerCase()) : -1
  return i < 0 ? <>{text}</> : <>{text.slice(0, i)}<b>{text.slice(i, i + t.length)}</b>{text.slice(i + t.length)}</>
}

function Rail({ c, ix, cur, onOpen }: { c: Ctx; ix: Index; cur: string | null; onOpen(id: string): void }) {
  const { browse, setBrowse } = useApp()
  const q = useDeferredValue(browse.query)
  const groups = useMemo(() => { const hits = q.trim() ? search(ix, q, 60) : []; return KINDS.map(k => ({ k, items: hits.filter(h => h.kind === k) })).filter(x => x.items.length) }, [ix, q])
  const flat = useMemo(() => groups.flatMap(x => x.items), [groups])
  const [sel, setSel] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => setSel(0), [q])
  useEffect(() => { list.current?.querySelector('.hit.sel')?.scrollIntoView({ block: 'nearest' }) }, [sel])
  const recent = useMemo(() => [...new Set(browse.hist.slice(0, browse.pos + 1).filter((x): x is string => !!x).reverse())].map(id => asHit(c, id)).filter((h): h is Hit => !!h).slice(0, 6), [browse.hist, browse.pos, c])
  // Directory: every object, grouped by type (largest group first), most mentioned first within a group.
  const byType = useMemo(() => {
    const m = new Map<string, Hit[]>()
    for (const e of [...c.g.entities].sort((a, b) => b.mention_count - a.mention_count)) { const t = e.type_label || typeInfo(e.type).label; m.set(t, [...(m.get(t) ?? []), asHit(c, e.id)!]) }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length)
  }, [c])
  const [unfold, setUnfold] = useState<Record<string, boolean>>({})
  // Hover only highlights. The keyboard choice (what Enter opens) moves with the arrow keys alone: results
  // re-rendering under a resting pointer must not change it.
  const row = (h: Hit, i: number, mark = false) => (
    <button key={h.kind + h.id} className={'hit' + (i === sel && mark ? ' sel' : '') + (h.id === cur ? ' on' : '')} onClick={() => onOpen(h.id)}>
      <HitIcon h={h} c={c} />
      <span className="hit-m"><span className={'hit-t' + (h.kind === 'statement' ? ' long' : '')}>{mark ? <Marked text={h.title} q={q} /> : h.title}</span>
        <span className="hit-s">{h.sub}{h.via && h.via !== h.title && <> · 匹配「{h.via}」</>}</span></span>
    </button>)
  return (
    <aside className="brail">
      <label className="bq">
        <Icon id="i-search" />
        <input id="bq" value={browse.query} placeholder="名称、别名、编号或事件" autoComplete="off" spellCheck={false} onChange={e => setBrowse({ query: e.target.value })}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!flat.length) return; e.preventDefault(); setSel((sel + (e.key === 'ArrowDown' ? 1 : flat.length - 1)) % flat.length) }
            else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { const h = flat[sel]; if (h) onOpen(h.id) }
            else if (e.key === 'Escape') { if (browse.query) setBrowse({ query: '' }); else e.currentTarget.blur() }
          }} />
        {browse.query ? <button className="bq-x" title="清除" onClick={() => setBrowse({ query: '' })}><Icon id="i-x" /></button> : <kbd>/</kbd>}
      </label>
      <div className="bres scroll" ref={list}>
        {q.trim()
          ? flat.length
            ? groups.map(gp => <div key={gp.k} className="bgrp"><div className="bgrp-h">{KIND_LABEL[gp.k]}<span className="n num">{gp.items.length}</span></div>{gp.items.map(h => row(h, flat.indexOf(h), true))}</div>)
            : <p className="bnone">没有找到“{q.trim()}”。<br />检索范围：对象的名称与别名、编号、属性值、事件标题与日期、说法原文。图谱中没有的名称不会被猜测补全。</p>
          : <>
            {recent.length > 0 && <div className="bgrp"><div className="bgrp-h">最近查看</div>{recent.map((h, i) => row(h, i))}</div>}
            <div className="bdir-h">目录 · 全部 {c.g.entities.length} 个对象</div>
            {byType.map(([t, hs]) => <div key={t} className="bgrp">
              <div className="bgrp-h">{t}<span className="n num">{hs.length}</span></div>
              {(unfold[t] ? hs : hs.slice(0, 6)).map((h, i) => row(h, i))}
              {hs.length > 6 && <button className="bmore" onClick={() => setUnfold({ ...unfold, [t]: !unfold[t] })}>{unfold[t] ? '收起' : `显示全部 ${hs.length} 个`}</button>}
            </div>)}
          </>}
      </div>
      <div className="brail-f">只读取当前运行的图谱 JSON，不调用查询脚本，也不推断答案。</div>
    </aside>
  )
}

export function Browse() {
  const { project, run, browse, setBrowse, openCard, toast, showPath, showInGraph, notes, notesOpen, showNotes } = useApp()
  const g = run?.graph
  const c = useMemo(() => (g ? context(g) : null), [g])
  const ix = useMemo(() => (c ? buildIndex(c) : null), [c])
  const reg = useMemo(() => (g ? evidenceMap(g) : new Map<string, Evidence>()), [g])
  const states = useMemo(() => !!g && hasStates(g), [g])
  const [active, setActive] = useState<string | null>(null)
  const [rctx, setRctx] = useState<ReaderCtx | null>(null) // the line the open chip belongs to, when it carries states
  const [readerW, setReaderW] = useState(() => { try { return +(localStorage.getItem('suzhi.readerW') ?? 500) } catch { return 500 } })
  const root = useRef<HTMLDivElement>(null), scroller = useRef<HTMLDivElement>(null), anim = useRef(false), until = useRef(0), width = useRef(readerW)
  const cur = browse.hist[browse.pos] ?? null, ev = browse.evidence
  const cite = ev ? toCite(ev, reg.get(ev)) : null
  const scrollKey = `${run?.record.id}:${browse.pos}:${cur}`
  const hops = useMemo(() => { const card = c && cur && kindOf(c, cur) === 'event' ? eventCard(c, cur) : null; return card ? causeHops(card) : [] }, [c, cur])

  /* ---- evidence thread: from the clicked chip to the highlighted place in the reader ---- */
  const draw = useCallback(() => {
    const r = root.current; if (!r) return
    const svg = r.querySelector<SVGSVGElement>('.threads')!, src = r.querySelector<HTMLElement>('.bsheet .active'), tgt = r.querySelector<HTMLElement>('#rdBody .hl-target')
    const sheet = r.querySelector<HTMLElement>('.bsheet-scroll'), body = r.querySelector<HTMLElement>('#rdBody')
    if (!src || !tgt || !sheet || !body) { svg.style.opacity = '0'; return }
    const box = r.getBoundingClientRect(), a = src.getBoundingClientRect(), b = tgt.getBoundingClientRect(), sr = sheet.getBoundingClientRect(), rr = body.getBoundingClientRect()
    const vis = a.bottom > sr.top + 6 && a.top < sr.bottom - 6 && b.bottom > rr.top + 4 && b.top < rr.bottom - 4
    const cl = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
    const x1 = Math.min(a.right, sr.right - 8) - box.left, y1 = cl(a.top + Math.min(a.height / 2, 22), sr.top + 10, sr.bottom - 10) - box.top
    const x2 = rr.left - box.left + 14, y2 = cl(b.top + Math.min(b.height / 2, 16), rr.top + 10, rr.bottom - 10) - box.top
    const x3 = Math.max(x2, Math.min(b.left, rr.right - 24) - box.left - 2), dx = Math.max(36, (x2 - x1) * .55)
    const d = `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2} L${x3},${y2}`
    svg.querySelectorAll('path').forEach(p => p.setAttribute('d', d))
    const [ca, cb] = svg.querySelectorAll('circle'); ca.setAttribute('cx', String(x1)); ca.setAttribute('cy', String(y1)); cb.setAttribute('cx', String(x3)); cb.setAttribute('cy', String(y2))
    svg.style.opacity = vis ? '1' : '.22'
    if (anim.current && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      anim.current = false
      const p = svg.querySelector<SVGPathElement>('path:not(.halo)')!, len = p.getTotalLength()
      svg.querySelectorAll('path').forEach(el => el.animate([{ strokeDasharray: `${len} ${len}`, strokeDashoffset: len }, { strokeDasharray: `${len} ${len}`, strokeDashoffset: 0 }], { duration: 700, easing: 'cubic-bezier(.65,0,.35,1)' }))
      cb.animate([{ opacity: 0 }, { opacity: 0, offset: .8 }, { opacity: 1 }], { duration: 760 })
    }
  }, [])
  const track = useCallback((ms: number) => { until.current = performance.now() + ms; const loop = () => { draw(); if (performance.now() < until.current) requestAnimationFrame(loop) }; requestAnimationFrame(loop) }, [draw])
  useEffect(() => {
    const r = root.current; if (!r) return
    const f = () => draw(); r.addEventListener('scroll', f, true); addEventListener('resize', f)
    return () => { r.removeEventListener('scroll', f, true); removeEventListener('resize', f) }
  }, [draw, g])
  useEffect(() => { track(900) }, [cur, ev, track])
  // The reader fills in when its document has loaded: redraw then too.
  useEffect(() => {
    const body = root.current?.querySelector('#rdBody'); if (!body) return
    const mo = new MutationObserver(() => track(400)); mo.observe(body, { childList: true, subtree: true })
    return () => mo.disconnect()
  }, [ev, track])

  // Evidence sent from another page (the graph inspector) that this graph does not have.
  useEffect(() => { if (ev && !reg.has(ev)) { toast('图谱中没有这条证据的记录', 'i-alert'); setBrowse({ evidence: null }) } }, [ev, reg, toast, setBrowse])
  useLayoutEffect(() => { const el = scroller.current; if (el) el.scrollTop = scrolls.get(scrollKey) ?? 0 }, [scrollKey])

  const open = useCallback((x: string, key: string, ctx?: ReaderCtx) => {
    if (!reg.has(x)) { toast('图谱中没有这条证据的记录', 'i-alert'); return }
    setBrowse({ evidence: x }); setActive(key); setRctx(ctx ?? null); anim.current = true; track(1100)
  }, [reg, toast, setBrowse, track])
  const go = useCallback((id: string | null) => { openCard(id); setActive(null) }, [openCard])
  const step = useCallback((d: number) => { const p = browse.pos + d; if (p >= 0 && p < browse.hist.length) { setBrowse({ pos: p, evidence: null }); setActive(null) } }, [browse.pos, browse.hist.length, setBrowse])
  const closeReader = useCallback(() => { setBrowse({ evidence: null }); setActive(null); setRctx(null) }, [setBrowse])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1); return }
      if ((e.target as HTMLElement).closest('input,textarea')) return
      if (e.key === '/') { e.preventDefault(); document.getElementById('bq')?.focus() }
      else if (e.key === 'Escape' && ev) closeReader()
    }
    addEventListener('keydown', onKey); return () => removeEventListener('keydown', onKey)
  }, [step, ev, closeReader])
  const graphTag = g ? [g.schema, String(g.generator?.builder ?? ''), project?.sample ? '开发样例' : ''].filter(Boolean).join(' · ') : ''
  const origin = useMemo(() => (c && run ? { run: { id: run.record.id, index: run.index, graph: graphTag }, card: cardOrigin(c, cur) } : null), [c, run, cur, graphTag])
  const env = useMemo<Env | null>(() => (c && origin ? { c, reg, active, open, go, from: origin } : null), [c, reg, active, open, go, origin])

  if (!project || !run || !c || !ix || !env) return <div className="pane"><div className="pane-in"><div className="phead"><div><h1 className="h-display">检索</h1><p className="sub">建图后才能检索。先在“材料”页开始解析。</p></div></div></div></div>
  const kind = cur ? kindOf(c, cur) : null
  const from = Math.max(0, browse.pos - 3)
  const copy = () => navigator.clipboard.writeText(cardText(c, cur, reg)).then(() => toast('已复制卡片与出处', 'i-copy'), () => toast('无法写入剪贴板', 'i-alert'))
  const startSplit = (e0: React.PointerEvent) => {
    const sp = e0.currentTarget as HTMLElement; sp.setPointerCapture(e0.pointerId); sp.classList.add('drag')
    const move = (e: PointerEvent) => { const r = root.current!.getBoundingClientRect(); width.current = Math.max(360, Math.min(760, r.right - e.clientX)); setReaderW(width.current); draw() }
    const up = () => { sp.classList.remove('drag'); sp.removeEventListener('pointermove', move); sp.removeEventListener('pointerup', up); try { localStorage.setItem('suzhi.readerW', String(width.current)) } catch { /* storage unavailable */ } }
    sp.addEventListener('pointermove', move); sp.addEventListener('pointerup', up)
  }
  return (
    <EnvCtx.Provider value={env}>
      <div className={'browse' + (cite ? '' : ' no-reader')} ref={root} style={{ ['--reader-w' as string]: `${readerW}px` }} onMouseUp={e => { if (e.button === 3) step(-1); else if (e.button === 4) step(1) }}>
        <Rail c={c} ix={ix} cur={cur} onOpen={go} />
        <div className="bcol">
          <div className="bbar">
            <button className="icon-btn" disabled={browse.pos === 0} onClick={() => step(-1)} title="后退（Alt+←）" aria-label="后退"><Icon id="i-chev-left" /></button>
            <button className="icon-btn" disabled={browse.pos >= browse.hist.length - 1} onClick={() => step(1)} title="前进（Alt+→）" aria-label="前进"><Icon id="i-chev-right" /></button>
            <nav className="trail" aria-label="查看记录">
              {from > 0 && <span className="ell">…</span>}
              {browse.hist.slice(from, browse.pos + 1).map((id, j) => <Fragment key={from + j}>{j > 0 && <Icon id="i-chev-right" className="i sep" />}<button className={from + j === browse.pos ? 'cur' : ''} onClick={() => { if (from + j !== browse.pos) { setBrowse({ pos: from + j, evidence: null }); setActive(null) } }}>{cardLabel(c, id)}</button></Fragment>)}
            </nav>
            <span className="acts">
              {kind === 'event' && hops.length > 0 && <button className="btn sm ghost" onClick={() => showPath(c.evt.get(cur!)!.title, '因果链', hops)}><Icon id="i-graph" />在图谱中查看因果链</button>}
              {(kind === 'entity' || (kind === 'event' && hops.length === 0)) && <button className="btn sm ghost" onClick={() => showInGraph(cur!)}><Icon id="i-graph" />在图谱中查看</button>}
              {states && <LegendButton />}
              <button className={'btn sm ghost nb-btn' + (notesOpen ? ' on' : '')} aria-pressed={notesOpen} title="证据笔记：点各行右侧的书签记入" onClick={() => showNotes(!notesOpen)}><Icon id="i-notebook" />笔记{notes.length > 0 && <span className="n num">{notes.length}</span>}</button>
              <button className="icon-btn" title="复制卡片与出处" aria-label="复制卡片与出处" onClick={() => void copy()}><Icon id="i-copy" /></button>
            </span>
          </div>
          <div className="bsheet-scroll scroll" ref={scroller} onScroll={() => { if (scroller.current) scrolls.set(scrollKey, scroller.current.scrollTop) }}>
            <article className="bsheet enter" key={`${browse.pos}:${cur}`}><CardView id={cur} runIndex={run.index} /></article>
            <p className="bfoot">这里列出的都是图谱 JSON 中已有的内容，应用不推断、不作答。关系标“推导”“待确认”的，是建图时推出或措辞不确定的；没有标注的，是抽取规则直接认定的。这些都不代表事实已被人工核实。阅读视图由解析结果生成，不是原文件的渲染。</p>
          </div>
        </div>
        <div className="splitter" onPointerDown={startSplit} role="separator" aria-orientation="vertical" aria-label="调整阅读栏宽度" />
        <aside className="reader swap" key={cite?.id ?? 'none'}>{cite && <Reader cite={cite} onClose={closeReader} context={active ? rctx ?? undefined : undefined} />}</aside>
        <svg className="threads" aria-hidden="true"><path className="halo" /><path /><circle r="4" /><circle r="4" /></svg>
      </div>
    </EnvCtx.Provider>
  )
}
