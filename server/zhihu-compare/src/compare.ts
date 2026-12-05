import {
  COMPARE_CONTRACT, KIND_LABEL, MAX_SIDE_CHARS, canonicalQuestionUrl, normalizeText, type CompareRequest, type SideText,
} from '../../../src/shared/compare.ts'
import { ApiFailure, fingerprint, isRecord } from './common.ts'

function validateSide(side: unknown): asserts side is SideText {
  if (!isRecord(side) || typeof side.kind !== 'string' || !Object.hasOwn(KIND_LABEL, side.kind)
    || !Array.isArray(side.paragraphs) || !side.paragraphs.length
    || !side.paragraphs.every(p => typeof p === 'string')) throw new ApiFailure('bad_request')

  const text = side.paragraphs.join('\n')
  const normalized = normalizeText(text)
  if (text.length > MAX_SIDE_CHARS || normalized.length !== side.paragraphs.length
    || side.paragraphs.some((p, i) => p !== normalized[i])) throw new ApiFailure('bad_request')
  for (const key of ['answerId', 'questionUrl', 'url', 'contentType', 'provider', 'author', 'fetchedAt']) {
    if (side[key] !== undefined && typeof side[key] !== 'string') throw new ApiFailure('bad_request')
  }
  if (side.kind === 'excerpt' && !(typeof side.provider === 'string' && side.provider.trim())) {
    throw new ApiFailure('bad_request')
  }
}

export function validateCompare(body: unknown): asserts body is CompareRequest {
  if (!isRecord(body) || body.contract !== COMPARE_CONTRACT) throw new ApiFailure('bad_request')
  const { a, b, options } = body
  validateSide(a)
  validateSide(b)
  if (fingerprint(a.paragraphs) !== a.fingerprint || fingerprint(b.paragraphs) !== b.fingerprint) {
    throw new ApiFailure('fingerprint_mismatch')
  }
  if (a.fingerprint === b.fingerprint || (a.answerId !== undefined && a.answerId === b.answerId)) {
    throw new ApiFailure('same_answer')
  }
  if (a.kind === 'zhihu_summary' && b.kind === 'zhihu_summary') {
    const question = a.questionUrl && canonicalQuestionUrl(a.questionUrl)
    if (!question || !b.questionUrl || question !== canonicalQuestionUrl(b.questionUrl)) {
      throw new ApiFailure('not_same_question')
    }
  }
  if (options !== undefined && (!isRecord(options)
    || (options.model !== undefined && !['auto', 'zhida', 'glm'].some(model => model === options.model)))) {
    throw new ApiFailure('bad_request')
  }
}
