// The page's side of graph.worker.ts: one worker, started on first use, answering requests by id.
import type { Graph } from './model'

let worker: Worker | null = null, nextId = 0
const waiting = new Map<number, (x: unknown) => void>()
function ask<T>(msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL('./graph.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ id: number }>) => { waiting.get(e.data.id)?.(e.data); waiting.delete(e.data.id) }
  }
  const id = ++nextId
  return new Promise(res => { waiting.set(id, res as (x: unknown) => void); worker!.postMessage({ ...msg, id }, transfer) })
}

/** A graph JSON file's bytes, parsed; null when it cannot be parsed. The bytes are handed over (unusable after). */
export const parseGraph = async (bytes: Uint8Array) => (await ask<{ graph: Graph | null }>({ op: 'parse', bytes }, [bytes.buffer])).graph

/** Advances of characters per font: `chars` maps a CSS font to the characters wanted (each once). */
export const measureChars = async (chars: Record<string, string>) => (await ask<{ widths: Record<string, number[]> }>({ op: 'measure', chars })).widths
