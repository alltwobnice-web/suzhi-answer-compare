// 溯知·回答对照 (Zhihu S3) contract v1, shared by the desktop app and server/zhihu-compare.
// Rules this file follows so the server can run it on Node 24 with type stripping: no imports, erasable TypeScript only
// (no enums, namespaces or parameter properties). Offsets are JavaScript string indices (UTF-16 code units).
// The full rules (endpoints, quote verification, card status, errors) are in docs/接口契约_v1.md.

export const COMPARE_CONTRACT = 'suzhi-compare/1' as const

/** Where a side's text came from; it decides what the app may call the text. */
export type SourceKind =
  /** `Summary` from question_answers or `ContentText` from zhihu_search: a platform summary, never the full answer */
  | 'zhihu_summary'
  /** an excerpt the user says they may use here; `provider` names who supplied it */
  | 'excerpt'
  /** text written for a demo or a test by the team or the user */
  | 'self_written'

export const KIND_LABEL: Record<SourceKind, string> = { zhihu_summary: '平台摘要', excerpt: '授权节选', self_written: '自撰样例' }

export interface AnswerRef {
  /** `ContentToken` from question_answers (or `ContentID` from search); absent for pasted text */
  answerId?: string
  contentType?: string
  /** canonical question URL, see canonicalQuestionUrl */
  questionUrl?: string
  /** the answer's URL exactly as the platform returned it (tracking parameters kept) */
  url?: string
  /** only when the platform returned it; question_answers does not, and the app then says 作者信息未返回 */
  author?: string
}

export interface SideText extends AnswerRef {
  kind: SourceKind
  /** required for 'excerpt'; a writer label for 'self_written' */
  provider?: string
  /** the text as normalizeText returns it; quotes and offsets refer to these strings */
  paragraphs: string[]
  /** SHA-256 (hex, lower case) of fingerprintInput(paragraphs) */
  fingerprint: string
  /** ISO time the platform text was fetched */
  fetchedAt?: string
}

export type Side = 'A' | 'B'

/** A verified place in one side's text: paragraphs[para].slice(start, end) === text. */
export interface Quote { side: Side; para: number; start: number; end: number; text: string }

export type Relation = 'agree' | 'different_conditions' | 'same_condition_conflict' | 'insufficient'
export const RELATION_LABEL: Record<Relation, string> = {
  agree: '结论一致', different_conditions: '条件不同', same_condition_conflict: '同条件下结论相反', insufficient: '材料不足',
}

export interface Position {
  /** false when this side takes no position on the issue (then claim is '' and quotes is []) */
  addressed: boolean
  /** what this side says on the issue, in the model's words */
  claim: string
  /** whom or what situation the claim is for, as the text states it (起点、人群、目标); [] when the text does not say */
  scope: string[]
  /** premises the claim depends on, as the text states them */
  conditions: string[]
  /** verified quotes only; a quote that fails verification is dropped and recorded in Card.gaps */
  quotes: Quote[]
}

export type GapCode =
  | 'side_silent'        // the side does not address the issue (informational; does not lower status)
  | 'no_quote'           // the side addresses the issue but the model gave no quote for it
  | 'quote_not_found'    // the quote is not in this side's text (or not in the paragraph it named)
  | 'quote_wrong_side'   // the quote is not in this side's text but is in the other side's
  | 'quote_ambiguous'    // the quote occurs more than once where it was looked for; nothing is highlighted
  | 'quote_too_short'    // under MIN_QUOTE_CHARS after normalization
  | 'outside_source'     // the model's output cites something that is in neither text (a link, a source, a third person)
export interface Gap { side: Side; code: GapCode; detail: string }

export type CardStatus = 'verified' | 'partial' | 'unverified'

export interface Card {
  /** c1, c2, … in the order returned */
  id: string
  /** one concrete claim being compared */
  issue: string
  a: Position
  b: Position
  relation: Relation
  /** the model's one-sentence reason for the relation */
  why: string
  status: CardStatus
  gaps: Gap[]
}

export interface ModelInfo { provider: 'zhida' | 'glm'; id: string; version?: string }

export interface Usage { input_tokens: number | null; output_tokens: number | null; thinking_tokens: number | null; calls: number }

export interface SideStamp { kind: SourceKind; fingerprint: string; answerId?: string; url?: string; questionUrl?: string }

export interface CompareResult {
  contract: typeof COMPARE_CONTRACT
  /** SHA-256 of compareKeyInput(...) */
  key: string
  createdAt: string
  /** true when served from cache; createdAt is then the original time */
  cached: boolean
  a: SideStamp
  b: SideStamp
  model: ModelInfo
  /** prompt + verifier rules version, e.g. 'cmp-1'; part of the key */
  configVersion: string
  cards: Card[]
  usage?: Usage
  ms?: number
}

// ---- requests -----------------------------------------------------------------------------------------------------

export interface AnswersRequest { questionUrl: string; offset?: number; limit?: number }
export interface AnswersPage {
  questionUrl: string
  /** each item is ready to be one side of a comparison (kind 'zhihu_summary') */
  items: SideText[]
  isEnd: boolean
  /** absent when isEnd, or when the platform omitted it (then `pagingIncomplete` is true) */
  nextOffset?: number
  pagingIncomplete?: boolean
  totals?: number
}

export interface CompareRequest {
  contract: typeof COMPARE_CONTRACT
  a: SideText
  b: SideText
  options?: { model?: 'auto' | 'zhida' | 'glm' }
}

export type ErrorCode =
  | 'bad_request'        // malformed body, unknown host in a URL, text too long, missing provider for an excerpt
  | 'fingerprint_mismatch' // a side's fingerprint does not match its paragraphs
  | 'not_same_question'  // two platform summaries from different questions
  | 'same_answer'        // both sides are the same answer or the same text
  | 'auth'               // the service's own Zhihu credential was rejected (20001)
  | 'permission'         // the account is not granted this capability
  | 'rate_limited'       // 30001: frequency, concurrency or daily quota; the service does not retry
  | 'service_cap'        // the service's own per-IP or daily cap
  | 'upstream'           // other platform or model error
  | 'network'
  | 'timeout'
  | 'model_unavailable'
  | 'model_output_invalid' // output could not be parsed into cards after one retry
  | 'internal'
export interface ApiError { error: { code: ErrorCode; message: string; retryable: boolean; upstreamCode?: number | string } }

// ---- pure helpers both sides must compute identically ------------------------------------------------------------

export const MIN_QUOTE_CHARS = 4
export const MAX_SIDE_CHARS = 6000

const ZERO_WIDTH = /[​-‍⁠﻿]/g

/** One line or one quote: zero-width characters removed, every run of whitespace (incl. full-width U+3000 and no-break
 *  spaces) collapsed to one ASCII space, trimmed. Nothing else changes, so quotes stay verbatim. */
export const normalizeQuote = (s: string) => s.replace(ZERO_WIDTH, '').replace(/\s+/g, ' ').trim()

/** Plain text → paragraphs: one paragraph per line (CRLF/CR count as LF), each line normalized as above, empty lines
 *  dropped. */
export function normalizeText(raw: string): string[] {
  return raw.replace(/\r\n?/g, '\n').split('\n').map(normalizeQuote).filter(l => l.length > 0)
}

export const fingerprintInput = (paragraphs: string[]) => paragraphs.join('\n')

export function compareKeyInput(a: { fingerprint: string }, b: { fingerprint: string }, configVersion: string, model: ModelInfo): string {
  return [COMPARE_CONTRACT, a.fingerprint, b.fingerprint, configVersion, model.provider, model.id, model.version ?? ''].join('\u0001')
}

/** https://www.zhihu.com/question/<digits> for any zhihu.com question or answer URL (http or https, with or without www,
 *  /answer/<id>, query or hash); null for anything else. */
export function canonicalQuestionUrl(input: string): string | null {
  let u: URL
  try { u = new URL(input.trim()) } catch { return null }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  if (u.hostname !== 'zhihu.com' && u.hostname !== 'www.zhihu.com') return null
  const m = u.pathname.match(/^\/question\/(\d+)(?:\/|$)/)
  return m ? `https://www.zhihu.com/question/${m[1]}` : null
}

/** verified: every addressed side has ≥1 quote and no gap other than side_silent; unverified: some addressed side has no
 *  verified quote; partial: otherwise. A card where neither side is addressed is unverified. */
export function cardStatus(card: Pick<Card, 'a' | 'b' | 'gaps'>): CardStatus {
  const sides = ([['A', card.a], ['B', card.b]] as const).filter(([, p]) => p.addressed)
  if (sides.length === 0 || sides.some(([, p]) => p.quotes.length === 0)) return 'unverified'
  return card.gaps.some(g => g.code !== 'side_silent') ? 'partial' : 'verified'
}
