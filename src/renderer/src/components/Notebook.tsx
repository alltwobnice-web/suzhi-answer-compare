// Evidence notebook (drawer): the lines pinned from 检索 cards, in the order kept, each with its sources and the user's
// note; reorder, remove, jump back to the card or a source, and export everything as Markdown with its sources
// (shared/notebook.ts). The notebook belongs to the project and is saved on every change.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './Icons'
import { useApp } from '../state/store'
import { api } from '../lib/api'
import { evidenceMap } from '../lib/data'
import { Fb } from '../lib/ui'
import { localTime, notebookMarkdown, type Pin } from '../../../shared/notebook'

/** Local time for the file name: 20261006-1123. */
const fileStamp = () => localTime(new Date().toISOString()).replace(/[-:]/g, '').replace(' ', '-')

/** The note under a pin: typed freely, saved when typing pauses or the field is left. */
function Note({ pin }: { pin: Pin }) {
  const setNote = useApp(s => s.setNote)
  const [v, setV] = useState(pin.note), timer = useRef(0)
  useEffect(() => setV(pin.note), [pin.note])
  const commit = (x: string) => { clearTimeout(timer.current); if (x !== pin.note) setNote(pin.key, x) }
  return <textarea className="nb-note" rows={v ? Math.min(6, v.split('\n').length + 1) : 1} value={v} placeholder="笔记（你自己的话，导出时附在这一条后面）"
    onChange={e => { const x = e.target.value; setV(x); clearTimeout(timer.current); timer.current = window.setTimeout(() => commit(x), 700) }} onBlur={() => commit(v)} />
}

export function Notebook() {
  const { notesOpen, showNotes, notes, notesError, movePin, removePin, clearNotes, project, run, openCard, openEvidence, toast } = useApp()
  const reg = useMemo(() => (run?.graph ? evidenceMap(run.graph) : null), [run?.graph])
  const [confirm, setConfirm] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { if (!notesOpen) setConfirm(false) }, [notesOpen])
  useEffect(() => {
    if (!notesOpen) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest('textarea')) { e.stopPropagation(); showNotes(false) } }
    addEventListener('keydown', key, true); return () => removeEventListener('keydown', key, true)
  }, [notesOpen, showNotes])
  if (!notesOpen || !project) return null
  const md = () => notebookMarkdown(notes, { project: project.name, exportedAt: localTime(new Date().toISOString()), sample: project.sample?.graph })
  const copy = () => navigator.clipboard.writeText(md()).then(() => toast(`已复制 ${notes.length} 条笔记（Markdown）`, 'i-copy'), () => toast('无法写入剪贴板', 'i-alert'))
  const save = () => api.exportNotebook(project.id, `证据笔记_${project.name.replace(/[\\/:*?"<>|\s]+/g, '_')}_${fileStamp()}.md`, md())
    .then(r => { if (!r.canceled) toast(`已导出 ${notes.length} 条笔记：${r.path}`, 'i-check') }, e => toast(`没有导出：${(e as Error).message}`, 'i-alert'))
  const toCard = (p: Pin) => { openCard(p.card.id); showNotes(false) }
  const toSource = (p: Pin, id: string) => { openCard(p.card.id); openEvidence(id); showNotes(false) }
  return (
    <aside className="nb glass" role="dialog" aria-label="证据笔记">
      <div className="nb-h">
        <div><b>证据笔记<span className="n num">{notes.length}</span></b><small>保存在本项目中；导出为 Markdown 时带上每条的出处</small></div>
        <button className="icon-btn" onClick={() => showNotes(false)} aria-label="关闭"><Icon id="i-x" /></button>
      </div>
      {notesError && <div className="callout warn nb-err"><Icon id="i-alert" /><span>笔记文件无法读取，为免覆盖已停止保存：{notesError}</span></div>}
      <div className="nb-b scroll" ref={list}>
        {notes.length === 0 && <div className="nb-empty"><Icon id="i-bookmark" /><p>在“检索”页的卡片上，把指针移到一行，点右侧的书签，这一行就会连同它的出处记到这里。</p><p>可以给每条写笔记、调整顺序，最后导出为 Markdown，用于人工评测或整理答案。</p></div>}
        {notes.map((p, i) => {
          const other = run && p.run.id !== run.record.id
          return (
            <article key={p.key} className="nb-item">
              <div className="nb-top">
                <button className="nb-card" title="在检索页打开这张卡片" onClick={() => toCard(p)}><span className="nb-kind">{p.card.kind}</span><span className="nb-title">{p.card.title}</span></button>
                <span className="nb-acts">
                  <button className="icon-btn" disabled={i === 0} onClick={() => movePin(p.key, -1)} title="上移" aria-label="上移"><Icon id="i-chev-down" className="i flip" /></button>
                  <button className="icon-btn" disabled={i === notes.length - 1} onClick={() => movePin(p.key, 1)} title="下移" aria-label="下移"><Icon id="i-chev-down" /></button>
                  <button className="icon-btn" onClick={() => removePin(p.key)} title="从笔记中取出" aria-label="从笔记中取出"><Icon id="i-x" /></button>
                </span>
              </div>
              <div className="nb-sec">{p.section}{other && <span className="tag">来自运行 #{p.run.index}</span>}</div>
              <p className="nb-text">{p.date && <span className="nb-date num">{p.date}</span>}{p.text}{p.labels.map(l => <span key={l} className="tag">{l}</span>)}</p>
              {p.sub && <p className="nb-sub">{p.sub}</p>}
              <div className="nb-srcs">{p.sources.map(s => {
                const here = !other || !!reg?.has(s.id)
                return <button key={s.id} className="nb-src" disabled={!here} title={here ? '在阅读栏打开' : '当前运行的图谱中没有这条证据'} onClick={() => toSource(p, s.id)}>
                  <span className="nb-loc">{s.format && <Fb format={s.format} />}<span className="nb-file">{s.file || s.id}</span><span className="nb-cite">· {s.cite}</span></span>
                  {s.quote && <span className="nb-q">{s.quote}</span>}
                </button>
              })}{!p.sources.length && <span className="nb-none">这一行在图谱中没有直接的证据编号</span>}</div>
              <Note pin={p} />
            </article>)
        })}
      </div>
      <div className="nb-f">
        {confirm
          ? <><span className="nb-ask">清空全部 {notes.length} 条笔记？不能撤销。</span><button className="btn sm secondary" onClick={() => setConfirm(false)}>取消</button><button className="btn sm danger" onClick={() => { clearNotes(); setConfirm(false) }}>清空</button></>
          : <><button className="btn sm ghost" disabled={!notes.length} onClick={() => setConfirm(true)}>清空…</button><span className="grow" />
            <button className="btn sm secondary" disabled={!notes.length} onClick={() => void copy()}><Icon id="i-copy" />复制 Markdown</button>
            <button className="btn sm primary" disabled={!notes.length} onClick={() => void save()}><Icon id="i-download" />导出 Markdown…</button></>}
      </div>
    </aside>
  )
}
