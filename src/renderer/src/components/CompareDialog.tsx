import { useLayoutEffect, useRef, useState } from 'react'
import { RELATION_LABEL } from '../../../shared/compare'
import { compareMarkdown, STATUS_LABEL } from '../../../shared/compareNotebook'
import { localTime } from '../../../shared/notebook'
import { deleteSaved, exportNotes, label, loadNotes, notify, openSaved, panel, report, savePins, showHistory, slots, sourceLabel, useCompare } from '../state/compare'
import { CompareReader } from './CompareCards'
import { Icon } from './Icons'

function History() {
  const { history, error } = useCompare()
  const [confirm, setConfirm] = useState<string | null>(null)
  if (!history) return <div className="nb-b">{error ? <button className="btn secondary" onClick={() => void showHistory()}>重新读取</button> : '正在读取已保存对照…'}</div>
  return <div className="nb-b scroll">{history.length === 0 ? <p>还没有已保存对照。</p> :
    history.map(row => <article className="nb-item" key={row.key}>
      <button className="cmp-history-open" onClick={() => void openSaved(row.key)}><strong>{row.issue}</strong>
        <span>已保存结果 · 创建于 {localTime(row.createdAt)} · 模型 {row.model.id}</span><small>{row.count} 个议题 · 打开阅读</small></button>
      <div className="cmp-row">{confirm === row.key ? <><span>删除这次对照？</span>
        <button className="btn secondary sm" onClick={() => setConfirm(null)}>取消</button>
        <button className="btn danger sm" onClick={() => void deleteSaved(row.key)}>确认删除</button></> :
        <button className="btn ghost sm" onClick={() => setConfirm(row.key)}>删除</button>}</div>
    </article>)}</div>
}

function Notes() {
  const { pins, noteError } = useCompare()
  if (pins === null) return <div className="nb-b">{noteError ? <button className="btn secondary" onClick={() => void loadNotes()}>重新读取笔记</button> : '正在读取对照笔记…'}</div>
  function move(index: number, step: number) {
    const next = [...pins!]
    next.splice(index + step, 0, ...next.splice(index, 1))
    void savePins(next)
  }
  const md = () => compareMarkdown(pins)
  return <>
    {noteError && <button className="btn secondary" onClick={() => void savePins(pins)}>重试保存笔记</button>}
    <div className="nb-b scroll">{!pins.length && <p className="muted">点议题卡片上的书签，可将判断和两侧引文记在这里。</p>}
      {pins.map((p, i) => <article key={p.key} className="nb-item">
        <div className="nb-top"><strong className="nb-title">{p.card.issue}</strong><span className="nb-acts">
          <button className="icon-btn" aria-label="上移" disabled={!i} onClick={() => move(i, -1)}><Icon id="i-chev-down" className="i flip" /></button>
          <button className="icon-btn" aria-label="下移" disabled={i + 1 === pins.length} onClick={() => move(i, 1)}><Icon id="i-chev-down" /></button>
          <button className="icon-btn" aria-label="从笔记中取出" onClick={() => void savePins(pins.filter(pin => pin.key !== p.key))}><Icon id="i-x" /></button>
        </span></div>
        <p className="nb-sec">{RELATION_LABEL[p.card.relation]} · {STATUS_LABEL[p.card.status]} · 记于 {localTime(p.at)}</p>
        {slots.map(slot => <div key={slot} className="nb-src"><b>{label(slot)} · {sourceLabel(p.sources[slot].kind)}</b>
          <span>{p.card[slot].claim || '没有就此表态'}</span>
          {p.card[slot].quotes.map(q => <span key={[q.para, q.start, q.end].join('-')}>「{q.text}」</span>)}</div>)}
        <textarea className="nb-note" aria-label="用户笔记" placeholder="写下你的笔记" value={p.note}
          onChange={e => void savePins(pins.map(pin => pin.key === p.key ? { ...pin, note: e.target.value } : pin))} />
      </article>)}</div>
    <div className="nb-f"><button className="btn secondary" disabled={!pins.length}
      onClick={() => void navigator.clipboard.writeText(md()).then(() => notify('已复制对照笔记'), () => report('无法写入剪贴板，请使用导出 Markdown。'))}>复制 Markdown</button>
      <button className="btn primary" disabled={!pins.length} onClick={() => void exportNotes(md())}>导出 Markdown…</button></div>
  </>
}

export function CompareDialog() {
  const { panel: active, reader, notice, error, noteError } = useCompare()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  const title = active === 'notes' ? '对照笔记' : active === 'history' ? '已保存对照' : reader?.card.issue
  return <dialog ref={dialog} className={'cmp-dialog ' + (active === 'reader' ? 'cmp-wide' : 'cmp-drawer')} aria-label={title}
    onCancel={e => { e.preventDefault(); panel(null) }}>
    <div className="nb-h"><h2>{title}</h2><button className="icon-btn" aria-label="关闭" onClick={() => panel(null)}><Icon id="i-x" /></button></div>
    {error && <p role="alert" className="cmp-error">{error}</p>}
    {active === 'notes' && noteError && <p role="alert" className="cmp-error">{noteError}</p>}
    {notice && <p className="cmp-notice" role="status">{notice}</p>}
    {active === 'notes' && <Notes />}
    {active === 'history' && <History />}
    {reader && <div className="cmp-grid cmp-reading">{slots.map(slot =>
      <CompareReader key={slot} side={reader.saved[slot]} slot={slot} quotes={reader.card[slot].quotes} />)}</div>}
  </dialog>
}
