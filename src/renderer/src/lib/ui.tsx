// Small presentational helpers shared by the screens (ported from the v2 mockup).
import type { Format } from './model'

export const FORMAT_LABEL: Record<string, string> = { pdf: 'PDF', docx: 'DOCX', xlsx: 'XLSX', pptx: 'PPTX', image: 'IMG', text: 'TXT', csv: 'CSV' }
const FB_CLASS: Record<string, string> = { pdf: 'pdf', docx: 'docx', xlsx: 'xlsx', pptx: 'pptx', image: 'image', text: 'docx', csv: 'xlsx' }

export function Fb({ format }: { format: Format | string }) {
  return <span className={`fb ${FB_CLASS[format] ?? 'docx'}`}>{FORMAT_LABEL[format] ?? String(format).toUpperCase()}</span>
}

export function FileGlyph({ format }: { format: Format | string }) {
  const v = format === 'image' ? 'img' : FB_CLASS[format] ?? 'docx'
  return (
    <svg className="fglyph" viewBox="0 0 30 36" aria-hidden="true">
      <path d="M4 1.5h15l7.5 7.5v24a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 33V3A1.5 1.5 0 0 1 4 1.5z" style={{ fill: 'var(--paper)', stroke: 'var(--line-2)' }} />
      <path d="M19 1.5v6a1.5 1.5 0 0 0 1.5 1.5h6" style={{ fill: 'none', stroke: 'var(--line-2)' }} />
      <rect x=".5" y="18" width="24" height="11" rx="2.5" style={{ fill: `var(--f-${v})` }} />
      <text x="12.5" y="26" textAnchor="middle" style={{ font: '700 7px var(--sans)', fill: '#fff', letterSpacing: '.3px' }}>{FORMAT_LABEL[format] ?? '?'}</text>
    </svg>
  )
}

/** Entity families: three validated colours (colour-blind safe in both themes) plus neutral events; icons tell types apart. */
export type Fam = 'thing' | 'org' | 'place' | 'event'
export const TYPES: Record<string, { label: string; fam: Fam; icon: string }> = {
  product: { label: '产品', fam: 'thing', icon: 'i-box' },
  tool: { label: '工具', fam: 'thing', icon: 'i-tool' },
  other: { label: '其他', fam: 'thing', icon: 'i-hash' },
  organization: { label: '机构', fam: 'org', icon: 'i-building' },
  customer: { label: '客户', fam: 'org', icon: 'i-store' },
  person: { label: '人员', fam: 'org', icon: 'i-user' },
  facility: { label: '场所', fam: 'place', icon: 'i-warehouse' },
  route: { label: '线路', fam: 'place', icon: 'i-route' },
  location: { label: '地点', fam: 'place', icon: 'i-pin' },
  event: { label: '事件', fam: 'event', icon: 'i-event' },
  name: { label: '名称', fam: 'event', icon: 'i-hash' }
}
export const typeInfo = (t: string) => TYPES[t] ?? TYPES.other
export const famVar = (t: string) => `var(--fam-${typeInfo(t).fam})`
export const FAMS: { id: Fam; label: string; types: string }[] = [
  { id: 'thing', label: '物品', types: '产品 · 工具 · 其他' },
  { id: 'org', label: '组织与人', types: '机构 · 客户 · 人员' },
  { id: 'place', label: '场所与线路', types: '场所 · 线路 · 地点' },
  { id: 'event', label: '事件', types: '带日期的事件' }
]

const STAT_LABEL: Record<string, string> = { blocks: '块', tables: '表格', slides: '幻灯片', pages: '页', sheets: '工作表', rows: '行', cells: '单元格', images: '图片', comments: '批注', notes: '备注', charts: '图表', paragraphs: '段', tiles: '切片', hidden: '隐藏内容', assets: '嵌入资源' }
export const statText = (stats: Record<string, number>) => Object.entries(stats).map(([k, v]) => `${STAT_LABEL[k] ?? k} ${v}`).join(' · ')
export const fmtBytes = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`
export const fmtTime = (iso: string) => { const d = new Date(iso); return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
