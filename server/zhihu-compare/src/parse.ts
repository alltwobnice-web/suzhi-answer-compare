import { RELATION_LABEL, type Relation } from '../../../src/shared/compare.ts'
import { ApiFailure, isCount, isRecord } from './common.ts'
import type { RawCard } from './verify.ts'

const invalid = () => new ApiFailure('model_output_invalid')
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(s => typeof s === 'string')
export const isRelation = (v: unknown): v is Relation => typeof v === 'string' && Object.hasOwn(RELATION_LABEL, v)

function position(value: unknown): RawCard['a'] {
  if (!isRecord(value)) throw invalid()
  const { addressed, claim, scope, conditions, quotes } = value
  if (typeof addressed !== 'boolean' || typeof claim !== 'string' || !strings(scope) || !strings(conditions)
    || !Array.isArray(quotes)) throw invalid()
  return { addressed, claim, scope, conditions, quotes: quotes.map(q => {
    if (!isRecord(q) || typeof q.text !== 'string') throw invalid()
    if (q.para === undefined) return { text: q.text }
    if (!isCount(q.para) || q.para < 1) throw invalid()
    return { para: q.para - 1, text: q.text }
  }) }
}

// analysisFirst (cmp-3, cmp-4): the reply must also carry a non-empty analysis and a core_relation, the first card
// must repeat that relation, and no cards is allowed only with core_relation insufficient (as the prompt says);
// anything else is invalid output, which gets the one format retry.
export function parseCards(content: unknown, analysisFirst = false): RawCard[] {
  if (typeof content !== 'string') throw invalid()
  let value: unknown
  try { value = JSON.parse(content) } catch {
    try { value = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)) }
    catch { throw invalid() }
  }
  if (!isRecord(value) || !Array.isArray(value.cards) || value.cards.length > 5) throw invalid()
  const cards = value.cards.map(card => {
    if (!isRecord(card) || typeof card.issue !== 'string' || typeof card.why !== 'string' || !isRelation(card.relation)) throw invalid()
    return { issue: card.issue, why: card.why, relation: card.relation, a: position(card.a), b: position(card.b) }
  })
  if (analysisFirst && (typeof value.analysis !== 'string' || !value.analysis.trim() || !isRelation(value.core_relation)
    || (cards.length > 0 ? cards[0].relation : 'insufficient') !== value.core_relation)) throw invalid()
  return cards
}
