// Evidence reader: renders the parser's IR around one evidence id, shaped like its source format
// (PDF page, slide, Word section, spreadsheet grid, image). It is a reading view built from the
// parse output, not a rendering of the original file, and it says so.
import { Component, useEffect, useState, type ReactNode } from 'react'
import { Icon } from './Icons'
import { useApp } from '../state/store'
import { api, runUrl } from '../lib/api'
import { Fb } from '../lib/ui'
import { Pills } from './Pills'
import type { Pill } from '../lib/assert'
import type { Evidence, IrBlock, IrDoc, IrTable } from '../lib/model'

const irCache = new Map<string, IrDoc>()
const ID = /^(D\d+):(?:b(\d+)(?:~(\d+)|#h(\d+))?|t(\d+):r(\d+)(?::(.+))?)$/
export interface Cite { id: string; doc: string; file: string; format: string; cite: string; quote: string; loc?: Record<string, any> }

function Sentence({ text, from, hl }: { text: string; from?: number; hl: boolean }) {
  if (!hl) return <>{text}</>
  if (from == null || from >= text.length) return <span className="hlx">{text}</span>
  const rest = text.slice(from), end = rest.search(/[。！？；!?;]/), stop = end < 0 ? text.length : from + end + 1
  return <>{text.slice(0, from)}<span className="hlx">{text.slice(from, stop)}</span>{text.slice(stop)}</>
}

function Table({ t, row, col, max = 40 }: { t: IrTable; row?: number; col?: string; max?: number }) {
  const i = row != null ? t.rows.findIndex(r => r.row === row) : -1
  const from = Math.max(0, Math.min(i - 8, t.rows.length - max)), rows = t.rows.slice(from, from + max)
  return (
    <table className="dtab">
      {t.title && <caption>{t.title}</caption>}
      <thead><tr>{t.columns.map(c => <th key={c.key}>{c.name}</th>)}</tr></thead>
      <tbody>{rows.map(r => (
        <tr key={r.row} className={r.row === row ? 'hlrow' + (col ? '' : ' hl-target') : ''}>
          {t.columns.map(c => { const cell = r.cells.find(x => x.col === c.key); return <td key={c.key} className={r.row === row && c.key === col ? 'hlcell hl-target' : ''}>{cell?.text ?? ''}</td> })}
        </tr>))}</tbody>
    </table>
  )
}

function Sheet({ t, row, col }: { t: IrTable; row?: number; col?: string }) {
  const i = row != null ? t.rows.findIndex(r => r.row === row) : 0
  const rows = t.rows.slice(Math.max(0, i - 6), Math.max(0, i - 6) + 14)
  const target = t.rows[i]?.cells.find(c => c.col === col) ?? t.rows[i]?.cells[0]
  return (
    <div className="xl">
      <div className="xl-bar"><span className="xl-ref">{col && row != null ? `${col}${row}` : row != null ? `行 ${row}` : '—'}</span><span className="xl-fx">fx</span><span className="xl-val">{target?.text ?? ''}</span><span className="xl-flag">单元格显示文本</span></div>
      <div className="xl-wrap"><table>
        <thead><tr><th />{t.columns.map(c => <th key={c.key}>{/^[A-Z]{1,3}$/.test(c.key) ? c.key : c.key.replace(/^c/, '')}</th>)}</tr></thead>
        <tbody>
          <tr className="hdr"><td className="rn">{(t.loc?.header_rows as number[] | undefined)?.[0] ?? ''}</td>{t.columns.map(c => <td key={c.key}>{c.name}</td>)}</tr>
          {rows.map(r => (
            <tr key={r.row} className={r.row === row ? 'hlrow' + (col ? '' : ' hl-target') : ''}>
              <td className="rn">{r.row}</td>
              {t.columns.map(c => { const cell = r.cells.find(x => x.col === c.key); return <td key={c.key} className={r.row === row && c.key === col ? 'hlcell hl-target' : ''}>{cell?.text ?? ''}</td> })}
            </tr>))}
        </tbody>
      </table></div>
      <div className="xl-tabs"><span className="xl-tab on">{String(t.loc?.sheet ?? '')}</span><span className="xl-tab">{String(t.loc?.range ?? '')}</span></div>
    </div>
  )
}

function DocView({ ir, cite, project, run }: { ir: IrDoc; cite: Cite; project: string; run: string }) {
  const m = cite.id.match(ID)
  const blockId = m?.[2] ? `${m[1]}:b${m[2]}` : null, sent = m?.[3] != null ? +m[3] : undefined, hidden = m?.[4] != null
  const tableId = m?.[5] ? `${m[1]}:t${m[5]}` : null, row = m?.[6] ? +m[6] : undefined, col = m?.[7]
  const target = blockId ? ir.blocks.find(b => b.id === blockId) : undefined, table = tableId ? ir.tables.find(t => t.id === tableId) : undefined
  const noise = (b: IrBlock) => b.type === 'table' || b.flags?.some(f => f.startsWith('noise:'))
  const blk = (b: IrBlock, dimOthers = false) => b.type === 'heading'
    ? <h5 key={b.id} className={b.id === blockId ? 'hl-target' : ''}><Sentence text={b.text ?? ''} from={sent} hl={b.id === blockId} /></h5>
    : <div key={b.id} className={'blk' + (b.id === blockId ? ' hl-target' : dimOthers && blockId ? ' dim' : '')}><span className="bid">{b.id.split(':')[1]}</span><Sentence text={b.text ?? ''} from={sent} hl={b.id === blockId} />{b.id === blockId && hidden && <span className="tag" style={{ marginLeft: 6 }}>隐藏文字</span>}</div>
  const loc = (target?.loc ?? table?.loc ?? cite.loc ?? {}) as Record<string, any>
  const fmt = ir.doc.format
  if (fmt === 'xlsx' && table) return <Sheet t={table} row={row} col={col} />
  if (fmt === 'pdf') {
    const page = loc.page ?? (loc.pages as number[] | undefined)?.[0]
    const blocks = ir.blocks.filter(b => b.loc?.page === page && b.type !== 'page' && !noise(b)), tables = ir.tables.filter(t => (t.loc?.pages as number[] | undefined)?.includes(page))
    return <div className="page"><div className="page-hd"><span>{ir.doc.file}</span><span>第 {page ?? '?'} 页</span></div>{blocks.map(b => blk(b))}{tables.map(t => <Table key={t.id} t={t} row={t.id === tableId ? row : undefined} col={t.id === tableId ? col : undefined} />)}</div>
  }
  if (fmt === 'pptx') {
    const slide = loc.slide
    const blocks = ir.blocks.filter(b => b.loc?.slide === slide && !noise(b) && b.type !== 'slide'), tables = ir.tables.filter(t => t.loc?.slide === slide)
    return <div className="slide">{blocks.map(b => blk(b, true))}{tables.map(t => <Table key={t.id} t={t} row={t.id === tableId ? row : undefined} col={t.id === tableId ? col : undefined} max={12} />)}<span className="slide-no">第 {slide ?? '?'} 页幻灯片</span></div>
  }
  if (fmt === 'docx' || fmt === 'text') {
    const sec = (loc.section as string[] | undefined) ?? [], prefix = sec.slice(0, 2).join('/')
    // header and footer blocks carry no loc: they stay out of the section view
    const inSec = (l?: Record<string, any>) => !!l && ((l.section as string[] | undefined) ?? []).slice(0, 2).join('/') === prefix
    const blocks = ir.blocks.filter(b => inSec(b.loc) && !noise(b)), tables = ir.tables.filter(t => inSec(t.loc))
    return <div className="page"><div className="page-hd"><span>{ir.doc.file}</span><span>{sec.slice(1).join(' › ') || '按章节'}</span></div>{blocks.map(b => blk(b))}{tables.map(t => <Table key={t.id} t={t} row={t.id === tableId ? row : undefined} col={t.id === tableId ? col : undefined} />)}</div>
  }
  if (fmt === 'image') {
    const i = ir.blocks.findIndex(b => b.id === blockId), near = ir.blocks.slice(Math.max(0, i - 6), Math.max(0, i - 6) + 14)
    return <><img className="rd-img" src={runUrl(project, run, `stage1/vision/${ir.doc.doc_id}/source.png`)} alt={ir.doc.file} onError={e => (e.currentTarget.style.display = 'none')} /><div className="page" style={{ marginTop: 12 }}>{near.map(b => blk(b))}</div></>
  }
  if (table) return <Table t={table} row={row} col={col} />
  const i = ir.blocks.findIndex(b => b.id === blockId)
  return <div className="page">{ir.blocks.slice(Math.max(0, i - 8), i + 9).map(b => blk(b))}</div>
}

/** A reading view that fails to draw stays inside the reader: the place and the quote above it still show. */
class DocBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  render() { return this.state.error ? <div className="callout warn"><Icon id="i-alert" /><span>这份文档的阅读视图显示时出错（{this.state.error.message}）。上方的位置与原文摘录不受影响，也可以用系统程序打开原文件查看。</span></div> : this.props.children }
}

/** `context`: the card line whose chip opened this place, shown with its states (hkg-graph/2.1). */
export function Reader({ cite, onClose, context }: { cite: Cite; onClose(): void; context?: { text: string; pills: Pill[] } }) {
  const { project, run } = useApp()
  const [ir, setIr] = useState<IrDoc | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => {
    if (!project || !run) return
    const key = `${project.id}/${run.record.id}/${cite.doc}`
    setErr(false)
    if (irCache.has(key)) { setIr(irCache.get(key)!); return }
    setIr(null)
    void api.ir(project.id, run.record.id, cite.doc).then(x => { if (x) { irCache.set(key, x); setIr(x) } else setErr(true) })
  }, [project, run, cite.doc])
  useEffect(() => {
    const body = document.getElementById('rdBody'), t = body?.querySelector<HTMLElement>('.hl-target')
    if (!body || !t) return
    const br = body.getBoundingClientRect(), tr = t.getBoundingClientRect()
    body.scrollTop = Math.max(0, body.scrollTop + tr.top - br.top - br.height / 2 + tr.height / 2)
    const xw = t.closest<HTMLElement>('.xl-wrap'); if (xw) xw.scrollLeft = Math.max(0, t.offsetLeft - xw.clientWidth / 2 + t.offsetWidth / 2)
  }, [ir, cite.id])
  if (!project || !run) return null
  let content: ReactNode = <div className="dsk"><span className="sk" /><span className="sk" style={{ width: '70%' }} /><span className="sk" style={{ width: '85%' }} /></div>
  if (err) content = <p className="muted">这份材料没有可用的阅读视图。</p>
  else if (ir) content = <DocBoundary><DocView ir={ir} cite={cite} project={project.id} run={run.record.id} /></DocBoundary>
  return (
    <>
      <div className="rd-h">
        <div className="rd-top"><Fb format={cite.format} /><span className="rd-file">{cite.file}</span><span className="mono muted">{cite.doc}</span><span className="grow" />
          <button className="icon-btn" title="用系统默认程序打开原文件（只读副本）" onClick={() => void window.suzhi.openMaterial(project.id, cite.file)}><Icon id="i-link" /></button>
          <button className="icon-btn" title="关闭阅读栏" onClick={onClose}><Icon id="i-x" /></button></div>
        <div className="rd-crumb"><span className="last">{cite.cite}</span></div>
        {context && <div className="rd-ctx"><span className="muted">出处所属</span><span className="rd-ctx-t">{context.text}</span><Pills ps={context.pills} /></div>}
        <div className="rd-quote">{cite.quote}</div>
        <div className="rd-note"><Icon id="i-info" /><span>下方是解析结果生成的阅读视图，不是原文件的渲染。打开原文件后请按上方位置查找，应用不提供精确跳转。</span></div>
      </div>
      <div className="rd-body scroll" id="rdBody"><div className="rd-label">阅读视图 · 证据 {cite.id}</div>{content}</div>
    </>
  )
}

/** Evidence as the reader needs it, from the graph's evidence registry (file and format already filled in). */
export function toCite(id: string, ev?: Evidence): Cite | null {
  return ev ? { id, doc: ev.doc, file: ev.file, format: ev.format, cite: ev.cite, quote: ev.quote, loc: ev.loc as Record<string, any> | undefined } : null
}
