// Evidence notebook: lines pinned from the 检索 page's cards, kept per project (<project>/notebook.json), exported as
// Markdown with their sources. A pin is a copy taken when it was pinned (the line as shown, its labels and each
// source's file, place and quote), so it keeps its meaning after a new run; it also records the run and graph it came
// from. Nothing is added to what the graph says: the user's own words go only in `note`.

export interface PinSource { id: string; file: string; format: string; cite: string; quote: string }
export interface Pin {
  /** the line's identity on its card: card, section, text and evidence ids (pinning it again unpins it) */
  key: string
  at: string
  run: { id: string; index: number; graph: string }
  card: { id: string | null; title: string; kind: string }
  section: string
  date?: string
  text: string
  sub?: string
  /** tags and state labels as shown on the line */
  labels: string[]
  sources: PinSource[]
  note: string
}
export interface Notebook { version: 1; pins: Pin[] }
export const EMPTY_NOTEBOOK: Notebook = { version: 1, pins: [] }

export const pinKey = (card: string | null, section: string, text: string, ev: string[]) => [card ?? '@overview', section, text, ev.join(',')].join('\u0001')

/** Text for one Markdown line: line breaks joined; only `*`, `` ` `` and `<` escaped (emphasis, code, HTML), so the
 *  file still reads like the original when opened as plain text. */
const inline = (s: string) => s.replace(/\s*\n\s*/g, ' ').replace(/([`*<])/g, '\\$1').trim()

/** YYYY-MM-DD HH:mm in local time (pins store UTC ISO times). */
export const localTime = (iso: string, d = new Date(iso)) => { const z = (x: number) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}` }

export interface ExportMeta { project: string; exportedAt: string; sample?: string }

export function notebookMarkdown(pins: Pin[], meta: ExportMeta): string {
  const runs = [...new Map(pins.map(p => [p.run.id, p.run])).values()]
  const out = [`# 证据笔记 · ${inline(meta.project)}`, '',
    `- 导出时间：${meta.exportedAt}`,
    `- 条目：${pins.length} 条，来自 ${runs.length} 次运行的图谱`,
    ...runs.map(r => `- 运行 #${r.index}（${r.id}）：${inline(r.graph)}`),
    ...(meta.sample ? [`- 外部图谱（只读）：${inline(meta.sample)}`] : []),
    '- 说明：每条内容摘自当时的图谱 JSON，按卡片上的样子记下；出处给出材料文件、位置和原文引文。出处只说明图谱中的记载位置，不代表事实已经核实。“笔记”是使用者自己写的。',
    '']
  pins.forEach((p, i) => {
    out.push(`## ${i + 1}. ${inline(p.card.title)} · ${inline(p.section)}`, '')
    out.push(`> ${p.date ? inline(p.date) + ' ' : ''}${inline(p.text)}${p.labels.length ? `（${p.labels.map(inline).join('、')}）` : ''}`)
    if (p.sub) out.push('>', `> ${inline(p.sub)}`)
    out.push('', `${p.card.kind}${p.card.id ? ` \`${p.card.id}\`` : ''}${runs.length > 1 ? ` · 运行 #${p.run.index}` : ''} · 记于 ${localTime(p.at)}`, '')
    if (p.note.trim()) out.push(`**笔记：** ${p.note.trim().split(/\r?\n/).join('  \n')}`, '')
    if (p.sources.length) {
      out.push('出处：', '')
      for (const s of p.sources) out.push(`- \`${s.id}\` ${inline(s.file)} · ${inline(s.cite)}${s.quote ? ` — 「${inline(s.quote)}」` : ''}`)
    } else out.push('出处：这一行在图谱中没有直接的证据编号。')
    out.push('')
  })
  return out.join('\n')
}
