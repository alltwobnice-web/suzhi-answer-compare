import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { RELATION_LABEL, type Card, type Quote, type SideText } from '../../../shared/compare'
import { comparePin, STATUS_LABEL, type SavedComparison } from '../../../shared/compareNotebook'
import { label, openAnswer, openReader, savePins, slots, sourceLabel, useCompare, type Slot } from '../state/compare'
import { Icon } from './Icons'

function Position({ card, slot }: { card: Card; slot: Slot }) {
  const p = card[slot]
  const silent = !p.addressed || card.gaps.some(g => g.side === slot.toUpperCase() && g.code === 'side_silent')
  return <span className="cmp-position"><strong>{label(slot)}</strong>
    {silent ? <span>没有就此表态</span> : <>
      <span className="cmp-claim">{p.claim}</span>
      <span>对谁成立 · {p.scope.join('、') || '未说明'}</span>
      <span>依赖什么条件 · {p.conditions.join('、') || '未说明'}</span>
    </>}
  </span>
}

export function CompareCards({ saved }: { saved: SavedComparison }) {
  const pins = useCompare(s => s.pins)
  return <div className="cmp-cards">{saved.result.cards.map(card => {
    const subdued = card.status === 'unverified' && card.relation !== 'insufficient'
    const key = saved.result.key + '/' + card.id
    const pinned = pins?.some(p => p.key === key)
    return <article key={card.id} className={'cmp-card' + (subdued ? ' cmp-subdued' : '')}>
      <button className="cmp-read" onClick={() => openReader(saved, card)} aria-label={'对照阅读：' + card.issue}>
        <span className="cmp-row"><span className="cmp-issue">{card.issue}</span>
          <span className={'cmp-relation ' + card.relation}>{RELATION_LABEL[card.relation]}</span><span className="cmp-status">{STATUS_LABEL[card.status]}</span></span>
        <span className="cmp-why">{card.why}</span>
        <span className="cmp-grid">{slots.map(slot => <Position key={slot} card={card} slot={slot} />)}</span>
        {card.gaps.map((g, i) => <small key={i} className="cmp-gap">缺口 · {g.side === 'A' ? '甲' : '乙'} · {g.detail}</small>)}
        {subdued && <small className="cmp-caution">两侧依据未能全部核对，请自行阅读原文</small>}
        <span className="cmp-read-link">对照阅读 <Icon id="i-chev-right" /></span>
      </button>
      <button className="icon-btn cmp-bookmark" aria-label={pinned ? '从笔记中取出' : '记入对照笔记'} title={pinned ? '从笔记中取出' : '记入对照笔记'}
        aria-pressed={!!pinned} disabled={!pins} onClick={() => pins && void savePins(pinned ? pins.filter(p => p.key !== key) : [...pins, comparePin(saved, card)])}><Icon id="i-bookmark" /></button>
    </article>
  })}</div>
}

// Paint the union of intersecting ranges without duplicating or dropping any source text.
function highlight(text: string, quotes: Quote[]): ReactNode[] {
  const parts: ReactNode[] = []
  let cursor = 0
  const ranges: { start: number; end: number }[] = []
  for (const q of quotes.sort((a, b) => a.start - b.start)) {
    const last = ranges.at(-1)
    if (last && q.start < last.end) last.end = Math.max(last.end, q.end)
    else ranges.push({ start: q.start, end: q.end })
  }
  for (const { start, end } of ranges) {
    parts.push(text.slice(cursor, start), <span key={start} className="hlx hl-target">{text.slice(start, end)}</span>)
    cursor = end
  }
  return [...parts, text.slice(cursor)]
}

export function CompareReader({ side, slot, quotes }: { side: SideText; slot: Slot; quotes: Quote[] }) {
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const id = requestAnimationFrame(() => {
      const box = body.current!, hit = box.querySelector('.hl-target')
      box.scrollTop = hit ? box.scrollTop + hit.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3 : 0
    })
    return () => cancelAnimationFrame(id)
  }, [side, quotes])
  return <section className="cmp-reader">
    <div className="cmp-row"><h3>{label(slot)} · {sourceLabel(side.kind)}</h3>
      {side.url && <button className="btn ghost sm cmp-end" onClick={() => void openAnswer(side.url!)}>在知乎打开<Icon id="i-link" /></button>}</div>
    {side.provider && <span>提供者 · {side.provider}</span>}
    <small>本地高亮精确到所读文本；知乎原页面只定位到回答</small>
    <div ref={body} className="cmp-pages scroll"><div className="page">
      {side.paragraphs.map((text, para) => <p className="blk" key={para}>{highlight(text, quotes.filter(q => q.para === para))}</p>)}
    </div></div>
  </section>
}
