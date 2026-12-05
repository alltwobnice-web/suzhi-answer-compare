// Size of a knowledge-graph JSON file by section, counted as the backend's tools/validation/size_report.py counts it,
// so the app shows the same numbers: characters of the graph re-serialised without layout (Python
// json.dumps(..., ensure_ascii=False, separators=(",", ":"))), per top-level section, per evidence field and per
// part of `overview`; tokens are its rough estimate (one per CJK character U+4E00–U+9FFF plus one per 3.5 other
// characters, Python's round). One pass over the file text: whitespace outside strings is dropped and every string
// escape is counted as Python would write it again, so no second serialisation is needed. Numbers are counted as
// written (the builder writes them with Python, so they are already in Python's form).

export interface SizeCount { chars: number; cjk: number; tokens: number }
export interface SizeSection extends SizeCount { key: string; count: number | null }
export interface GraphSize {
  fileBytes: number
  /** characters of the file as Python reads it (code points, line ends as one) */
  fileChars: number
  compact: SizeCount
  sections: SizeSection[]
  /** null when the graph has no `evidence` list */
  evidence: {
    entries: number
    /** characters of each field over all entries, `"field":value` as in size_report.py */
    fields: { key: string; chars: number }[]
    /** the quoted text itself (decoded characters of every `quote`) */
    quoteText: number
    /** everything else in the entries: ids, places, kinds, tables, … (entries without the list's brackets and commas, less quoteText) */
    metadata: number
  } | null
  /** null without an overview; one row `(整体)` when it is not an object */
  overview: { key: string; chars: number }[] | null
}

/** size_report.tokens: Python's round (halves to even) of cjk + others / 3.5. */
export function roughTokens(chars: number, cjk: number): number {
  const x = cjk + (chars - cjk) / 3.5, f = Math.floor(x), d = x - f
  return d > .5 ? f + 1 : d < .5 ? f : f % 2 === 0 ? f : f + 1
}

const SHORT: Record<string, number> = { '"': 34, '\\': 92, '/': 47, b: 8, f: 12, n: 10, r: 13, t: 9 }
const isCjk = (c: number) => c >= 0x4e00 && c <= 0x9fff
/** Characters Python writes for one decoded character inside a string. */
const width = (c: number) => (c === 34 || c === 92 || c === 8 || c === 9 || c === 10 || c === 12 || c === 13 ? 2 : c < 32 ? 6 : 1)

// where a value sits, for what is recorded about it
const OTHER = 0, ROOT = 1, EVIDENCE = 2, ENTRY = 3, OVERVIEW = 4

export function measureGraph(raw: string, fileBytes: number): GraphSize {
  const n = raw.length
  let i = 0, cp = 0, cjk = 0, dec = 0 // position in the text; compact characters and CJK so far; decoded characters of the last string
  const sections: SizeSection[] = [], fields = new Map<string, number>(), overview: { key: string; chars: number }[] = []
  let entries = 0, quoteText = 0, hasEvidence = false, hasOverview = false

  const fail = (what: string): never => { throw new Error(`图谱 JSON 无法读取：${what}（第 ${i} 个字符）`) }
  const ws = () => { while (i < n) { const c = raw.charCodeAt(i); if (c === 32 || c === 10 || c === 13 || c === 9) i++; else break } }
  const str = (keep: boolean): string => {
    i++; cp++; dec = 0
    let out = ''
    for (;;) {
      if (i >= n) fail('字符串没有结束')
      const c = raw.charCodeAt(i)
      if (c === 34) { i++; cp++; return out }
      if (c === 92) {
        const e = raw[i + 1]
        let ch: number
        if (e === 'u') {
          ch = parseInt(raw.slice(i + 2, i + 6), 16); i += 6
          if (ch >= 0xd800 && ch <= 0xdbff && raw[i] === '\\' && raw[i + 1] === 'u') { // an escaped surrogate pair is one character
            const lo = parseInt(raw.slice(i + 2, i + 6), 16)
            if (lo >= 0xdc00 && lo <= 0xdfff) { i += 6; cp++; dec++; if (keep) out += String.fromCharCode(ch, lo); continue }
          }
        } else { ch = SHORT[e] ?? fail('未知的转义'); i += 2 }
        cp += width(ch); dec++
        if (isCjk(ch)) cjk++
        if (keep) out += String.fromCharCode(ch)
        continue
      }
      if (c < 0xdc00 || c > 0xdfff) { cp++; dec++ } // a low surrogate belongs to the character before it
      if (isCjk(c)) cjk++
      if (keep) out += raw[i]
      i++
    }
  }
  /** One value; returns its type ('{', '[', '"', 'null', or 'v' for numbers and other literals) and, for containers, the number of children. */
  const value = (role: number): [string, number] => {
    ws()
    const c = raw[i]
    if (c === '{') {
      i++; cp++; ws()
      let count = 0
      if (raw[i] === '}') { i++; cp++; return ['{', 0] }
      for (;;) {
        ws(); if (raw[i] !== '"') fail('缺少键名')
        const k0 = cp, key = str(role !== OTHER)
        ws(); if (raw[i] !== ':') fail('缺少冒号'); i++; cp++
        const v0 = cp, c0 = cjk
        const child = role === ROOT ? (key === 'evidence' ? EVIDENCE : key === 'overview' ? OVERVIEW : OTHER) : OTHER
        const [t, kids] = value(child)
        if (role === ROOT) {
          sections.push({ key, chars: cp - v0, cjk: cjk - c0, tokens: roughTokens(cp - v0, cjk - c0), count: t === '{' || t === '[' ? kids : null })
          if (key === 'evidence' && t === '[') hasEvidence = true
          if (key === 'overview' && t !== 'null') { hasOverview = true; if (t !== '{') overview.push({ key: '(整体)', chars: cp - v0 }) }
        } else if (role === ENTRY) {
          fields.set(key, (fields.get(key) ?? 0) + cp - k0)
          if (key === 'quote' && t === '"') quoteText += dec
        } else if (role === OVERVIEW) overview.push({ key, chars: cp - v0 })
        count++
        ws()
        if (raw[i] === ',') { i++; cp++; continue }
        if (raw[i] === '}') { i++; cp++; return ['{', count] }
        fail('对象没有结束')
      }
    }
    if (c === '[') {
      i++; cp++; ws()
      let count = 0
      if (raw[i] === ']') { i++; cp++; return ['[', 0] }
      for (;;) {
        value(role === EVIDENCE ? ENTRY : OTHER)
        if (role === EVIDENCE) entries++
        count++
        ws()
        if (raw[i] === ',') { i++; cp++; continue }
        if (raw[i] === ']') { i++; cp++; return ['[', count] }
        fail('数组没有结束')
      }
    }
    if (c === '"') { str(false); return ['"', 0] }
    const s = i
    while (i < n && !/[\s,\]}]/.test(raw[i])) i++
    if (i === s) fail('缺少值')
    cp += i - s
    return [raw.slice(s, i) === 'null' ? 'null' : 'v', 0]
  }

  if (raw.charCodeAt(0) === 0xfeff) i = 1
  value(ROOT); ws()
  if (i < n) fail('末尾有多余内容')

  const evidence = sections.find(s => s.key === 'evidence')
  let fileChars = 0
  for (let k = 0; k < n; k++) { const c = raw.charCodeAt(k); if ((c < 0xdc00 || c > 0xdfff) && !(c === 13 && raw.charCodeAt(k + 1) === 10)) fileChars++ }
  return {
    fileBytes, fileChars,
    compact: { chars: cp, cjk, tokens: roughTokens(cp, cjk) },
    sections,
    evidence: hasEvidence && evidence ? {
      entries,
      fields: [...fields].map(([key, chars]) => ({ key, chars })).sort((a, b) => b.chars - a.chars),
      quoteText,
      metadata: evidence.chars - (entries ? entries + 1 : 2) - quoteText
    } : null,
    overview: hasOverview ? overview : null
  }
}
