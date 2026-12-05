// Cards of the 检索 page: what the graph JSON says about one object, event, statement or identifier, and the
// sections of the graph's overview layer.
// Every line keeps its evidence ids; a chip opens the reader at that place. Nothing here infers or
// answers: lines come from lib/browse.ts, which only regroups what the backend wrote.
import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { Icon } from './Icons'
import { Fb, FORMAT_LABEL, famVar, typeInfo } from '../lib/ui'
import { entityCard, eventCard, statementCard, identifierCard, landing, causeTree, kindOf, nameOf, REL_STATUS, type Ctx, type Line, type CauseNode, type RelItem, type Series, type StateView } from '../lib/browse'
import { lineState, type Pill } from '../lib/assert'
import { OV, isOv, overviewInfo, overviewSection, ovLabel, ovText, type OvRow, type RefChip } from '../lib/overview'
import { Pills } from './Pills'
import { useApp } from '../state/store'
import { pinKey, type Pin } from '../../../shared/notebook'
import type { Evidence } from '../lib/model'

/** The line a chip belongs to, shown above the reader's document when it carries states. */
export interface ReaderCtx { text: string; pills: Pill[] }
/** What every card needs: the graph, its evidence registry, the open chip, navigation, and where a pinned line
 *  comes from (the card on screen and the run). */
export interface Env { c: Ctx; reg: Map<string, Evidence>; active: string | null; open(evidence: string, key: string, ctx?: ReaderCtx): void; go(id: string | null): void; from: { run: Pin['run']; card: Pin['card'] } }
export const EnvCtx = createContext<Env | null>(null)
const useEnv = () => useContext(EnvCtx)!
/** The section a line sits in, for the evidence notebook. */
const SecCtx = createContext('')
const KIND_NAME: Record<string, string> = { entity: '对象', event: '事件', statement: '说法', identifier: '编号' }
const ID_STATUS: Record<string, string> = { reused: '同号多用', unique: '只出现在一个场景', ambiguous: '含义不明' }

/* ------------------------------------------------------------------ building blocks */

/** Pin a line to the evidence notebook, with its labels and each source's file, place and quote as shown now; a
 *  second click takes it out. */
function PinBtn({ text, date, sub, labels, ev }: { text: string; date?: string | null; sub?: string; labels?: (string | undefined | false)[]; ev: string[] }) {
  const { reg, from } = useEnv(), section = useContext(SecCtx)
  const key = pinKey(from.card.id, section, text, ev)
  const on = useApp(s => s.notes.some(p => p.key === key)), togglePin = useApp(s => s.togglePin)
  const pin = () => togglePin({
    key, run: from.run, card: from.card, section, date: date || undefined, text, sub: sub || undefined, labels: (labels ?? []).filter((x): x is string => !!x),
    sources: ev.map(x => { const e = reg.get(x); return { id: x, file: e?.file ?? '', format: e?.format ?? '', cite: e?.cite ?? '图谱中没有这条证据的记录', quote: e?.quote ?? '' } })
  })
  return <button className={'pin' + (on ? ' on' : '')} title={on ? '已记入证据笔记，再点一次取出' : '记入证据笔记'} aria-label={on ? '从证据笔记中取出' : '记入证据笔记'} aria-pressed={on} onClick={pin}><Icon id="i-bookmark" /></button>
}

/** Evidence ids as chips: the first `max` show, the rest behind “+N”. */
export function Chips({ ev, k, max = 3, ctx }: { ev: string[]; k: string; max?: number; ctx?: ReaderCtx }) {
  const { reg, active, open } = useEnv()
  const [all, setAll] = useState(false)
  if (!ev.length) return null
  return (
    <span className="chips">
      {(all ? ev : ev.slice(0, max)).map(x => {
        const e = reg.get(x), key = `${k}|${x}`
        return <button key={x} className={'evchip' + (active === key ? ' active' : '')} title={e ? `${e.file} · ${e.cite}` : '图谱中没有这条证据的记录'} onClick={() => open(x, key, ctx)}>{e && <Fb format={e.format} />}{x}</button>
      })}
      {ev.length > max && !all && <button className="evmore" title="显示全部出处" onClick={() => setAll(true)}>+{ev.length - max}</button>}
    </span>
  )
}

function Row({ l, k }: { l: Line; k: string }) {
  const { go } = useEnv()
  // Older graphs say “计划/预计” in the tag; 2.1 graphs carry states (pills) that also mark denied, negated
  // or cancelled lines.
  const st = l.pills ? lineState(l.pills) : !!l.tag && /计划|预计/.test(l.tag) ? 'planned' : undefined
  return (
    <div className={'ln' + (l.tone ? ' ' + l.tone : '') + (st ? ' ' + st : '')}>
      {l.date != null && <span className="ln-d">{l.date}</span>}
      <div className="ln-m">
        <span className="ln-t">{l.to ? <button className="lk ln-x" onClick={() => go(l.to!)}>{l.text}</button> : <span className="ln-x">{l.text}</span>}{l.tag && <span className={'tag' + (l.tone === 'warn' ? ' warn' : st === 'planned' && !l.pills ? ' plan' : '')}>{l.tag}</span>}<Pills ps={l.pills} /></span>
        {l.sub && <span className="ln-s">{l.sub}</span>}
      </div>
      <Chips ev={l.ev} k={k} ctx={l.pills?.length ? { text: l.text, pills: l.pills } : undefined} />
      <PinBtn text={l.text} date={l.date} sub={l.sub} labels={[l.tag, ...(l.pills ?? []).map(p => p.label)]} ev={l.ev} />
    </div>
  )
}

/** An item's states with the basis of each field (2.1): what was decided, the rule in words, the original
 *  words and the evidence. */
function StateSec({ state, k }: { state: StateView | null; k: string }) {
  if (!state) return null
  return <Sec t="状态与依据" n={state.basis.length} aside="建图时写入的状态字段；“未标明”表示原文没有可判断的标记，请读原文"><Lines lines={state.basis} k={k} max={6} /></Sec>
}

/** Card lines in a sheet; long lists fold after `max`. `timeline` draws the date rail. */
function Lines({ lines, k, max = 8, timeline }: { lines: Line[]; k: string; max?: number; timeline?: boolean }) {
  const [all, setAll] = useState(false)
  return (
    <div className={'lns' + (timeline ? ' tl' : '')}>
      {(all ? lines : lines.slice(0, max)).map((l, i) => <Row key={i} l={l} k={`${k}${i}`} />)}
      {lines.length > max && <button className="more" onClick={() => setAll(!all)}>{all ? '收起' : `显示全部 ${lines.length} 条`}<Icon id={all ? 'i-chev-down' : 'i-chev-right'} /></button>}
    </div>
  )
}

function Sec({ t, n, aside, children }: { t: string; n?: number; aside?: ReactNode; children: ReactNode }) {
  return <section className="bsec"><h3 className="bsec-h">{t}{n != null && <span className="n num">{n}</span>}{aside && <span className="aside">{aside}</span>}</h3><SecCtx.Provider value={t}>{children}</SecCtx.Provider></section>
}

function Head({ eyebrow, title, meta, sub, variant }: { eyebrow: ReactNode; title: string; meta?: ReactNode[]; sub?: string; variant?: 'long' | 'code' }) {
  return (
    <header className="bhead">
      <div className="bhead-eb">{eyebrow}</div>
      <h1 className={'bhead-t' + (variant ? ' ' + variant : '')}>{title}</h1>
      {sub && <p className="bhead-sub">{sub}</p>}
      {meta && meta.some(Boolean) && <div className="bhead-m">{meta.filter(Boolean).map((m, i) => typeof m === 'string' ? <span key={i} className="tag">{m}</span> : <span key={i}>{m}</span>)}</div>}
    </header>
  )
}

/** Entities as chips that open their cards. */
function Ents({ lines }: { lines: Line[] }) {
  const { c, go } = useEnv()
  return <div className="ents">{lines.map(l => { const e = l.to ? c.ent.get(l.to) : undefined; return (
    <button key={l.to ?? l.text} className="ent" style={{ ['--c' as string]: famVar(e?.type ?? 'other') }} onClick={() => l.to && go(l.to)}>
      <span className="ei"><Icon id={typeInfo(e?.type ?? 'other').icon} /></span>{l.text}{l.tag && <small>{l.tag}</small>}
    </button>) })}</div>
}

/** Evidence as quote cards (file · place, then the quote). */
function Sources({ ev, k, max = 4 }: { ev: string[]; k: string; max?: number }) {
  const { reg, active, open } = useEnv()
  const [all, setAll] = useState(false)
  return (
    <div className="srcs">
      {(all ? ev : ev.slice(0, max)).map(x => {
        const e = reg.get(x), key = `${k}|${x}`
        return (
          <div key={x} className="src-w">
            <button className={'src' + (active === key ? ' active' : '')} onClick={() => open(x, key)}>
              <span className="src-loc">{e && <Fb format={e.format} />}<span className="src-file">{e?.file ?? x}</span>{e && <span className="src-cite">· {e.cite}</span>}</span>
              <span className="src-id">{x}</span>{e && <span className="src-q">{e.quote}</span>}
            </button>
            <PinBtn text={e?.quote || x} ev={[x]} />
          </div>)
      })}
      {ev.length > max && <button className="more flat" onClick={() => setAll(!all)}>{all ? '收起' : `显示全部 ${ev.length} 处出处`}<Icon id={all ? 'i-chev-down' : 'i-chev-right'} /></button>}
    </div>
  )
}

export function Missing({ id }: { id: string }) {
  const { go } = useEnv()
  return <div className="reasonbox" style={{ marginTop: 8 }}><span className="big"><Icon id="i-slash" /></span><div><h4>当前图谱中没有「{id}」</h4><p>它可能来自上一次运行的图谱。</p><button className="btn secondary sm" style={{ marginTop: 10 }} onClick={() => go(null)}>回到概览</button></div></div>
}

/* ------------------------------------------------------------------ entity */

function Name({ l, k, declared }: { l: Line; k: string; declared?: boolean }) {
  const { active, open } = useEnv()
  const first = l.ev[0], key = `${k}|${first}`
  return (
    <button className={'nm' + (declared ? ' declared' : '') + (active === key ? ' active' : '')} disabled={!first}
      title={declared ? '对照表声称用于这种格式，材料中没有直接出现' : '材料中实际出现，点击查看出处'} onClick={() => first && open(first, key)}>
      {l.text}{declared && <small>声称</small>}
    </button>)
}

function Rel({ r, k, label }: { r: RelItem; k: string; label: string }) {
  const { go } = useEnv()
  const dirTip = r.dir === 'none' ? '关系没有方向' : r.dirUnknown ? '方向未确认' : r.dir === 'out' ? '本对象 → 对方' : '对方 → 本对象'
  return (
    <div className="rel">
      <span className="dir" title={dirTip}>{r.dir === 'none' || r.dirUnknown ? '—' : r.dir === 'out' ? '→' : '←'}</span>
      <div className="ln-m">
        <span className="ln-t"><button className="lk" onClick={() => go(r.other)}><span className="dot" style={{ background: famVar(r.otherType) }} />{r.otherName}</button>
          {(REL_STATUS[r.status] ?? r.status) && <span className={'tag' + (r.status === 'proposed' ? ' warn' : '')}>{REL_STATUS[r.status] ?? r.status}</span>}{r.dirUnknown && <span className="tag warn">方向未确认</span>}</span>
        {(r.detail || r.basis) && <span className="ln-s">{[r.detail, r.basis && `依据：${r.basis}`].filter(Boolean).join(' · ')}</span>}
      </div>
      <Chips ev={r.ev} k={k} />
      <PinBtn text={`${label} ${r.dir === 'none' || r.dirUnknown ? '—' : r.dir === 'out' ? '→' : '←'} ${r.otherName}`} sub={[r.detail, r.basis && `依据：${r.basis}`].filter(Boolean).join(' · ')} labels={[REL_STATUS[r.status] ?? r.status, r.dirUnknown && '方向未确认']} ev={r.ev} />
    </div>)
}

function RelGroup({ label, items, k }: { label: string; items: RelItem[]; k: string }) {
  const [all, setAll] = useState(false)
  return (
    <div className="relg">
      <div className="relg-h">{label}<span className="n num">{items.length}</span></div>
      {(all ? items : items.slice(0, 6)).map((r, i) => <Rel key={i} r={r} k={`${k}${i}`} label={label} />)}
      {items.length > 6 && <button className="more" onClick={() => setAll(!all)}>{all ? '收起' : `显示全部 ${items.length} 条`}<Icon id={all ? 'i-chev-down' : 'i-chev-right'} /></button>}
    </div>)
}

function SeriesRow({ s, k }: { s: Series; k: string }) {
  const { active, open } = useEnv()
  return (
    <div className="ser">
      <span className="ser-l">{s.label}</span>
      <div className="ser-p">{s.points.map((p, i) => {
        const first = p.ev[0], key = `${k}${i}|${first}`
        const tip = [p.note, p.alt && `换算：${p.alt}${p.altBasis ? `（${p.altBasis}）` : ''}`, first && '点击查看出处'].filter(Boolean).join('\n')
        return <button key={i} className={'pt' + (p.note ? ' muted' : '') + (active === key ? ' active' : '')} disabled={!first} title={tip} onClick={() => first && open(first, key)}><span className="pt-p">{p.period || '期间不明'}</span><b className="num">{p.value}</b>{p.alt && <span className="pt-a num">≈ {p.alt}</span>}{p.note && <small>{p.note}</small>}</button>
      })}</div>
    </div>)
}

export function EntityView({ id }: { id: string }) {
  const { c } = useEnv()
  const card = useMemo(() => entityCard(c, id), [c, id])
  if (!card) return <Missing id={id} />
  const { e } = card
  const relN = card.relations.reduce((n, g) => n + g.items.length, 0), stN = card.statements.reduce((n, g) => n + g.items.length, 0)
  return <>
    <Head eyebrow={<><span className="sw" style={{ background: famVar(e.type) }} />{e.type_label || typeInfo(e.type).label}<span className="dotsep" /><span className="mono">{e.id}</span></>}
      title={e.name} meta={[`出现在 ${e.docs.length} 份材料`, `提及 ${e.mention_count} 次`, e.aliases.length > 1 ? `${e.aliases.length} 个名称` : '']} />
    {card.flags.length > 0 && <Sec t="需要留意" n={card.flags.length}><Lines lines={card.flags} k="f" /></Sec>}
    {card.formats.length > 0 && <Sec t="各材料中的名称" aside="实线：材料中出现 · 虚线：对照表声称">
      <div className="fmts">{card.formats.map(f => {
        const seen = new Set(f.observed.map(x => x.text)), declared = f.declared.filter(x => !seen.has(x.text))
        return <div key={f.format} className="fmt"><Fb format={f.format} /><div className="nms">
          {f.observed.map((x, i) => <Name key={'o' + i} l={x} k={`nm-${f.format}-o${i}`} />)}
          {declared.map((x, i) => <Name key={'d' + i} l={x} k={`nm-${f.format}-d${i}`} declared />)}
          {f.observed.length === 0 && declared.length === 0 && <span className="muted">—</span>}
        </div></div>
      })}</div>
    </Sec>}
    {card.facts.length > 0 && <Sec t="编号与属性" n={card.facts.length}><Lines lines={card.facts} k="a" /></Sec>}
    {relN > 0 && <Sec t="关系" n={relN} aside="→ 本对象指向对方 · ← 对方指向本对象"><div className="rels">{card.relations.map((g, i) => <RelGroup key={g.label} label={g.label} items={g.items} k={`r${i}-`} />)}</div></Sec>}
    {card.timeline.length > 0 && <Sec t="时间线" n={card.timeline.length} aside="按日期排列；“记录日期”不是发生日期"><Lines lines={card.timeline} k="t" max={12} timeline /></Sec>}
    {card.series.length > 0 && <Sec t="数值" n={card.series.length} aside="原表中的值，按期间排列；没有合计"><div className="series">{card.series.map((s, i) => <SeriesRow key={s.label} s={s} k={`s${i}-`} />)}</div></Sec>}
    {stN > 0 && <Sec t="说法" n={stN} aside={`材料中的句子，按类型分组；同一句只列一次${card.statements.some(g => g.items.some(l => l.pills?.length)) ? '；有状态标签的排在前面' : ''}`}>
      <div className="stg">{card.statements.map(g => <div key={g.kind}><div className="stg-h">{g.label}<span className="n num">{g.items.length}</span></div><SecCtx.Provider value={`说法 · ${g.label}`}><Lines lines={g.items} k={`st-${g.kind}-`} max={5} /></SecCtx.Provider></div>)}</div>
    </Sec>}
    {card.notes.length > 0 && <Sec t="备注线索" n={card.notes.length} aside="表格备注列中的文字；与所在行的关系需结合内容判断"><Lines lines={card.notes} k="n" max={6} /></Sec>}
    {card.identifiers.length > 0 && <Sec t="编号" n={card.identifiers.length}><Lines lines={card.identifiers} k="i" max={6} /></Sec>}
  </>
}

/* ------------------------------------------------------------------ event */

function CauseList({ nodes, k, side }: { nodes: CauseNode[]; k: string; side: '原因' | '后果' }) {
  const { go } = useEnv()
  return (
    <ul className="ctree">{nodes.map((n, i) => (
      <li key={n.id}>
        <div className={'cnode' + (n.pills ? ' ' + (lineState(n.pills) ?? '') : '')}>
          <span className="cdot" />
          <div className="ln-m">
            <span className="ln-t">{n.date && <span className="ln-d">{n.date}</span>}<button className="lk ln-x" onClick={() => go(n.id)}>{n.title}</button><Pills ps={n.pills} /></span>
            <span className="ln-s">{[(REL_STATUS[n.status] ?? n.status) ? `${n.label}（${REL_STATUS[n.status] ?? n.status}）` : n.label, n.detail, n.basis && `依据：${n.basis}`].filter(Boolean).join(' · ')}</span>
          </div>
          <Chips ev={n.ev} k={`${k}${i}`} />
          <PinBtn text={n.title} date={n.date} sub={[n.label, n.detail, n.basis && `依据：${n.basis}`].filter(Boolean).join(' · ')} labels={[`${side}（第 ${n.depth} 层）`, REL_STATUS[n.status], ...(n.pills ?? []).map(p => p.label)]} ev={n.ev} />
        </div>
        {n.children.length > 0 && <CauseList nodes={n.children} k={`${k}${i}-`} side={side} />}
      </li>))}
    </ul>)
}

export function EventView({ id }: { id: string }) {
  const { c } = useEnv()
  const card = useMemo(() => eventCard(c, id), [c, id])
  if (!card) return <Missing id={id} />
  const { v } = card, up = causeTree(card.causes, id, 'up'), down = causeTree(card.effects, id, 'down')
  return <>
    <Head eyebrow={<><span className="sw diamond" />事件{v.type_label ? ` · ${v.type_label}` : ''}<span className="dotsep" /><span className="mono">{v.id}</span></>} title={v.title}
      meta={[<span className="tag date">{card.date}</span>, card.role ? <span className={'tag' + (!card.state && /计划|预计/.test(card.role) ? ' plan' : '')}>{card.role}</span> : '', <Pills ps={card.state?.pills} />, `出现在 ${(v.docs ?? []).length} 份材料`]} />
    <StateSec state={card.state} k="as" />
    {(v.date_conflict || card.candidates.length > 0) && <Sec t="日期说法" n={card.candidates.length} aside={v.date_conflict ? '材料之间不一致，各方说法都列出' : '候选日期'}><Lines lines={card.candidates.map(l => ({ ...l, tone: v.date_conflict ? 'warn' as const : undefined }))} k="dc" /></Sec>}
    {v.date_basis && <p className="bnote"><Icon id="i-info" />日期依据：{v.date_basis}</p>}
    {(up.length > 0 || down.length > 0) && <Sec t="原因与后果" n={card.causes.length + card.effects.length} aside="图谱中的“导致”关系，向上、向下各最多 3 层">
      <div className="cz">
        {up.length > 0 && <><div className="cz-h">原因</div><CauseList nodes={up} k="cu" side="原因" /></>}
        <div className="cself"><span className="cdot" />本事件<b>{v.title}</b></div>
        {down.length > 0 && <><div className="cz-h">后果</div><CauseList nodes={down} k="cd" side="后果" /></>}
      </div>
    </Sec>}
    {card.subjects.length > 0 && <Sec t="主体" n={card.subjects.length}><Ents lines={card.subjects} /></Sec>}
    {card.mentioned.length > 0 && <Sec t="也提及" n={card.mentioned.length}><Ents lines={card.mentioned} /></Sec>}
    {card.plans.length > 0 && <Sec t="计划与实际" n={card.plans.length}><Lines lines={card.plans} k="p" /></Sec>}
    {card.related.length > 0 && <Sec t="相关说法" n={card.related.length}><Lines lines={card.related} k="rs" max={6} /></Sec>}
    {card.descriptions.length > 0 && <Sec t="各材料中的写法" n={card.descriptions.length}><Lines lines={card.descriptions} k="ds" max={6} /></Sec>}
    {card.notes.length > 0 && <Sec t="备注线索" n={card.notes.length} aside="建图时按内容匹配到这个事件的表格备注"><Lines lines={card.notes} k="n" /></Sec>}
    {card.identifiers.length > 0 && <Sec t="编号" n={card.identifiers.length}><Lines lines={card.identifiers} k="i" /></Sec>}
    <Sec t="出处" n={v.evidence.length}><Sources ev={v.evidence} k="ev" /></Sec>
  </>
}

/* ------------------------------------------------------------------ statement and identifier */

export function StatementView({ id }: { id: string }) {
  const { c } = useEnv()
  const card = useMemo(() => statementCard(c, id), [c, id])
  if (!card) return <Missing id={id} />
  const { s } = card, doc = c.g.documents.find(d => d.doc === s.doc)
  return <>
    <Head eyebrow={<><Icon id="i-ask" />说法 · {card.label}<span className="dotsep" /><span className="mono">{s.id}</span></>} title={s.text} variant="long"
      meta={[doc ? <span className="tag"><Fb format={doc.format} />{doc.file}</span> : '', <Pills ps={card.state?.pills} />]} />
    {card.context && <p className="bnote"><Icon id="i-info" />所在行：{card.context}</p>}
    <StateSec state={card.state} k="as" />
    {card.subjects.length > 0 && <Sec t="涉及对象" n={card.subjects.length}><Ents lines={card.subjects} /></Sec>}
    {card.events.length > 0 && <Sec t="相关事件" n={card.events.length}><Lines lines={card.events} k="e" /></Sec>}
    <Sec t="出处" n={s.evidence.length}><Sources ev={s.evidence} k="ev" /></Sec>
  </>
}

export function IdentifierView({ value }: { value: string }) {
  const { c } = useEnv()
  const card = useMemo(() => identifierCard(c, value), [c, value])
  if (!card) return <Missing id={value} />
  const { i } = card
  return <>
    <Head eyebrow={<><Icon id="i-hash" />编号<span className="dotsep" />{ID_STATUS[i.status ?? ''] ?? i.status ?? ''}</>} title={i.value} variant="code"
      meta={[i.occurrences != null ? `出现 ${i.occurrences} 次` : '', i.docs?.length ? `${i.docs.length} 份材料` : '']} />
    {i.status === 'reused' && <div className="callout warn"><Icon id="i-alert" /><span>同一个编号出现在不同的场景中。按编号查到的记录不一定是同一件事，请逐条核对场景和日期。</span></div>}
    {card.conflicts.length > 0 && <Sec t="登记的冲突" n={card.conflicts.length}><Lines lines={card.conflicts} k="c" /></Sec>}
    <Sec t="出现的场景" n={card.scenes.length}><Lines lines={card.scenes} k="s" max={12} /></Sec>
  </>
}

/* ------------------------------------------------------------------ overview */

export function Overview({ runIndex }: { runIndex: number }) {
  const { c, go } = useEnv()
  const land = useMemo(() => landing(c), [c])
  return <>
    <Head eyebrow={<>图谱概览<span className="dotsep" />运行 #{runIndex}<span className="dotsep" /><span className="mono">{c.g.schema}</span></>} title="从一个名字开始"
      sub="在左侧输入名称、别名、编号或事件，或从目录里挑一个对象。卡片上的每一行都带着出处，点开就能看到原文位置。" />
    <div className="kpis">{land.counts.map(x => <div key={x.label} className="kpi"><b className="num">{x.n}</b><span>{x.label}</span></div>)}</div>
    <Guide paras={land.guide} />
    <OverviewTiles />
    {land.attention.length > 0 && <Sec t="需要留意" n={land.attention.length} aside="冲突、未合并的同名、同号多用、日期不一致与缺口"><Lines lines={land.attention} k="w" max={6} /></Sec>}
    <Sec t="常见对象" n={land.top.length} aside="按提及次数">
      <div className="topents">{land.top.map(e => (
        <button key={e.id} className="tent" style={{ ['--c' as string]: famVar(e.type) }} onClick={() => go(e.id)}>
          <span className="ei"><Icon id={typeInfo(e.type).icon} /></span><span className="tent-n">{e.name}</span><small>{e.type_label} · 提及 {e.mention_count} 次</small>
        </button>))}</div>
    </Sec>
    {land.dated.length > 0 && <Sec t="按日期的事件" n={land.dated.length}><Lines lines={land.dated} k="d" max={10} timeline /></Sec>}
  </>
}

/** Folded by default (0.7.6 writes about 2,700 characters, several screens): the first line of the first paragraph,
 *  with the button beside it, keeps the overview tiles and 需要留意 in view. The choice holds while the app runs. */
let guideOpen = false
function Guide({ paras }: { paras: string[] }) {
  const [open, setOpen] = useState(guideOpen)
  const box = useRef<HTMLDivElement>(null)
  if (!paras.length) return null
  const chars = paras.reduce((n, p) => n + p.length, 0), fold = chars > 120, shown = open || !fold
  const toggle = () => {
    guideOpen = !open; setOpen(!open)
    // folding from the end of a long guide would leave the page scrolled far past it: bring its head back into view
    if (open) requestAnimationFrame(() => {
      const sec = box.current?.closest('.bsec'), sc = sec?.closest('.bsheet-scroll')
      if (sec && sc && sec.getBoundingClientRect().top < sc.getBoundingClientRect().top) sec.scrollIntoView({ block: 'start' })
    })
  }
  return <Sec t="读图说明" n={paras.length} aside={<>图谱 JSON 自带的说明 · {chars.toLocaleString('zh-CN')} 字{open && <> · <button className="guide-fold" onClick={toggle}>收起</button></>}</>}>
    <div className={'guide' + (shown ? ' open' : '')} ref={box}>
      {(shown ? paras : paras.slice(0, 1)).map((p, i) => <p key={i}>{p}</p>)}
      {fold && <button className="guide-more" aria-expanded={open} onClick={toggle}>{open ? '收起' : paras.length > 1 ? `展开全部 ${paras.length} 段` : '展开全文'}<Icon id={open ? 'i-chev-down' : 'i-chev-right'} /></button>}
    </div>
  </Sec>
}

/* ------------------------------------------------------------------ overview layer (WS3) */

const wan = (n?: number) => (n == null ? '' : n >= 10000 ? `${(n / 10000).toFixed(2).replace(/\.?0+$/, '')} 万字符` : `${n} 字符`)

/** The graph's overview layer on the landing card: one tile per section with what it lists and what it left out. */
function OverviewTiles() {
  const { c, go } = useEnv()
  const info = useMemo(() => overviewInfo(c), [c])
  if (!info) return null
  const size = info.chars != null ? `共 ${wan(info.chars)}${info.target ? `（目标 ${wan(info.target)}${info.budget ? `，上限 ${wan(info.budget)}` : ''}）` : ''}` : ''
  return <Sec t="概览层" n={info.tiles.length} aside={[`大模型读图时先看这一层`, info.version, size].filter(Boolean).join(' · ')}>
    <div className="ovtiles">{info.tiles.map(t => (
      <button key={t.key} className={'ovtile' + (t.unavailable ? ' off' : '')} title={t.purpose} onClick={() => go(OV + t.key)}>
        <span className="ovt-l">{t.label}</span>
        <span className="ovt-n"><b className="num">{t.shown}</b>{t.candidates > t.shown && <span> / {t.candidates}</span>}</span>
        <small className={t.omitted ? 'warn' : ''}>{t.unavailable ? '本阶段不提供' : t.omitted ? `省略 ${t.omitted} 条` : '候选全部列出'}</small>
      </button>))}</div>
    {info.notes.length > 0 && <p className="bnote"><Icon id="i-info" />{info.notes.join(' ')}</p>}
  </Sec>
}

/** A detail id from an overview item: opens its card when the app has one; the tooltip says what it is. */
function RefTag({ r, warn }: { r: RefChip; warn?: boolean }) {
  const { go } = useEnv()
  const cls = 'rtag' + (warn ? ' warn' : '') + (r.missing ? ' missing' : '') + (r.to ? '' : ' plain')
  return r.to ? <button className={cls} title={r.tip} onClick={() => go(r.to!)}>{r.label}</button> : <span className={cls} title={r.tip}>{r.label}</span>
}

function OvRowView({ r, k }: { r: OvRow; k: string }) {
  const { go } = useEnv()
  const [raw, setRaw] = useState(false), [allRefs, setAllRefs] = useState(false)
  const refs = allRefs ? r.refs : r.refs.slice(0, 8)
  return (
    <div className={'ln ovr' + (r.limits.length ? ' warn' : '')}>
      <div className="ln-m">
        <span className="ln-t">{r.to ? <button className="lk ln-x" onClick={() => go(r.to!)}>{r.title}</button> : <span className="ln-x">{r.title}</span>}<Pills ps={r.pills} />{r.diag && <span className="tag warn">依据缺失</span>}</span>
        {r.sub && <span className="ln-s ovr-sub">{r.sub}</span>}
        <span className="ovr-refs">
          {r.limits.map(x => <RefTag key={'l' + x.key} r={x} warn />)}
          {refs.map(x => <RefTag key={x.key} r={x} />)}
          {refs.length < r.refs.length && <button className="rtag" title="显示全部明细编号" onClick={() => setAllRefs(true)}>+{r.refs.length - refs.length}</button>}
          {r.more > 0 && <span className="ovr-more">另有 {r.more} 条证据见明细</span>}
          <button className="ovr-raw" aria-expanded={raw} onClick={() => setRaw(!raw)}>{raw ? '收起条目原文' : '条目原文'}</button>
        </span>
        {raw && <p className="ovr-text">{r.text}</p>}
      </div>
      <Chips ev={r.ev} k={k} ctx={r.pills?.length ? { text: r.title, pills: r.pills } : undefined} />
      <PinBtn text={r.title} sub={r.sub} labels={[...(r.pills ?? []).map(p => p.label), r.diag && '依据缺失']} ev={r.ev} />
    </div>
  )
}

function OvRows({ rows, k, max = 12 }: { rows: OvRow[]; k: string; max?: number }) {
  const [all, setAll] = useState(false)
  return (
    <div className="lns">
      {(all ? rows : rows.slice(0, max)).map((r, i) => <OvRowView key={i} r={r} k={`${k}${i}`} />)}
      {rows.length > max && <button className="more" onClick={() => setAll(!all)}>{all ? '收起' : `显示全部 ${rows.length} 条`}<Icon id={all ? 'i-chev-down' : 'i-chev-right'} /></button>}
    </div>
  )
}

/** One overview section: its items grouped by kind, in the builder's order (most important first). */
export function OverviewSectionView({ id }: { id: string }) {
  const { c } = useEnv()
  const key = id.slice(OV.length), v = useMemo(() => overviewSection(c, key), [c, key]), info = useMemo(() => overviewInfo(c), [c])
  if (!v) return <Missing id={id} />
  return <>
    <Head eyebrow={<>概览层<span className="dotsep" /><span className="mono">{info?.version}</span><span className="dotsep" />大模型读图时先看这一层</>} title={v.label} sub={v.purpose}
      meta={[`列出 ${v.shown} 条`, v.candidates !== v.shown ? `候选 ${v.candidates} 条` : '', v.omitted ? <span className="tag warn">省略 {v.omitted} 条</span> : '', v.shortened ? `缩短 ${v.shortened} 条` : '', `约 ${wan(v.chars)}`, v.stats ?? '']} />
    {v.unavailable && <div className="callout warn"><Icon id="i-alert" /><span>{v.unavailable}</span></div>}
    {v.omittedText && <p className="bnote"><Icon id="i-info" />{v.omittedText}{v.omittedReason ? `（原因：${v.omittedReason}）` : ''}。概览只列一部分时，未列出的不表示不存在。</p>}
    {v.groups.map(gr => <Sec key={gr.kind} t={gr.label} n={gr.rows.length}><SecCtx.Provider value={`${v.label} · ${gr.label}`}><OvRows rows={gr.rows} k={`ov-${gr.kind}-`} /></SecCtx.Provider></Sec>)}
    {!v.groups.length && !v.unavailable && <p className="bnote"><Icon id="i-info" />这一部分没有条目。</p>}
  </>
}

/** The card for an id, by kind (null = overview; `@ov:…` = a section of the graph's overview layer). */
export function CardView({ id, runIndex }: { id: string | null; runIndex: number }) {
  const { c } = useEnv()
  const k = id ? kindOf(c, id) : null
  if (!id) return <Overview runIndex={runIndex} />
  if (isOv(id)) return <OverviewSectionView id={id} />
  if (k === 'entity') return <EntityView id={id} />
  if (k === 'event') return <EventView id={id} />
  if (k === 'statement') return <StatementView id={id} />
  if (k === 'identifier') return <IdentifierView value={id} />
  return <Missing id={id} />
}

/* ------------------------------------------------------------------ copy */

/** A card as plain text with its sources (file and place), for pasting into notes or a report. */
export function cardText(c: Ctx, id: string | null, reg: Map<string, Evidence>): string {
  const cite = (ev: string[]) => ev.length ? `〔${ev.slice(0, 2).map(x => { const e = reg.get(x); return e ? `${e.file} ${e.cite}` : x }).join('；')}${ev.length > 2 ? ` 等 ${ev.length} 处` : ''}〕` : ''
  const tags = (l: Line) => [l.tag, ...(l.pills ?? []).map(p => p.label)].filter(Boolean).join('、')
  const sec = (t: string, ls: Line[]) => ls.length ? [`【${t}】`, ...ls.map(l => `- ${l.date ? l.date + ' ' : ''}${l.text}${tags(l) ? `（${tags(l)}）` : ''}${l.sub ? ` — ${l.sub}` : ''}${cite(l.ev)}`), ''] : []
  const state = (st: StateView | null) => st ? [...(st.pills.length ? [`状态：${st.pills.map(p => p.label).join('、')}`] : []), ...sec('状态与依据', st.basis)] : []
  if (isOv(id)) return ovText(c, id)
  const k = id ? kindOf(c, id) : null
  if (k === 'entity') {
    const x = entityCard(c, id!)!
    const fmt = (f: string) => FORMAT_LABEL[f] ?? f
    return [`${x.e.name}（${x.e.type_label} · ${x.e.id}）`, '', ...sec('需要留意', x.flags),
      ...sec('各材料中的名称', x.formats.flatMap(f => [...f.observed.map(o => ({ ...o, text: `${fmt(f.format)}：${o.text}` })), ...f.declared.map(o => ({ ...o, text: `${fmt(f.format)}：${o.text}` }))])),
      ...sec('编号与属性', x.facts),
      ...sec('关系', x.relations.flatMap(g => g.items.map(r => ({ text: `${g.label} ${r.dir === 'in' ? '←' : r.dir === 'out' ? '→' : '—'} ${r.otherName}`, tag: REL_STATUS[r.status] ?? r.status, sub: r.detail, ev: r.ev })))),
      ...sec('时间线', x.timeline),
      ...sec('数值', x.series.flatMap(s => s.points.map(p => ({ text: `${s.label} ${p.period} ${p.value}`, tag: p.note, ev: p.ev })))),
      ...sec('说法', x.statements.flatMap(g => g.items.map(l => ({ ...l, tag: g.label })))), ...sec('备注线索', x.notes), ...sec('编号', x.identifiers)].join('\n')
  }
  if (k === 'event') {
    const x = eventCard(c, id!)!
    const step = (s: CauseNode | (typeof x.causes)[number], dir: string): Line => ({ text: `${dir}（第 ${s.depth} 层）${s.date} ${s.title}`, tag: s.label, sub: s.detail, ev: s.ev, pills: s.pills })
    return [`${x.v.title}（事件 · ${x.v.id} · ${x.date}${x.role ? ' · ' + x.role : ''}）`, '', ...state(x.state), ...sec('日期说法', x.candidates),
      ...sec('原因与后果', [...x.causes.map(s => step(s, '原因')), ...x.effects.map(s => step(s, '后果'))]), ...sec('主体', x.subjects), ...sec('计划与实际', x.plans),
      ...sec('相关说法', x.related), ...sec('备注线索', x.notes), ...sec('出处', x.v.evidence.map(e => ({ text: reg.get(e)?.quote ?? e, ev: [e] })))].join('\n')
  }
  if (k === 'statement') {
    const x = statementCard(c, id!)!
    return [`${x.s.text}（说法 · ${x.label} · ${x.s.id}）`, '', ...state(x.state), ...sec('涉及对象', x.subjects), ...sec('相关事件', x.events), ...sec('出处', x.s.evidence.map(e => ({ text: reg.get(e)?.quote ?? e, ev: [e] })))].join('\n')
  }
  if (k === 'identifier') {
    const x = identifierCard(c, id!)!
    return [`编号 ${x.i.value}（${ID_STATUS[x.i.status ?? ''] ?? x.i.status ?? ''}）`, '', ...sec('登记的冲突', x.conflicts), ...sec('出现的场景', x.scenes)].join('\n')
  }
  const land = landing(c)
  return [`图谱概览（${c.g.schema}）`, land.counts.map(x => `${x.label} ${x.n}`).join(' · '), '', ...sec('需要留意', land.attention), ...sec('常见对象', land.top.map(e => ({ text: e.name, tag: e.type_label, ev: [] })))].join('\n')
}

/** A card's full title and kind, for the evidence notebook. */
export function cardOrigin(c: Ctx, id: string | null): { id: string | null; title: string; kind: string } {
  if (!id) return { id, title: '图谱概览', kind: '概览' }
  if (isOv(id)) return { id, title: ovLabel(id), kind: '概览层' }
  const k = kindOf(c, id)
  return { id, title: k === 'statement' ? c.st.get(id)!.text : k === 'identifier' ? `编号 ${id}` : nameOf(c, id), kind: (k && KIND_NAME[k]) || '卡片' }
}

/** Short label of a card for the history trail. */
export function cardLabel(c: Ctx, id: string | null): string {
  if (!id) return '概览'
  if (isOv(id)) return ovLabel(id)
  const k = kindOf(c, id), t = k === 'statement' ? `说法 ${id}` : k === 'identifier' ? `编号 ${id}` : nameOf(c, id)
  return t.length > 16 ? t.slice(0, 15) + '…' : t
}
