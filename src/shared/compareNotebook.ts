import { KIND_LABEL, RELATION_LABEL, type Card, type CardStatus, type CompareResult, type SideStamp, type SideText } from './compare'
import { localTime } from './notebook'

// The status covers the quotes only; the relation itself is the model's judgement, so the label names the quotes.
export const STATUS_LABEL: Record<CardStatus, string> = { verified: '引文已核对', partial: '引文部分核对', unverified: '引文未能核对' }
export interface SavedComparison { result: CompareResult; a: SideText; b: SideText }
export type ComparisonSummary = Pick<CompareResult, 'key' | 'createdAt' | 'model'> & { issue: string; count: number }
type Source = SideStamp & Pick<SideText, 'provider'>
export interface ComparePin extends Pick<CompareResult, 'model' | 'configVersion' | 'createdAt'> {
  key: string
  card: Card
  sources: { a: Source; b: Source }
  at: string
  note: string
}
export interface CompareNotebook { version: 1; pins: ComparePin[] }

export function comparePin(saved: SavedComparison, card: Card): ComparePin {
  const source = ({ kind, url, answerId, questionUrl, provider, fingerprint }: SideText): Source =>
    ({ kind, url, answerId, questionUrl, provider, fingerprint })
  const { key, model, configVersion, createdAt } = saved.result
  return { key: key + '/' + card.id, card, model, configVersion, createdAt,
    sources: { a: source(saved.a), b: source(saved.b) }, at: new Date().toISOString(), note: '' }
}

const inline = (text: string) => text.replace(/\s*\r?\n\s*/g, ' ').replace(/([\\`*_[\]<>])/g, '\\$1')
const items = (texts: string[]) => texts.length ? texts.map(inline).join('、') : '未说明'
export function compareMarkdown(pins: ComparePin[]): string {
  const lines = ['# 对照笔记', '', '每条判断来自一次对照。两侧列出的引文已在所读文本中逐字核对。“平台摘要”不是回答全文。',
    '判断由模型提出，不代表事实已核实。“笔记”是使用者自己写的。', '']
  pins.forEach(({ card, sources, model, configVersion, createdAt, at, note }, index) => {
    lines.push(`## ${index + 1}. ${inline(card.issue)}`, '', `${RELATION_LABEL[card.relation]} · ${STATUS_LABEL[card.status]}`, '',
      inline(card.why), '', `创建于 ${localTime(createdAt)} · 模型 ${inline([model.provider, model.id, model.version].filter(Boolean).join(' / '))} · 配置 ${inline(configVersion)} · 记于 ${localTime(at)}`, '')
    for (const side of ['a', 'b'] as const) {
      const p = card[side], s = sources[side]
      lines.push(`### ${side === 'a' ? '甲' : '乙'} · ${KIND_LABEL[s.kind]}`, '')
      if (s.provider) lines.push(`提供者：${inline(s.provider)}`)
      if (s.url) lines.push(`原回答：${s.url.replace(/[\r\n]/g, '')}`)
      lines.push(`主张：${p.addressed ? inline(p.claim) : '没有就此表态'}`, `对谁成立：${items(p.scope)}`, `依赖什么条件：${items(p.conditions)}`, '')
      for (const q of p.quotes) lines.push(`> 第 ${q.para + 1} 段 · ${inline(q.text)}`, '')
    }
    lines.push('缺口：' + (card.gaps.length ? card.gaps.map(g => inline(g.detail)).join('；') : '无'), '',
      '**笔记**', '', note.trim() ? note.trim().split(/\r?\n/).map(inline).join('  \n') : '（未填写）', '')
  })
  return lines.join('\n')
}
