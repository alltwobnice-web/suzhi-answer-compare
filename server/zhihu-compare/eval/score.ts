import { RELATION_LABEL, type Relation, type SideText, type Card } from '../../../src/shared/compare.ts'
import type { Message, PromptVersion } from '../src/prompt.ts'
import type { statusCounts } from '../src/product.ts'

export function baselinePrompt(a: SideText, b: SideText): Message[] {
  return [
    { role: 'system', content: '比较这两篇回答的观点：两者的关系是一致、条件不同、同条件下相反，还是材料不足？说明理由，并引用原文。' },
    { role: 'user', content: `【回答甲】\n${a.paragraphs.join('\n')}\n【回答乙】\n${b.paragraphs.join('\n')}` },
  ]
}

export function baselineStats(text: string, a: SideText, b: SideText) {
  // Both the contract labels and their exact short forms in the baseline question.
  const labels: [string, Relation][] = [
    ['一致', 'agree'], ['同条件下相反', 'same_condition_conflict'],
    ...Object.entries(RELATION_LABEL).map(([key, label]): [string, Relation] => [label, key as Relation]),
  ]
  let first = Infinity
  let relation: Relation | '未识别' = '未识别'
  for (const [label, key] of labels) {
    const at = text.indexOf(label)
    if (at >= 0 && at < first) { first = at; relation = key }
  }
  const source = [a, b].map(side => side.paragraphs.join('\n'))
  const quotes = []
  let end = 0
  for (const match of text.matchAll(/「([^」]*)」|“([^”]*)”|‘([^’]*)’|"([^"]*)"|'([^']*)'/gu)) {
    const quote = match.slice(1).find(s => s !== undefined)!
    const prefix = text.slice(end, match.index).trimEnd().split(/[。！？；;\n]/u).at(-1)!
    end = match.index + match[0].length
    if ([...quote].length < 6) continue
    const namedA = /甲|\bA\b/u.test(prefix), namedB = /乙|\bB\b/u.test(prefix)
    const inA = source[0].includes(quote), inB = source[1].includes(quote)
    // An explicit attribution has priority. Without one, only a unique source identifies the side.
    const side = namedA !== namedB ? (namedA ? 'A' : 'B') : inA !== inB ? (inA ? 'A' : 'B') : null
    const found = side === 'A' ? inA : side === 'B' && inB
    quotes.push({ text: quote, side, foundIn: [...(inA ? ['A'] : []), ...(inB ? ['B'] : [])], matched: found })
  }
  const matched = quotes.filter(q => q.matched).length
  return { relation, matched, total: quotes.length, unrecognized: quotes.length - matched, quotes }
}

export interface EvalRow {
  id: string; gold: unknown; relation: Relation; relationSource: string
  product?: { cards: Card[]; rawRelations: Relation[]; stats: { statuses: ReturnType<typeof statusCounts>; matchesGold: boolean | null } }
  baseline?: { text: string; stats: ReturnType<typeof baselineStats> }
  errors?: Partial<Record<'product' | 'baseline', string>>
}

export function scoreSheets(rows: EvalRow[], goldSource: string, promptVersion: PromptVersion) {
  const headers = ['组号', '金标关系', '产品首卡关系', '产品首卡状态', '自动初判一致', '产品卡片数', 'verified', 'partial',
    'unverified', '基线关系', '基线逐字命中', '基线引文总数', '基线未识别', '产品提示词版本', '人工改判', '条件遗漏', '备注']
  const table = rows.map(row => {
    const cards = row.product?.cards
    const first = cards?.[0], counts = row.product?.stats.statuses
    const stats = row.baseline?.stats
    return [row.id, RELATION_LABEL[row.relation], first && RELATION_LABEL[first.relation], first?.status,
      first && (row.product?.stats.matchesGold ? '是' : '否'), cards?.length, counts?.verified, counts?.partial, counts?.unverified,
      stats && (stats.relation === '未识别' ? stats.relation : RELATION_LABEL[stats.relation]),
      stats?.matched, stats?.total, stats?.unrecognized, promptVersion, '', '', ''].map(v => String(v ?? ''))
  })
  const csv = [headers, ...table].map(row => row.map(s => '"' + s.replaceAll('"', '""') + '"').join(',')).join('\r\n') + '\r\n'
  const md = [goldSource, `产品提示词版本：${promptVersion}`, '', ...[headers, headers.map(() => '---'), ...table].map(row => '| ' + row.join(' | ') + ' |')].join('\n') + '\n'
  return { csv, md }
}
