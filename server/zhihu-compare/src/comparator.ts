import { COMPARE_CONTRACT, compareKeyInput, type CompareRequest, type CompareResult, type ModelInfo, type SideStamp, type SideText } from '../../../src/shared/compare.ts'
import { createCache } from './cache.ts'
import { ApiFailure, sha256 } from './common.ts'
import { providers, type Models } from './models.ts'
import { defaultPromptVersion, type PromptVersion } from './prompt.ts'
import { runProduct } from './product.ts'

function stamp({ kind, fingerprint, answerId, questionUrl, url }: SideText): SideStamp {
  return { kind, fingerprint, ...(answerId !== undefined && { answerId }),
    ...(questionUrl !== undefined && { questionUrl }), ...(url !== undefined && { url }) }
}

export function createComparator(models: Models, dir?: string, configVersion: PromptVersion = defaultPromptVersion) {
  const cache = createCache(dir)
  const pending = new Map<string, Promise<CompareResult>>()
  return async ({ a, b, options }: CompareRequest, now: () => number, selected: (model: ModelInfo) => void) => {
    const start = now()
    const mode = options?.model ?? 'auto'
    const candidates = (mode === 'auto' ? providers : [mode]).map(provider => {
      const model = { provider, id: models.id(provider) }
      return { model, key: sha256(compareKeyInput(a, b, configVersion, model)) }
    })
    const sides = { a: stamp(a), b: stamp(b) }
    for (const { key, model } of candidates) {
      const hit = await cache.get(key, now())
      if (hit) { selected(model); return { ...hit, ...sides, cached: true } }
    }
    // Another request can finish while this one awaits a disk miss for either candidate.
    for (const { key, model } of candidates) {
      const hit = cache.peek(key, now())
      if (hit) { selected(model); return { ...hit, ...sides, cached: true } }
    }
    const candidate = candidates.find(({ key, model }) => pending.has(key) || models.available(model.provider, now()) || mode !== 'auto')
    if (!candidate) throw new ApiFailure('model_unavailable')
    const { key, model } = candidate
    selected(model)
    const active = pending.get(key)
    if (active) return { ...await active, ...sides }
    async function generate(): Promise<CompareResult> {
      const { cards, usage, version } = await runProduct(a, b, messages => models.call(model.provider, messages, now, true), configVersion)
      const result: CompareResult = { contract: COMPARE_CONTRACT, key, ...sides, cached: false,
        createdAt: new Date(now()).toISOString(), configVersion, model: { ...model, ...(version !== undefined && { version }) },
        cards, usage, ms: now() - start }
      await cache.set(result)
      return result
    }
    const work = generate()
    pending.set(key, work)
    try { return await work } finally { pending.delete(key) }
  }
}
