import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { COMPARE_CONTRACT } from '../../../src/shared/compare.ts'
import { writeJson } from '../src/cache.ts'
import { ApiFailure, sha256 } from '../src/common.ts'
import { validateCompare } from '../src/compare.ts'
import { loadLocalEnv, readModelConfig } from '../src/config.ts'
import { completion, createModels, type Exchange, type Models, type Provider } from '../src/models.ts'
import { comparePrompt, readPromptVersion, type Message, type PromptVersion } from '../src/prompt.ts'
import { runProduct, statusCounts } from '../src/product.ts'
import { groups, goldFor } from './dataset.ts'
import { baselinePrompt, baselineStats, scoreSheets, type EvalRow } from './score.ts'

type Mode = 'product' | 'baseline'
interface Archive { provider: Provider; model: string; signature: string; attempts: Exchange[][]; error?: string }
const jsonFile = async (file: string) => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))

async function openArchive(path: string, models: Models, provider: Provider, mode: Mode, messages: Message[],
  promptVersion: PromptVersion, refresh: boolean, now: () => number) {
  let prior: Archive | undefined
  if (!refresh) {
    try { prior = await jsonFile(path) } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(path + ' 无法读取；请检查原始响应或使用 --refresh。')
    }
  }
  const model = models.id(provider) || prior?.model || ''
  // The original baseline archives used cmp-1 here. Their messages are independent of the product version.
  const signature = sha256(JSON.stringify([provider, model, mode, mode === 'product' ? promptVersion : 'cmp-1', messages]))
  if (prior && (prior.signature !== signature || !Array.isArray(prior.attempts))) {
    throw new Error(path + ' 与本次模型或提示词不匹配；请另选目录或使用 --refresh。')
  }
  const record: Archive = prior ?? { provider, model, signature, attempts: [] }
  let cursor = 0
  async function call(prompt: Message[]) {
    if (prior) {
      const attempts = prior.attempts[cursor++]
      const response = attempts?.at(-1)
      if (!response) throw new Error(path + ' 缺少原始响应；可使用 --refresh 重跑。')
      return completion(provider, response, attempts.length)
    }
    const attempts: Exchange[] = []
    return models.call(provider, prompt, now, mode === 'product', async exchange => {
      if (!attempts.length) record.attempts.push(attempts)
      attempts.push(exchange)
      await writeJson(path, record)
    })
  }
  async function saveError(code: string) {
    if (prior || !record.attempts.length) return
    record.error = code
    await writeJson(path, record)
  }
  return { call, error: prior?.error, saveError }
}

interface Clock { now: () => number; sleep: (ms: number) => Promise<void> }

export async function run(argv: string[], fetcher: typeof fetch = fetch, clock: Clock = { now: Date.now, sleep }) {
  const { values: v } = parseArgs({ args: argv, options: {
    set: { type: 'string' }, gold: { type: 'string' }, out: { type: 'string', default: 'server/zhihu-compare/eval/out' },
    modes: { type: 'string', default: 'product,baseline' }, provider: { type: 'string', default: 'zhida' },
    prompt: { type: 'string' }, interval: { type: 'string', default: '20' },
    only: { type: 'string' }, 'include-demo': { type: 'boolean' }, live: { type: 'boolean' }, refresh: { type: 'boolean' },
  } })
  const modes = [...new Set(v.modes.split(','))]
  const provider = v.provider
  const configVersion = readPromptVersion(v.prompt, '--prompt')
  const intervalMs = Math.ceil(Number(v.interval) * 1000)
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(v.interval) || !Number.isSafeInteger(intervalMs)) {
    throw new Error('--interval 必须为有效的非负秒数。')
  }
  if (!v.set || (provider !== 'glm' && provider !== 'zhida') || modes.some(m => m !== 'product' && m !== 'baseline')) {
    throw new Error('请指定 --set，并使用有效的 --provider 和 --modes。')
  }
  const selected = groups(await jsonFile(v.set), !!v['include-demo'], v.only?.split(','))
  const external: unknown = v.gold ? await jsonFile(v.gold) : undefined
  const rows: EvalRow[] = selected.map(g => ({ id: g.id, ...goldFor(g, external, selected.length === 1) }))
  const goldSource = !v.gold ? '使用草稿金标' : rows.some(r => r.relationSource === '样例草稿')
    ? '使用外部金标，缺少关系的组采用样例草稿关系（见 results.json）。' : '使用外部金标'
  if (v.live) loadLocalEnv()
  const models = v.live ? createModels(readModelConfig(process.env, 60), fetcher, {
    intervalMs, rateLimitRetryMs: 65_000, sleep: clock.sleep,
  }) : undefined
  const out = v.out
  for (const [i, { id, a, b }] of selected.entries()) {
    validateCompare({ contract: COMPARE_CONTRACT, a, b })
    for (const mode of modes as Mode[]) {
      const name = id + '_' + mode + '.json'
      const messages = mode === 'product' ? comparePrompt(a, b, configVersion) : baselinePrompt(a, b)
      const archive = models && await openArchive(join(out, 'raw', name), models, provider, mode, messages, configVersion, !!v.refresh, clock.now)
      await writeJson(join(out, 'prompts', name), { messages })
      if (!archive) continue
      const row = rows[i]
      if (archive.error) { (row.errors ??= {})[mode] = archive.error; continue }
      try {
        if (mode === 'product') {
          const product = await runProduct(a, b, archive.call, configVersion)
          const first = product.cards[0]
          row.product = { ...product, stats: { statuses: statusCounts(product.cards), matchesGold: first ? first.relation === row.relation : null } }
        } else {
          const reply = await archive.call(messages)
          if (typeof reply.content !== 'string') throw new ApiFailure('upstream', { upstreamCode: 200, message: '基线响应缺少文本。' })
          row.baseline = { text: reply.content, stats: baselineStats(reply.content, a, b) }
        }
      } catch (err) {
        if (!(err instanceof ApiFailure)) throw err
        row.errors ??= {}
        row.errors[mode] = err.body.error.code
        await archive.saveError(err.body.error.code)
      }
    }
  }
  const sheets = scoreSheets(rows, goldSource, configVersion)
  await writeJson(join(out, 'results.json'), { configVersion, provider, modes, live: !!v.live, goldSource, groups: rows })
  await writeFile(join(out, '评分表.csv'), '\uFEFF' + sheets.csv)
  await writeFile(join(out, '评分表.md'), sheets.md)
  return { groups: rows.length, modes: modes.length, failed: rows.filter(r => r.errors).length }
}

if (import.meta.main) {
  try {
    const summary = await run(process.argv.slice(2))
    console.log(JSON.stringify(summary))
    if (summary.failed) process.exitCode = 1
  } catch (err) {
    console.error(err instanceof Error ? err.message : '评测失败。')
    process.exitCode = 1
  }
}
