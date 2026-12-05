import { useEffect, useRef } from 'react'
import { canonicalQuestionUrl, type SideText } from '../../../shared/compare'
import demo from '../../../shared/compareDemo.json'
import { localTime } from '../../../shared/notebook'
import {
  edit, fetchPage, loadDemo, loadNotes, openAnswer, panel, pick, returnToInputs, runCompare,
  setUrl, showHistory, slots, label, sourceLabel, swap, switchMode, useCompare, type Draft, type Slot, type Version
} from '../state/compare'
import { CompareCards } from './CompareCards'
import { CompareDialog } from './CompareDialog'
import { Icon } from './Icons'

// What each version of 乙 changes, so the reader knows what a click will test before pressing it.
const VERSION_LABEL: Record<Version, string> = { v1: '乙谈已有基础者', v2: '乙也谈零基础者', v3: '乙只讲经历' }

function PasteSide({ slot, value }: { slot: Slot; value: Draft }) {
  const name = label(slot)
  return <section className="cmp-side">
    <div className="cmp-row"><h3>{name}</h3>
      <select aria-label={name + '的来源类型'} value={value.kind} onChange={e => edit(slot, { kind: e.target.value as Draft['kind'] })}>
        <option value="self_written">自撰样例</option><option value="excerpt">授权节选</option>
      </select>
    </div>
    {value.kind === 'excerpt' && <label className="cmp-provider">提供者（必填）
      <input required aria-label={name + '的提供者'} value={value.provider} onChange={e => edit(slot, { provider: e.target.value })} />
    </label>}
    <textarea aria-label={name + '的文字'} value={value.text} placeholder={'粘贴' + name + '的文字，按段换行'}
      onChange={e => edit(slot, { text: e.target.value })} />
  </section>
}

function AnswerItem({ side }: { side: SideText }) {
  const picked = useCompare(s => s.picked)
  return <article className="cmp-answer">
    <div className="cmp-row"><strong>{sourceLabel(side.kind)}</strong><span>{side.author || '作者信息未返回'}</span>
      {side.url && <button className="btn ghost sm cmp-end" onClick={() => void openAnswer(side.url!)}>在知乎打开<Icon id="i-link" /></button>}
    </div>
    <p>{side.paragraphs.join('\n')}</p>
    <div className="cmp-row">{slots.map(slot => {
      const selected = picked[slot]
      const matches = selected?.fingerprint === side.fingerprint && selected.answerId === side.answerId && selected.questionUrl === side.questionUrl
      return <button key={slot} className="btn secondary sm" aria-pressed={matches}
        onClick={() => { if (!matches) pick(slot, side) }}>放入{label(slot)}</button>
    })}</div>
  </article>
}

function QuestionInputs() {
  const { url, page, fetching, picked } = useCompare()
  return <>
    <form className="cmp-row cmp-question" onSubmit={e => { e.preventDefault(); void fetchPage() }}>
      <label htmlFor="cmp-url">知乎问题链接</label>
      <input id="cmp-url" value={url} readOnly={fetching} placeholder="https://www.zhihu.com/question/…" onChange={e => setUrl(e.target.value)} />
      <button className="btn secondary" disabled={fetching}>{fetching ? '正在取回答…' : '取回答'}</button>
    </form>
    {page && <section className="cmp-answers">
      <p className="muted">问题 {page.questionUrl.split('/').pop()} · 已读取 {page.items.length} 篇平台摘要</p>
      <div className="cmp-grid">{page.items.map(side => <AnswerItem key={side.answerId ?? side.fingerprint} side={side} />)}</div>
      {page.pagingIncomplete ? <p>分页信息不完整，无法继续读取</p> : !page.isEnd &&
        <button className="btn secondary sm" disabled={fetching || canonicalQuestionUrl(url) !== page.questionUrl} onClick={() => void fetchPage(true)}>再取一页</button>}
    </section>}
    <div className="cmp-grid">{slots.map(slot => { const side = picked[slot]; return <section key={slot} className="cmp-side">
      <div className="cmp-row"><h3>{label(slot)}</h3><span className="muted">{side ? sourceLabel(side.kind) : '待选回答'}</span></div>
      <p className="cmp-picked">{side?.paragraphs.join('\n') || '取回答后，将一篇摘要放入此栏。'}</p>
    </section> })}</div>
  </>
}

function Inputs() {
  const { mode, drafts, picked, version, progress } = useCompare()
  const ready = slots.every(slot => mode === 'question' ? picked[slot] :
    drafts[slot].text.trim() && (drafts[slot].kind !== 'excerpt' || drafts[slot].provider.trim()))
  return <section className="cmp-inputs">
    <div className="cmp-row cmp-tools">
      <div className="cmp-switch" role="group" aria-label="输入方式">{(['question', 'paste'] as const).map(m =>
        <button key={m} aria-pressed={mode === m} onClick={() => switchMode(m)}>{m === 'question' ? '从知乎问题' : '粘贴文字'}</button>)}</div>
      <button className="btn secondary cmp-end" title={demo.source + ' · ' + demo.question} onClick={() => loadDemo()}>一键示例</button>
    </div>
    {mode === 'question' ? <QuestionInputs /> : <>
      {version && <div className="cmp-row cmp-demo"><strong>{demo.question}</strong>
        <div className="cmp-switch cmp-end" role="group" aria-label="乙的示例版本">{(Object.keys(demo.b) as Version[]).map(v =>
          <button key={v} aria-pressed={version === v} onClick={() => loadDemo(v)}>{VERSION_LABEL[v]}</button>)}</div></div>}
      <div className="cmp-grid">{slots.map(slot => <PasteSide key={slot} slot={slot} value={drafts[slot]} />)}</div>
    </>}
    <div className="cmp-row cmp-run">
      <button className="btn secondary" onClick={swap}>交换甲乙</button>
      <span className="cmp-end" role="status">{progress}</span>
      <button className="btn primary" disabled={!ready || !!progress} onClick={() => void runCompare()}>对照两篇回答</button>
    </div>
  </section>
}

export function Compare() {
  const { archive, current, revision, resultRevision, error, notice, panel: activePanel, pins, noteError } = useCompare()
  useEffect(() => { void loadNotes() }, [])
  // A new result lands below the fold, so bring it into view once; reopening the page does not scroll.
  // While a saved result is open the new one waits until the reader returns to the inputs.
  const results = useRef<HTMLElement>(null), shown = useRef(current)
  useEffect(() => {
    if (archive || !current || current === shown.current) return
    shown.current = current
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    results.current?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' })
  }, [current, archive])
  const saved = archive ?? current
  return <div className="pane scroll cmp"><div className="pane-in">
    <header className="phead"><div><h1>知乎回答对照</h1><p className="sub">并排查看主张、适用条件和原文依据。</p></div>
      <div className="acts"><button className="btn secondary" onClick={() => void showHistory()}><Icon id="i-clock" />已保存对照</button>
        <button className="btn secondary" onClick={() => panel('notes')}><Icon id="i-bookmark" />对照笔记{pins?.length ? ' · ' + pins.length : ''}</button></div>
    </header>
    {archive ? <button className="btn secondary" onClick={returnToInputs}>返回当前输入</button> : <Inputs />}
    {!activePanel && error && <p role="alert" className="cmp-error">{error}</p>}
    {!activePanel && noteError && <p role="alert" className="cmp-error">对照笔记读写失败。{noteError}</p>}
    {!activePanel && notice && <p role="status">{notice}</p>}
    {saved && <section ref={results} className="cmp-results">
      <div className="cmp-row"><h2>对照结果</h2><span>{saved.result.cards.length} 个议题</span>
        {!archive && revision !== resultRevision && <strong className="cmp-stale">已过期</strong>}</div>
      <p className="muted">{archive ? '已保存结果 · ' : ''}创建于 {localTime(saved.result.createdAt)} · 模型 {saved.result.model.id}</p>
      <CompareCards saved={saved} />
    </section>}
    {activePanel && <CompareDialog key={activePanel} />}
  </div></div>
}
