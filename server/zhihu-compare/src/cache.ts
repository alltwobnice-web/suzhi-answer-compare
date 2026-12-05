import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { COMPARE_CONTRACT, type CompareResult } from '../../../src/shared/compare.ts'

export async function writeJson(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true })
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, JSON.stringify(value), { mode: 0o600 })
    await rename(temp, path)
  } finally { await rm(temp, { force: true }) }
}

export function createCache(dir?: string) {
  const memory = new Map<string, CompareResult>()
  const ttl = 7 * 24 * 3_600_000
  function remember(result: CompareResult) {
    memory.delete(result.key)
    memory.set(result.key, result)
    if (memory.size > 500) memory.delete(memory.keys().next().value!)
  }
  function fresh(result: CompareResult | undefined, time: number) {
    if (!result || !(Date.parse(result.createdAt) + ttl > time)) return
    remember(result)
    return result
  }
  function peek(key: string, time: number) {
    const result = fresh(memory.get(key), time)
    if (!result) memory.delete(key)
    return result
  }
  async function get(key: string, time: number) {
    const hit = peek(key, time)
    if (hit || !dir) return hit
    try {
      const stored = JSON.parse(await readFile(join(dir, key + '.json'), 'utf8'))
      if (stored?.key !== key || stored.contract !== COMPARE_CONTRACT || !stored.model || !Array.isArray(stored.cards)
        || !stored.cards.every((c: CompareResult['cards'][number]) => c && ['verified', 'partial', 'unverified'].includes(c.status))) return
      return fresh(stored, time)
    } catch (err) {
      if (err instanceof SyntaxError || (err as NodeJS.ErrnoException).code === 'ENOENT') return
      throw err
    }
  }
  /** The disk copy is an optimisation: a failed write (full disk, EXDEV rename on a redirected folder) must not turn a
   *  model call that already succeeded into an error. Returns whether the disk copy was written. */
  async function set(result: CompareResult) {
    remember(result)
    if (!dir) return false
    try { await writeJson(join(dir, result.key + '.json'), result); return true } catch { return false }
  }
  return { get, peek, set }
}
