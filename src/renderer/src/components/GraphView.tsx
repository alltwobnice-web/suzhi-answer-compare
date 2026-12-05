import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Icon } from './Icons'
import { useApp } from '../state/store'
import { GraphEngine } from '../lib/graphEngine'
import { graphModel, evidenceFor, evidenceMap, eventDate } from '../lib/data'
import { FAMS, Fb, typeInfo, type Fam } from '../lib/ui'
import { eventState, hasAssertions, pills } from '../lib/assert'
import { Pills } from './Pills'
import { LegendButton } from './StateLegend'
import type { Graph } from '../lib/model'

// `confirmed` only means the extraction rule accepted the relation (not verified): no label, like the 检索 page.
const STATUS_TEXT: Record<string, string> = { confirmed: '', derived: '推导', proposed: '待确认', unresolved: '未合并' }

function Inspector({ g, id, onClose, onSelect }: { g: Graph; id: string; onClose(): void; onSelect(id: string): void }) {
  const { openEvidence, openCard } = useApp()
  const ent = g.entities.find(e => e.id === id), ev = g.events.find(e => e.id === id)
  const evMap = useMemo(() => evidenceMap(g), [g])
  const nameOf = (x: string) => g.entities.find(e => e.id === x)?.name ?? g.events.find(e => e.id === x)?.title ?? x
  const rels = [
    ...g.relations.filter(r => r.source === id || r.target === id).map(r => ({ out: r.source === id, other: r.source === id ? r.target : r.source, label: r.label || r.type, status: r.status, dir: r.directed && r.direction_confirmed !== false })),
    ...(ev ? ev.subjects.map(s => ({ out: false, other: s, label: '涉及', status: 'confirmed', dir: true })) : g.events.filter(x => x.subjects.includes(id)).map(x => ({ out: true, other: x.id, label: '涉及', status: 'confirmed', dir: true })))
  ]
  const unresolved = g.uncertain.filter(u => u.kind === 'unresolved_match' && u.entities?.includes(id))
  const type = ent ? typeInfo(ent.type) : typeInfo('event'), ids = evidenceFor(g, id)
  if (!ent && !ev) return null
  const name = ent?.name ?? ev!.title
  return (
    <>
      <div className="insp-h">
        <div className="insp-type"><span className="sw" />{ent ? ent.type_label || type.label : ev!.type_label || '事件'}{ev && ` · ${eventDate(ev).label ?? '日期不详'}`}</div>
        <h3 className="insp-name">{name}</h3>
        <div className="insp-id">{id}</div>
        {ev && hasAssertions(ev) && pills(ev).length > 0 && <div className="insp-pills"><Pills ps={pills(ev)} /></div>}
        <div className="insp-stats">
          <div><b className="num">{(ent?.docs ?? ev?.docs ?? []).length}</b>份材料</div>
          <div><b className="num">{ent ? ent.aliases.length : ev!.subjects.length}</b>{ent ? '个别名' : '个主体'}</div>
          <div><b className="num">{rels.length}</b>条关系</div>
        </div>
        <button className="icon-btn insp-x" onClick={onClose} aria-label="关闭"><Icon id="i-x" /></button>
      </div>
      <div className="insp-b scroll">
        {ent && ent.aliases.length > 0 && <div className="insp-sec"><h4>名称与别名 <span className="muted">实际出现 / 对照表声称</span></h4>
          {ent.aliases.map((a, i) => { const declaredOnly = !a.observed_in?.length && !!a.declared_for?.length; return (
            <div key={i} className={'al' + (declaredOnly ? ' declared' : '')}><span className="al-n">{a.name}</span><span />
              <span className="al-k">{a.observed_in?.length ? `实际出现于 ${a.observed_in.join('、').toUpperCase()}` : ''}{a.observed_in?.length && a.declared_for?.length ? '；' : ''}{a.declared_for?.length ? `对照表声称用于 ${a.declared_for.join('、').toUpperCase()}${declaredOnly ? '，未在该格式中出现' : ''}` : ''}</span></div>) })}
        </div>}
        {unresolved.length > 0 && <div className="insp-sec"><h4>待确认</h4>{unresolved.map((u, i) => <div key={i} className="al declared"><span className="al-n" style={{ whiteSpace: 'normal' }}>{u.text}</span></div>)}</div>}
        {ent?.attributes && ent.attributes.length > 0 && <div className="insp-sec"><h4>属性</h4>{ent.attributes.slice(0, 12).map((a, i) => <div key={i} className="rl" style={{ cursor: 'default' }}><span className="rn">{a.name}</span><b style={{ marginLeft: 'auto', fontWeight: 550, whiteSpace: 'normal', textAlign: 'right' }}>{a.value}</b></div>)}</div>}
        <div className="insp-sec"><h4>关系 <span className="muted">{rels.length}</span></h4>
          {rels.map((r, i) => <button key={i} className="rl" onClick={() => onSelect(r.other)}><span className="dir">{r.dir ? (r.out ? '→' : '←') : '—'}</span><span className="rn">{r.label}</span><b>{nameOf(r.other)}</b><span className={'rs' + (r.status === 'proposed' ? ' warn' : '')}>{[STATUS_TEXT[r.status] ?? r.status, !r.dir && r.label !== '涉及' ? '方向未确认' : ''].filter(Boolean).join(' · ')}</span></button>)}
          {rels.length === 0 && <p className="muted" style={{ margin: 0 }}>没有关系</p>}
        </div>
        <div className="insp-sec"><h4>出处 <span className="muted">点击在阅读栏打开</span></h4>
          <div className="evchips">{ids.map(x => { const e = evMap.get(x); return <button key={x} className="evchip" title={e?.cite} onClick={() => openEvidence(x)}>{e && <Fb format={e.format} />}{x}</button> })}</div>
          {ids.length === 0 && <p className="muted" style={{ margin: 0 }}>图谱中没有直接指向该对象的证据编号</p>}
        </div>
        <button className="btn secondary sm" onClick={() => openCard(id)}><Icon id="i-search" />在检索页打开</button>
      </div>
    </>
  )
}

const Ln = ({ s }: { s: CSSProperties }) => <svg viewBox="0 0 30 8"><line x1="1" y1="4" x2="29" y2="4" style={{ stroke: 'var(--ink-4)', strokeWidth: 1.5, ...s }} /></svg>

/** What the marks mean in the arrangement on screen. */
function Legend({ mode, states }: { mode: 'net' | 'events' | 'time' | 'path'; states: { plan: boolean; neg: boolean } }) {
  const st = (mode === 'events' || mode === 'time') && <>
    {states.plan && <div><svg viewBox="0 0 30 8"><rect x="1" y=".5" width="28" height="7" rx="2.5" style={{ fill: 'var(--paper)', stroke: 'var(--ink-4)', strokeDasharray: '3 2' }} /></svg>虚线框：计划、预测等，没有确认已执行</div>}
    {states.neg && <div><svg viewBox="0 0 30 8"><rect x="1" y=".5" width="28" height="7" rx="2.5" style={{ fill: 'var(--paper)', stroke: 'var(--ink-4)', strokeDasharray: '1.5 2' }} /></svg>点线框、灰字：否定句、被否认或已取消</div>}
    {(states.plan || states.neg) && <div><LegendButton className="glegend-btn" /></div>}
  </>
  if (mode === 'path') return (
    <div className="glegend glass">
      <div><Ln s={{ stroke: 'var(--hl-line)', strokeWidth: 2.4, strokeDasharray: '7 5' }} />图谱中的一条“导致”关系，文字取自关系</div>
      <div className="note">只显示这条因果链 · Esc 回到完整图谱</div>
    </div>)
  if (mode === 'time') return (
    <div className="glegend glass">
      <div><svg viewBox="0 0 30 8"><rect x="1" y=".5" width="28" height="7" rx="2.5" style={{ fill: 'var(--paper)', stroke: 'var(--line-2)' }} /></svg>每行一个实体，每列一个日期</div>
      <div><svg viewBox="0 0 30 8"><circle cx="15" cy="4" r="3.6" style={{ fill: 'var(--ink-3)' }} /></svg>该事件也涉及这一行的实体</div>
      {st}
      <div className="note">悬停卡片查看因果与涉及连线</div>
    </div>)
  return (
    <div className="glegend glass">
      <div><Ln s={{}} />抽取规则直接认定（表格、连线、正文或名称）</div>
      <div><Ln s={{ strokeWidth: 1.1, opacity: .85 }} />由原因列、因果句或归因推出</div>
      <div><Ln s={{ strokeDasharray: '5 4' }} />措辞不确定，待确认</div>
      <div><Ln s={{ stroke: 'var(--gap)', strokeWidth: 1.6, strokeDasharray: '2 4' }} />疑似同名，未合并</div>
      {mode === 'events' && <>
        <div><svg viewBox="0 0 30 12" className="tall"><path d="M1 6H9M9 1.5V10.5M9 1.5H29M9 6H29M9 10.5H29" style={{ stroke: 'var(--ink-4)', strokeWidth: 1.2, fill: 'none', opacity: .7 }} /></svg>事件按日期列在主要实体旁</div>
        <div><svg viewBox="0 0 30 8"><circle cx="11" cy="4" r="3.2" style={{ fill: 'var(--fam-thing)' }} /><circle cx="20" cy="4" r="3.2" style={{ fill: 'var(--fam-place)' }} /></svg>也涉及的实体，悬停显示连线</div>
        {st}
      </>}
      <div className="note">关系线没有箭头 = 方向未确认</div>
    </div>)
}

export function GraphView() {
  const { run, graphPath, graphFocus, go, job, rebuild, integrityOk } = useApp()
  const g = run?.graph
  const stage = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null), cam = useRef<SVGGElement>(null), axis = useRef<SVGGElement>(null), edges = useRef<SVGGElement>(null), nodes = useRef<SVGGElement>(null), litE = useRef<SVGGElement>(null), litN = useRef<SVGGElement>(null), mini = useRef<SVGSVGElement>(null)
  const eng = useRef<GraphEngine | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null)
  const [zoom, setZoom] = useState(1)
  const [fams, setFams] = useState<Record<Fam, boolean>>({ thing: true, org: true, place: true, event: false })
  const [layout, setLayout] = useState<'net' | 'time'>('net')
  const [q, setQ] = useState(''), [hit, setHit] = useState(0)
  const [guide, setGuide] = useState<{ n: number; step: number; unmatched: number } | null>(null)
  /** The engine drawing the current graph, once its text is measured (the effects below wait for it). */
  const [ready, setReady] = useState<GraphEngine | null>(null)

  useEffect(() => {
    if (!g) return
    const e = new GraphEngine({ stage: stage.current!, svg: svg.current!, cam: cam.current!, axis: axis.current!, edges: edges.current!, nodes: nodes.current!, litE: litE.current!, litN: litN.current!, mini: mini.current! }, {
      onSelect: id => setSel(id), onHover: (id, x, y) => setHover(id ? { id, x, y } : null), onZoom: k => setZoom(k),
      onPathEnd: () => { setGuide(null); useApp.setState({ graphPath: null }) },
      onLayout: l => setLayout(l), onFamilies: f => setFams(f)
    })
    e.panelWidth = 362 // .insp in graph.css: 348 px wide, 14 px from the stage's right edge
    const m = graphModel(g)
    let live = true
    void e.prepare(m.nodes, m.edges).then(() => { if (live) { e.setData(m.nodes, m.edges, fams); eng.current = e; setLayout('net'); setReady(e) } })
    return () => { live = false; e.destroy(); eng.current = null; setReady(null) }
  }, [g])
  useEffect(() => {
    const e = ready; if (!e || !graphPath) { setGuide(null); return }
    const n = e.showPath(graphPath.hops)
    setGuide(n ? { n, step: -1, unmatched: graphPath.hops.length - n } : null)
    if (!n) useApp.getState().toast('这条链的端点不在当前图谱中，无法在图上标出', 'i-info')
  }, [graphPath, ready])
  useEffect(() => {
    const e = ready; if (!e || !graphFocus) return
    e.select(graphFocus, true); useApp.setState({ graphFocus: null })
  }, [graphFocus, ready])
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement).closest('input,textarea')) return
      if (ev.key === '/') { ev.preventDefault(); (document.getElementById('gq') as HTMLInputElement)?.focus() }
      else if (ev.key === 'f' || ev.key === 'F') eng.current?.fit()
      else if (ev.key === 'Escape') { if (guide) exitPath(); else eng.current?.clearSelection() }
    }
    addEventListener('keydown', onKey); return () => removeEventListener('keydown', onKey)
  })

  const exitPath = () => { eng.current?.exitPath(); setGuide(null); useApp.setState({ graphPath: null }) }
  const toggleFam = (f: Fam) => { if (guide) exitPath(); const next = { ...fams, [f]: !fams[f] }; setFams(next); eng.current?.setFamilies(next) }
  const switchLayout = (l: 'net' | 'time') => {
    const e = eng.current; if (!e || (l === layout && !guide)) return
    if (guide) exitPath()
    if (l === 'time' && !fams.event) { const next = { ...fams, event: true }; setFams(next); e.famOn = next } // a timeline is made of events
    setLayout(l); e.setLayout(l)
  }
  const hits = useMemo(() => {
    if (!g || !q.trim()) return []
    const l = q.trim().toLowerCase()
    return [...g.entities.map(e => { const al = e.aliases.find(a => a.name.toLowerCase().includes(l)); return e.name.toLowerCase().includes(l) ? { id: e.id, name: e.name, why: e.type_label, fam: typeInfo(e.type).fam } : al ? { id: e.id, name: e.name, why: `别名 ${al.name}`, fam: typeInfo(e.type).fam } : null }),
      ...g.events.map(e => e.title.toLowerCase().includes(l) ? { id: e.id, name: e.title, why: e.date ?? '事件', fam: 'event' as Fam } : null)].filter(Boolean).slice(0, 8) as { id: string; name: string; why: string; fam: Fam }[]
  }, [g, q])
  const pick = (id: string) => { setQ(''); (document.getElementById('gq') as HTMLInputElement)?.blur(); eng.current?.select(id, true) }
  const states = useMemo(() => ({ plan: !!g?.events.some(e => eventState(e) === 'plan'), neg: !!g?.events.some(e => eventState(e) === 'neg') }), [g])
  const counts = useMemo(() => { const c: Record<Fam, number> = { thing: 0, org: 0, place: 0, event: 0 }; g?.entities.forEach(e => c[typeInfo(e.type).fam]++); if (g) c.event = g.events.length; return c }, [g])

  if (!g) return <div className="pane"><div className="pane-in"><div className="phead"><div><h1 className="h-display">知识图谱</h1><p className="sub">{run?.manifest ? '这次运行还没有图谱（建图失败，或应用在建图时被关闭）。' : '尚未解析。先在“材料”页开始解析。'}</p></div>{run?.manifest && <div className="acts"><button className="btn primary" disabled={!!job || integrityOk === false} onClick={() => void rebuild()}><Icon id="i-refresh" />{job?.kind === 'build' ? '建图中…' : '重新建图'}</button></div>}</div></div></div>
  const hn = hover && (g.entities.find(e => e.id === hover.id) ?? g.events.find(e => e.id === hover.id))
  const selEnt = sel ? g.entities.find(e => e.id === sel) : undefined
  return (
    <div className={'gstage' + (sel ? ' insp-open' : '')} ref={stage}>
      <svg id="gsvg" ref={svg}>
        <defs>
          <marker id="arr" viewBox="0 0 10 10" refX="9.2" refY="5" markerWidth="8.5" markerHeight="8.5" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M1.2 1.5 9.2 5 1.2 8.5z" style={{ fill: 'var(--ink-4)' }} /></marker>
          <marker id="arrHot" viewBox="0 0 10 10" refX="9.2" refY="5" markerWidth="9.5" markerHeight="9.5" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M1.2 1.5 9.2 5 1.2 8.5z" style={{ fill: 'var(--ink-2)' }} /></marker>
          <marker id="arrSoft" viewBox="0 0 10 10" refX="9.2" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M1.2 1.5 9.2 5 1.2 8.5z" style={{ fill: 'var(--ink-4)', fillOpacity: .6 }} /></marker>
          <marker id="arrPath" viewBox="0 0 10 10" refX="9.2" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M1.2 1.5 9.2 5 1.2 8.5z" style={{ fill: 'var(--hl-line)' }} /></marker>
        </defs>
        <g ref={cam}><g ref={axis} className="gaxis" /><g className="gbase"><g ref={edges} /><g ref={nodes} /></g><g className="glit"><g ref={litE} /><g ref={litN} /></g></g>
      </svg>
      <div className="gbar">
        <div className="gsearch glass"><Icon id="i-search" /><input id="gq" placeholder="查找实体、别名或事件" autoComplete="off" value={q} onChange={e => { setQ(e.target.value); setHit(0) }}
          onKeyDown={e => { if (!hits.length) return; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setHit((hit + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length) } if (e.key === 'Enter') pick(hits[hit].id) }} /><kbd>/</kbd>
          {q.trim() && <div className="gres">{hits.length ? hits.map((h, i) => <button key={h.id} className={i === hit ? 'sel' : ''} onMouseDown={e => { e.preventDefault(); pick(h.id) }} style={{ ['--c' as string]: `var(--fam-${h.fam})` }}><span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--c)', flex: 'none' }} /><span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.name}</span><small>{h.why}</small></button>) : <div className="none">没有匹配的实体、别名或事件</div>}</div>}
        </div>
        <div className="gchips glass">{FAMS.map(f => <button key={f.id} className={'gchip' + (fams[f.id] ? '' : ' off')} style={{ ['--c' as string]: `var(--fam-${f.id})` }} title={f.types} onClick={() => toggleFam(f.id)}><span className="sw" />{f.label}<span className="n">{counts[f.id]}</span></button>)}</div>
        <div className="grow" />
        <div className="gseg glass">{(['net', 'time'] as const).map(l => <button key={l} className={layout === l ? 'on' : ''} onClick={() => switchLayout(l)}><Icon id={l === 'net' ? 'i-graph' : 'i-timeline'} />{l === 'net' ? '关系网' : '时间轴'}</button>)}</div>
      </div>
      {guide && graphPath && (
        <div className="gpath glass">
          <span className="lbl"><Icon id="i-graph" />{graphPath.kind}</span><span className="q">{graphPath.title}</span>
          <span className="gstep num">{guide.step < 0 ? `共 ${guide.n} 跳${guide.unmatched ? ` · ${guide.unmatched} 跳不在图上` : ''}` : `${guide.step + 1} / ${guide.n}`}</span>
          <button className="icon-btn" disabled={guide.step <= 0} style={{ opacity: guide.step <= 0 ? .35 : 1 }} onClick={() => { const s = guide.step - 1; eng.current?.focusHop(s); setGuide({ ...guide, step: s }) }} title="上一跳"><Icon id="i-chev-left" /></button>
          <button className="icon-btn" disabled={guide.step >= guide.n - 1} style={{ opacity: guide.step >= guide.n - 1 ? .35 : 1 }} onClick={() => { const s = guide.step + 1; eng.current?.focusHop(s); setGuide({ ...guide, step: s }) }} title="下一跳"><Icon id="i-chev-right" /></button>
          <button className="btn sm secondary" onClick={() => { exitPath(); go('browse') }}>回到检索</button>
          <button className="icon-btn" onClick={exitPath} title="退出路径（Esc）"><Icon id="i-x" /></button>
        </div>
      )}
      <Legend mode={guide ? 'path' : layout === 'time' ? 'time' : fams.event ? 'events' : 'net'} states={states} />
      <div className="gcorner">
        <div className="gmini glass"><svg ref={mini} /></div>
        <div className="gzoom glass">
          <button onClick={() => eng.current?.zoomBy(1.3)} title="放大"><Icon id="i-plus" /></button><span className="pct">{Math.round(zoom * 100)}%</span>
          <button onClick={() => eng.current?.zoomBy(1 / 1.3)} title="缩小"><Icon id="i-minus" /></button><button onClick={() => eng.current?.fit()} title="适应窗口（F）"><Icon id="i-fit" /></button>
        </div>
      </div>
      <aside className={'insp glass' + (sel ? ' on' : '')} style={{ ['--c' as string]: `var(--fam-${selEnt ? typeInfo(selEnt.type).fam : 'event'})` }}>{sel && <Inspector g={g} id={sel} onClose={() => eng.current?.clearSelection()} onSelect={id => eng.current?.select(id, true)} />}</aside>
      {hn && hover && (
        <div className="ghover on" style={{ left: Math.max(8, hover.x - 110), top: Math.max(60, hover.y - 96), ['--c' as string]: `var(--fam-${'title' in hn ? 'event' : typeInfo(hn.type).fam})` }}>
          <div className="t"><Icon id={'title' in hn ? 'i-event' : typeInfo(hn.type).icon} />{'title' in hn ? `事件 · ${hn.date ?? '日期不详'}` : hn.type_label}</div>
          <div className="n">{'title' in hn ? hn.title : hn.name}</div>
          <div className="m">出现在 {(hn.docs ?? []).length} 份材料{'aliases' in hn && hn.aliases.length ? ` · 别名 ${hn.aliases.length}` : ''}</div>
        </div>
      )}
    </div>
  )
}
