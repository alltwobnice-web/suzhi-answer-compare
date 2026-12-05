// Graph size panel: how much of the graph JSON each section takes, and the rough token count against the model's
// 1M context. Numbers come from shared/graphSize.ts (the same counts as the backend's tools/validation/size_report.py),
// measured in the main process's worker thread. Another graph can be picked to compare with (a candidate against the
// accepted output); "复制为 Markdown" gives a report in size_report.py's layout for handoffs.
import { useEffect, useMemo, useState } from 'react'
import { Icon } from './Icons'
import { useApp } from '../state/store'
import { api } from '../lib/api'
import type { GraphSize, SizeSection } from '../../../shared/graphSize'

/** Model context answered by the organisers (官方答复 1): 1M tokens. */
export const CONTEXT = 1_000_000
const LABEL: Record<string, string> = {
  schema: '版本', generator: '生成信息', reading_guide: '读图说明', assertion_rules: '状态规则', overview: '概览层', documents: '材料清单',
  entities: '实体', relations: '关系', events: '事件', metrics: '指标', records: '表格记录', statements: '说法', notes: '备注线索',
  observations: '观察', identifiers: '编号', conflicts: '冲突', uncertain: '待确认', derivations: '推导', tables: '表格', gaps: '缺口',
  summary: '计数', evidence: '证据'
}
const FIELD: Record<string, string> = {
  loc: '结构化位置', quote: '引文', cite: '文字位置', kind: '类型', id: '编号', table: '所在表格', column: '所在列', doc: '材料',
  flags: '标记', sentence_offset: '句内偏移', block: '块'
}
/** Overview layer: internal target from the technical plan (0d: 8 万字符为内部目标), as size_report.py's default budget. */
const OV_TARGET = 80_000

const n0 = (x: number) => x.toLocaleString('en')
const wan = (x: number) => x >= 10_000 ? `${(x / 10_000).toFixed(1)} 万` : n0(x)
const pct = (x: number, of: number, d = 1) => of ? `${(x / of * 100).toFixed(d)}%` : '—'
const delta = (cur: number, base?: number) => {
  if (base == null) return null
  const d = cur - base
  return <span className={'sz-d' + (d > 0 ? ' up' : d < 0 ? ' down' : '')}>{d > 0 ? '+' : d < 0 ? '−' : '±'}{n0(Math.abs(d))}{base ? `（${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d / base * 100).toFixed(1)}%）` : ''}</span>
}

/** Sizes by project/run, kept while the app runs (the main process also keeps them while the file is unchanged). */
const cache = new Map<string, GraphSize>()
export function useGraphSize(): { size: GraphSize | null; error: string | null } {
  const { project, run } = useApp()
  const key = project && run?.graph ? `${project.id}/${run.record.id}` : null
  const [state, setState] = useState<{ key: string | null; size: GraphSize | null; error: string | null }>({ key: null, size: null, error: null })
  useEffect(() => {
    if (!key) return
    if (cache.has(key)) { setState({ key, size: cache.get(key)!, error: null }); return }
    let live = true
    api.graphSize(project!.id, run!.record.id).then(s => { cache.set(key, s); if (live) setState({ key, size: s, error: null }) }, e => { if (live) setState({ key, size: null, error: (e as Error).message }) })
    return () => { live = false }
  }, [key])
  return state.key === key ? { size: state.size, error: state.error } : { size: null, error: null }
}

/** size_report.py's Markdown layout, so the text can go straight into a backend handoff. */
function markdown(m: GraphSize, title: string, b?: { size: GraphSize; path: string }): string {
  const pair = (cur: number | null, base: number | null | undefined) => {
    if (base === undefined) return cur == null ? '—' : n0(cur)
    if (cur == null) return `— (原 ${base == null ? '—' : n0(base)})`
    if (base == null) return n0(cur)
    const d = cur - base
    return `${n0(cur)}（原 ${n0(base)}，${d >= 0 ? '+' : ''}${d}${base ? ` ${d >= 0 ? '+' : ''}${(d / base * 100).toFixed(0)}%` : ''}）`
  }
  const B = b?.size
  const out = ['# 图谱体积报告', '', `图谱：${title}`, ...(b ? [`对照：${b.path}`] : []), '', '| 项目 | 数值 |', '|---|---|',
    `| 文件字节数 | ${pair(m.fileBytes, B?.fileBytes)} |`, `| 文件字符数 | ${pair(m.fileChars, B?.fileChars)} |`,
    `| 去掉排版后的字符数 | ${pair(m.compact.chars, B?.compact.chars)} |`, `| 粗估token数 | ${pair(m.compact.tokens, B?.compact.tokens)} |`,
    '', '## 各部分（去掉排版后的字符数）', '', '| 部分 | 字符数 | 占比 | 条数 |', '|---|---|---|---|']
  const keys = [...new Set([...m.sections.map(s => s.key), ...(B?.sections.map(s => s.key) ?? [])])]
  for (const k of keys) {
    const c = m.sections.find(s => s.key === k), o = B?.sections.find(s => s.key === k)
    out.push(`| ${k} | ${pair(c?.chars ?? null, B ? o?.chars ?? null : undefined)} | ${c?.chars ? pct(c.chars, m.compact.chars) : '—'} | ${pair(c?.count ?? null, B ? o?.count ?? null : undefined)} |`)
  }
  out.push('', '## 证据条目的字段（字符数）', '', '| 字段 | 字符数 |', '|---|---|')
  for (const f of m.evidence?.fields ?? []) out.push(`| ${f.key} | ${pair(f.chars, B ? B.evidence?.fields.find(x => x.key === f.key)?.chars ?? null : undefined)} |`)
  if (m.evidence) out.push('', `引文正文 ${n0(m.evidence.quoteText)} 字符；其余元数据 ${n0(m.evidence.metadata)} 字符，占全图 ${pct(m.evidence.metadata, m.compact.chars)}。`)
  out.push('', '## 概览层', '')
  if (!m.overview) out.push('没有概览层。')
  else {
    const t = m.overview.reduce((x, o) => x + o.chars, 0)
    out.push(`合计 ${n0(t)} 字符，预算 ${n0(OV_TARGET)}：${t > OV_TARGET ? '超出' : '在预算内'}。`, '', '| 部分 | 字符数 |', '|---|---|', ...m.overview.map(o => `| ${o.key} | ${n0(o.chars)} |`))
  }
  out.push('', '粗估 token：每个汉字（U+4E00–U+9FFF）1 个，其余每 3.5 个字符 1 个，与 tools/validation/size_report.py 相同；不是某个模型的实测值。')
  return out.join('\n') + '\n'
}

function Bar({ v, of }: { v: number; of: number }) {
  return <span className="sz-bar" aria-hidden="true"><i style={{ width: `${Math.max(v ? 1.5 : 0, Math.min(100, v / of * 100))}%` }} /></span>
}

export function SizePanel() {
  const { sizeOpen, closeSize, project, run, toast } = useApp()
  const { size: m, error } = useGraphSize()
  const [base, setBase] = useState<{ size: GraphSize; path: string } | null>(null)
  const [sort, setSort] = useState<'size' | 'file'>('size')
  useEffect(() => {
    if (!sizeOpen) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); closeSize() } }
    addEventListener('keydown', key, true); return () => removeEventListener('keydown', key, true)
  }, [sizeOpen, closeSize])
  useEffect(() => setBase(null), [run?.record.id])
  const rows = useMemo(() => (m ? (sort === 'size' ? [...m.sections].sort((a, b) => b.chars - a.chars) : m.sections) : []), [m, sort])
  if (!sizeOpen || !project || !run?.graph) return null
  const g = run.graph, B = base?.size
  const title = project.sample ? project.sample.graph : `${project.name} · 运行 #${run.index}`
  const pick = () => api.pickSizeBase().then(r => { if (!r.canceled && r.size) setBase({ size: r.size, path: r.path! }) }, e => toast(`没有读取对照图谱：${(e as Error).message}`, 'i-alert'))
  const copy = () => m && navigator.clipboard.writeText(markdown(m, title, base ?? undefined)).then(() => toast('已复制体积报告（Markdown）', 'i-copy'), () => toast('无法写入剪贴板', 'i-alert'))
  const sec = (s: SizeSection) => B?.sections.find(x => x.key === s.key)
  const ovTotal = m?.overview?.reduce((x, o) => x + o.chars, 0) ?? 0
  const share = m ? m.compact.tokens / CONTEXT : 0
  return (
    <div className="sz-scrim" onPointerDown={e => { if (e.target === e.currentTarget) closeSize() }}>
      <div className="sz-pop" role="dialog" aria-label="图谱体积" tabIndex={-1}>
        <div className="sz-h">
          <div><b>图谱体积</b><small>{project.name} · 运行 #{run.index} · {g.schema} · {String(g.generator?.builder ?? '')}</small></div>
          <button className="btn sm ghost" onClick={() => void pick()} disabled={!m}><Icon id="i-layers" />{base ? '换一份对照' : '与另一份图谱对照…'}</button>
          <button className="btn sm ghost" onClick={() => void copy()} disabled={!m}><Icon id="i-copy" />复制为 Markdown</button>
          <button className="icon-btn" onClick={closeSize} aria-label="关闭"><Icon id="i-x" /></button>
        </div>
        <div className="sz-b scroll">
          {error && <div className="callout warn"><Icon id="i-alert" /><span>无法计算体积：{error}</span></div>}
          {!m && !error && <p className="sz-wait">正在计算…</p>}
          {m && <>
            {base && <p className="sz-base"><Icon id="i-layers" />对照：<span className="mono" title={base.path}>{base.path}</span><button className="link" onClick={() => setBase(null)}>取消对照</button></p>}
            <div className="sz-hero">
              <div className="sz-big"><span className="sz-fig">≈ {wan(m.compact.tokens)}</span><span className="sz-unit">token（粗估）</span>{delta(m.compact.tokens, B?.compact.tokens)}</div>
              <div className="sz-meter" role="meter" aria-valuemin={0} aria-valuemax={CONTEXT} aria-valuenow={m.compact.tokens} aria-label="粗估 token 占模型上下文">
                <i className={share > 1 ? 'over' : ''} style={{ width: `${Math.min(100, share * 100)}%` }} />
              </div>
              <div className="sz-scale"><span>0</span><span>{share > 1 ? `超出上下文 ${wan(m.compact.tokens - CONTEXT)} token` : `占 1M 上下文的 ${pct(m.compact.tokens, CONTEXT, 0)}，余约 ${wan(CONTEXT - m.compact.tokens)}`}</span><span>1M</span></div>
              <div className="sz-facts">
                <span>文件 <b>{(m.fileBytes / 1048576).toFixed(2)} MB</b>{delta(m.fileBytes, B?.fileBytes)}</span>
                <span>{wan(m.fileChars)} 字符</span>
                <span>去掉排版 <b>{wan(m.compact.chars)}</b> 字符{delta(m.compact.chars, B?.compact.chars)}</span>
                <span>汉字 {pct(m.compact.cjk, m.compact.chars, 0)}</span>
              </div>
              <p className="sz-note">粗估：每个汉字 1 个 token，其余每 3.5 个字符 1 个（与后端 tools/validation/size_report.py 相同），不是某个模型的实测值；字节数、字符数也都不是 token 数。1M 是组委会答复的模型最大上下文；实际放进上下文的内容还取决于提示词和工具怎样截取。</p>
            </div>

            <section className="sz-sec">
              <h3>各部分<span className="aside">去掉排版后的字符数 · 占全图的比例 · 粗估 token</span>
                <span className="sz-sort"><button className={sort === 'size' ? 'on' : ''} onClick={() => setSort('size')}>按大小</button><button className={sort === 'file' ? 'on' : ''} onClick={() => setSort('file')}>按文件顺序</button></span></h3>
              <table className="sz-t">
                <thead><tr><th>部分</th><th className="r">字符</th><th className="w">占比</th><th className="r">条数</th><th className="r">≈ token</th>{B && <th className="r">比对照</th>}</tr></thead>
                <tbody>{rows.map(s => (
                  <tr key={s.key} className={s.key === 'evidence' ? 'hot' : ''}>
                    <td><span className="sz-k">{LABEL[s.key] ?? s.key}</span><span className="mono sz-raw">{s.key}</span></td>
                    <td className="r num">{n0(s.chars)}</td>
                    <td className="w"><Bar v={s.chars} of={m.compact.chars} /><span className="num">{pct(s.chars, m.compact.chars)}</span></td>
                    <td className="r num">{s.count == null ? '—' : n0(s.count)}</td>
                    <td className="r num">{n0(s.tokens)}</td>
                    {B && <td className="r">{sec(s) ? delta(s.chars, sec(s)!.chars) : <span className="sz-d up">新增</span>}</td>}
                  </tr>))}
                  {B?.sections.filter(o => !m.sections.some(s => s.key === o.key)).map(o => <tr key={o.key}><td><span className="sz-k">{LABEL[o.key] ?? o.key}</span><span className="mono sz-raw">{o.key}</span></td><td className="r num">—</td><td className="w" /><td className="r num">—</td><td className="r num">—</td><td className="r"><span className="sz-d down">对照有，本图没有（{n0(o.chars)}）</span></td></tr>)}
                </tbody>
              </table>
            </section>

            {m.evidence && <section className="sz-sec">
              <h3>证据<span className="aside">{n0(m.evidence.entries)} 条；每条的引文与其余字段</span></h3>
              <div className="sz-split">
                <div><b className="sz-fig2">{pct(m.evidence.metadata, m.compact.chars)}</b><span>证据元数据：除引文正文外的编号、位置、类型、所在表格等，{n0(m.evidence.metadata)} 字符{B?.evidence && delta(m.evidence.metadata, B.evidence.metadata)}</span></div>
                <div><b className="sz-fig2">{pct(m.evidence.quoteText, m.compact.chars)}</b><span>引文正文 {n0(m.evidence.quoteText)} 字符{B?.evidence && delta(m.evidence.quoteText, B.evidence.quoteText)}</span></div>
              </div>
              <table className="sz-t">
                <thead><tr><th>字段</th><th className="r">字符</th><th className="w">占全图</th>{B && <th className="r">比对照</th>}</tr></thead>
                <tbody>{m.evidence.fields.map(f => { const o = B?.evidence?.fields.find(x => x.key === f.key); return (
                  <tr key={f.key}><td><span className="sz-k">{FIELD[f.key] ?? f.key}</span><span className="mono sz-raw">{f.key}</span></td><td className="r num">{n0(f.chars)}</td><td className="w"><Bar v={f.chars} of={m.compact.chars} /><span className="num">{pct(f.chars, m.compact.chars)}</span></td>{B && <td className="r">{o ? delta(f.chars, o.chars) : <span className="sz-d up">新增</span>}</td>}</tr>) })}</tbody>
              </table>
              <p className="sz-note">字段的字符数含字段名（"字段":值），与 size_report.py 一致，所以合计比证据部分略多。</p>
            </section>}

            <section className="sz-sec">
              <h3>概览层<span className="aside">{m.overview ? `合计 ${n0(ovTotal)} 字符，内部目标 ${n0(OV_TARGET)}：${ovTotal > OV_TARGET ? `超出 ${n0(ovTotal - OV_TARGET)}` : '在目标内'}` : '这份图谱没有概览层'}</span></h3>
              {m.overview && <table className="sz-t">
                <thead><tr><th>部分</th><th className="r">字符</th><th className="w">占概览层</th></tr></thead>
                <tbody>{m.overview.map(o => <tr key={o.key}><td><span className="mono">{o.key}</span></td><td className="r num">{n0(o.chars)}</td><td className="w"><Bar v={o.chars} of={ovTotal} /><span className="num">{pct(o.chars, ovTotal)}</span></td></tr>)}</tbody>
              </table>}
            </section>
          </>}
        </div>
      </div>
    </div>
  )
}
