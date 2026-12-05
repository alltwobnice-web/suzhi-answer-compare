import {
  MIN_QUOTE_CHARS, cardStatus, normalizeQuote,
  type Card, type Gap, type GapCode, type Position, type Quote, type Side, type SideText,
} from '../../../src/shared/compare.ts'

interface RawQuote { para?: number; text: string }
interface RawPosition extends Omit<Position, 'quotes'> { quotes: RawQuote[] }
export interface RawCard extends Pick<Card, 'issue' | 'relation' | 'why'> { a: RawPosition; b: RawPosition }

const details: Record<GapCode, string> = {
  quote_too_short: '引文过短，无法核对。',
  quote_ambiguous: '引文出现多次，无法确定位置。',
  quote_not_found: '在指定范围内没有找到引文。',
  quote_wrong_side: '引文出现在另一侧的原文中。',
  no_quote: '这一侧给出了主张，但没有提供引文。',
  side_silent: '这一侧没有就该议题表态。',
  outside_source: '判断引用了两侧原文都没有的链接。',
}

function locate(raw: RawQuote, side: Side, paragraphs: string[], other: string[]): Quote | GapCode {
  const text = normalizeQuote(raw.text)
  if ([...text].length < MIN_QUOTE_CHARS) return 'quote_too_short'
  const p = raw.para
  const pinned = p !== undefined && Number.isInteger(p) && p >= 0 && p < paragraphs.length
  let match: Quote | undefined
  for (let para = pinned ? p : 0; para < (pinned ? p + 1 : paragraphs.length); ++para) {
    const paragraph = paragraphs[para]
    for (let start = paragraph.indexOf(text); start >= 0; start = paragraph.indexOf(text, start + 1)) {
      if (match) return 'quote_ambiguous'
      match = { side, para, start, end: start + text.length, text }
    }
  }
  return match ?? (other.some(p => p.includes(text)) ? 'quote_wrong_side' : 'quote_not_found')
}

// Recognize whole HTTP(S) links in prose, including links enclosed in Markdown or Chinese punctuation.
function links(text: string): string[] {
  return (text.match(/https?:\/\/[^\s<>"'“”‘’，。！？；、（）【】《》]+/gi) ?? []).map(url => {
    url = url.replace(/[.,!?;:]+$/, '')
    while (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1)
    return url
  })
}

export function verify(raw: RawCard, a: SideText, b: SideText, ordinal = 1): Card {
  const gaps: Gap[] = []
  const sourceLinks = new Set([...a.paragraphs, ...b.paragraphs].flatMap(links))
  function position(input: RawPosition, side: Side, own: SideText, other: SideText): Position {
    const gap = (code: GapCode) => gaps.push({ side, code, detail: details[code] })
    const quotes: Quote[] = []
    const claim = input.addressed ? input.claim : ''
    if (!input.addressed) gap('side_silent')
    else if (!input.quotes.length) gap('no_quote')
    else {
      const seen = new Set<string>()
      for (const rawQuote of input.quotes) {
        const result = locate(rawQuote, side, own.paragraphs, other.paragraphs)
        if (typeof result === 'string') { gap(result); continue }
        const key = [result.para, result.start, result.end].join('/')
        if (!seen.has(key)) quotes.push(result)
        seen.add(key)
      }
    }
    if ([claim, ...input.scope, ...input.conditions].flatMap(links).some(url => !sourceLinks.has(url))) {
      gap('outside_source')
    }
    return { addressed: input.addressed, claim, scope: input.scope, conditions: input.conditions, quotes }
  }
  const positions = { a: position(raw.a, 'A', a, b), b: position(raw.b, 'B', b, a), gaps }
  return {
    id: 'c' + ordinal, issue: raw.issue, ...positions,
    relation: raw.a.addressed && raw.b.addressed ? raw.relation : 'insufficient',
    why: raw.why, status: cardStatus(positions),
  }
}
