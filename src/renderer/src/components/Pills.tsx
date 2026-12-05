// Assertion states as small labels (hkg-graph/2.1, lib/assert.ts). The tooltip says what the state means; a click
// opens the legend (StateLegend.tsx) at that label. Not a tab stop: the 标签说明 button opens the same legend.
import { useApp } from '../state/store'
import type { Pill } from '../lib/assert'

export function Pills({ ps }: { ps?: Pill[] }) {
  const openLegend = useApp(s => s.openLegend)
  if (!ps?.length) return null
  return <span className="spills">{ps.map(p => <button key={p.field + p.value} type="button" tabIndex={-1} data-legend className={'spill ' + p.tone} title={p.tip}
    onClick={e => { const r = e.currentTarget.getBoundingClientRect(); openLegend(`${p.field}:${p.value}`, { x: r.left, y: r.top, w: r.width, h: r.height }) }}>{p.label}</button>)}</span>
}
