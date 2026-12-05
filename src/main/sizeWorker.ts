// Worker thread: measures a graph JSON file (shared/graphSize.ts) away from the main process's thread, which also runs
// the window. Posts { size } or { error }.
import { parentPort, workerData } from 'node:worker_threads'
import { readFile, stat } from 'node:fs/promises'
import { measureGraph } from '../shared/graphSize'

const file = workerData as string
Promise.all([readFile(file, 'utf8'), stat(file)])
  .then(([text, st]) => parentPort!.postMessage({ size: measureGraph(text, st.size) }))
  .catch(e => parentPort!.postMessage({ error: String((e as Error)?.message ?? e) }))
