import type { SideText, Usage } from '../../../src/shared/compare.ts'
import { ApiFailure } from './common.ts'
import type { Completion } from './models.ts'
import { parseCards } from './parse.ts'
import { analysisFirst, comparePrompt, defaultPromptVersion, type Message, type PromptVersion } from './prompt.ts'
import { verify } from './verify.ts'

export async function runProduct(a: SideText, b: SideText, call: (messages: Message[]) => Promise<Completion>, version: PromptVersion = defaultPromptVersion) {
  const messages = comparePrompt(a, b, version)
  const usage: Usage = { calls: 0, input_tokens: 0, output_tokens: 0, thinking_tokens: 0 }
  for (let attempt = 1; ; attempt++) {
    const reply = await call(messages)
    usage.calls += reply.usage.calls
    for (const key of ['input_tokens', 'output_tokens', 'thinking_tokens'] as const) {
      const left = usage[key], right = reply.usage[key]
      usage[key] = left === null || right === null ? null : left + right
    }
    let raw
    try { raw = parseCards(reply.content, analysisFirst(version)) } catch (err) {
      if (attempt === 1 && err instanceof ApiFailure && err.body.error.code === 'model_output_invalid') continue
      throw err
    }
    const cards = raw.map((card, i) => verify(card, a, b, i + 1))
    return { cards, usage, version: reply.version, rawRelations: raw.map(card => card.relation) }
  }
}

export function statusCounts(cards: Awaited<ReturnType<typeof runProduct>>['cards']) {
  const counts = { verified: 0, partial: 0, unverified: 0 }
  for (const card of cards) counts[card.status]++
  return counts
}
