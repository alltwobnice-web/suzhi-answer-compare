// The state-label legend (hkg-graph/2.1): what 计划, 否定句, 未标明 and 被否认 mean and how lines carrying them look,
// then the other labels this graph uses, each with how often it occurs. It opens next to what was clicked: the
// 标签说明 button (检索 page bar, graph legend) or any label. One popover for the app, rendered by App.
import { useLayoutEffect, useMemo, useRef, type MouseEvent } from 'react'
import { Icon } from './Icons'
import { useApp } from '../state/store'
import { legend, hasAssertions } from '../lib/assert'
import type { Graph } from '../lib/model'

const KEY_TEXT: Record<string, { what: string; looks: string }> = {
  planned: { what: '原文是计划、安排或义务，没有说已经执行。', looks: '时间线和因果链上为空心菱形，图谱中为虚线框。同为蓝色的预测、请求、提议、待条件，也表示尚未确认执行。' },
  negated: { what: '原文用否定句说该动作没有发生（如“并未到货”）。这是作者的断言，不是“被否认”。', looks: '文字照常显示，不划线（原文多已写出否定）；标记变灰，图谱中为点线框、灰字。' },
  unknown: { what: '原文没有可判断已发生还是计划的标记，请读原文。它不表示内容可疑。', looks: '只在卡片顶部、图谱检查器和“状态与依据”中显示，列表行不标。' },
  denied: { what: '原文对这条说法有明确的否定结论（如“该说法不属实”）。', looks: '只有这种行的文字划线。' }
}

const items = (g: Graph) => [...g.events, ...(g.statements ?? []), ...(g.records ?? [])]
/** True when the graph carries any hkg-graph/2.1 state field (older graphs have no labels to explain). */
export const hasStates = (g: Graph) => items(g).some(hasAssertions)

/** Opens the legend next to the clicked element; a second click on the same button closes it. */
export function LegendButton({ className = 'btn sm ghost' }: { className?: string }) {
  const { legend: open, openLegend, closeLegend } = useApp()
  const click = (e: MouseEvent<HTMLButtonElement>) => { if (open && !open.focus) closeLegend(); else { const r = e.currentTarget.getBoundingClientRect(); openLegend(undefined, { x: r.left, y: r.top, w: r.width, h: r.height }) } }
  return <button type="button" data-legend className={className} aria-expanded={!!open} aria-haspopup="dialog" onClick={click}><Icon id="i-info" />标签说明</button>
}

export function LegendPop() {
  const { legend: open, closeLegend, run } = useApp()
  const g = run?.graph
  const data = useMemo(() => (g ? legend(items(g)) : null), [g])
  const box = useRef<HTMLDivElement>(null)
  // Below the anchor, or above it when it fits only there; otherwise on the roomier side, shortened to fit (the body
  // scrolls). Edges aligned with the anchor on its side of the window, kept inside it.
  useLayoutEffect(() => {
    const el = box.current; if (!el || !open) return
    const a = open.at ?? { x: innerWidth - 16, y: 56, w: 0, h: 0 }, m = 12, gap = 8, roof = 56
    el.style.maxHeight = ''
    const w = el.offsetWidth, full = el.offsetHeight
    const below = innerHeight - m - (a.y + a.h + gap), above = a.y - gap - roof
    const down = full <= below || (full > above && below >= above)
    const h = Math.min(full, Math.max(240, down ? below : above)); if (h < full) el.style.maxHeight = `${h}px`
    const left = Math.max(m, Math.min(innerWidth - w - m, a.x + a.w / 2 > innerWidth / 2 ? a.x + a.w - w : a.x))
    el.style.left = `${left}px`; el.style.top = `${down ? a.y + a.h + gap : Math.max(roof, a.y - gap - h)}px`
    // the clicked label's row in view, scrolling the legend's body only
    const body = el.querySelector<HTMLElement>('.lgd-b'), on = el.querySelector<HTMLElement>('.lgd-on')
    if (body && on) { const bottom = on.offsetTop - body.offsetTop + on.offsetHeight; if (bottom > body.clientHeight) body.scrollTop = bottom - body.clientHeight + 8 }
    el.focus({ preventScroll: true })
  }, [open])
  useLayoutEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { const t = e.target as Element; if (!t.closest('.lgd-pop,[data-legend]')) closeLegend() }
    // Esc closes the legend before anything else on the page reacts to it (the reader, the graph's selection)
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); closeLegend() } }
    addEventListener('pointerdown', down, true); addEventListener('keydown', key, true)
    return () => { removeEventListener('pointerdown', down, true); removeEventListener('keydown', key, true) }
  }, [open, closeLegend])
  if (!open || !data) return null
  const f = open.focus
  return (
    <div className="lgd-pop" ref={box} role="dialog" aria-label="状态标签说明" tabIndex={-1}>
      <div className="lgd-h">
        <div><b>状态标签</b><small>本图谱有 {data.items} 条事件、说法和表格记录带状态字段</small></div>
        <button className="icon-btn" onClick={closeLegend} aria-label="关闭"><Icon id="i-x" /></button>
      </div>
      <div className="lgd-b scroll">
        <p className="lgd-intro">标签是建图时按规则从原文写入的状态，只说明原文怎么说，不代表事实已被核实。没有标签的行，是原文陈述已发生，或直接陈述、没有转述或核实的标记。</p>
        {data.key.map(k => {
          const on = !!f && k.values.includes(f)
          return (
            <div key={k.key} className={'lgd-k' + (on ? ' lgd-on' : '')}>
              <span className={'spill ' + k.tone}>{k.label}</span>
              <div className="lgd-k-m"><p>{KEY_TEXT[k.key].what}</p><p className="lgd-looks">{KEY_TEXT[k.key].looks}</p></div>
              <span className="lgd-n num">{k.n ? `${k.n} 处` : '未出现'}</span>
            </div>)
        })}
        {data.other.length > 0 && <div className="lgd-oh">本图谱中的其他标签</div>}
        {data.other.map(gr => <div key={gr.field} className="lgd-g">
          <div className="lgd-gh">{gr.field}</div>
          {gr.rows.map(r => <div key={r.key} className={'lgd-r' + (f === r.key ? ' lgd-on' : '')}><span className={'spill ' + r.tone}>{r.label}</span><span className="lgd-t">{r.tip}</span><span className="lgd-n num">{r.n}</span></div>)}
        </div>)}
        <p className="lgd-foot">每条的规则名、规则说明和原文依据，见卡片上的“状态与依据”。</p>
      </div>
    </div>
  )
}
