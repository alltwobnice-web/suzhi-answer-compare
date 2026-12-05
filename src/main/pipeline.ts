// Pipeline steps over the backend's two CLIs, parse_materials.py and build_graph.py (no Electron imports).
// Each step reads earlier results and writes only inside its own run directory.
import { copyFile, mkdir, readdir, readFile, writeFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { runTool, type Layout } from './backend/core'
import type { ProjectStore, RunRecord } from './store/projects'
import type { RunResult } from '../shared/types'

export interface ParseProgress { done: number; total: number; doc?: string; format?: string; status?: string; file?: string; line?: string }
export interface StepResult<T> { run: RunResult; data?: T; error?: string }

const readJson = async <T>(p: string): Promise<T> => JSON.parse(await readFile(p, 'utf8'))
const exists = (p: string) => stat(p).then(() => true, () => false)
// parse_materials.py prints one line per finished file: "D01 pptx  ok      0.35s  5页幻灯片，表格2个  6月周报.pptx"
const FILE_LINE = /^(D\d+)\s+(\S+)\s+(ok|failed|timeout|\S+)\s+[\d.]+s\s+.*?\s{2}(.+)$/

async function saveRunLog(dir: string, name: string, r: RunResult): Promise<void> {
  await writeFile(join(dir, 'logs', `${name}.json`), JSON.stringify({ tool: r.tool, args: r.args, code: r.code, ms: r.ms, cancelled: r.cancelled, timedOut: r.timedOut, stdout: r.stdout, stderr: r.stderr }, null, 2), 'utf8')
}

/** Parse the project's materials into <run>/stage1. Progress comes from the parser's per-file lines. */
export async function parse(l: Layout, store: ProjectStore, projectId: string, run: RunRecord & { dir: string }, onProgress?: (p: ParseProgress) => void, signal?: AbortSignal): Promise<StepResult<unknown>> {
  const project = await store.get(projectId)
  const total = project.materials.length
  let done = 0
  const r = await runTool(l, 'parse', ['--input', store.materialsDir(projectId), '--output', join(run.dir, 'stage1'), '--timeout', '300'], {
    cwd: run.dir, signal,
    onLine: (stream, line) => {
      if (stream !== 'stdout') return
      const m = line.match(FILE_LINE)
      if (m) { done++; onProgress?.({ done, total, doc: m[1], format: m[2], status: m[3], file: m[4].trim() }) } else onProgress?.({ done, total, line })
    }
  })
  await saveRunLog(run.dir, 'parse', r)
  const manifestPath = join(run.dir, 'stage1', 'manifest.json')
  return (await exists(manifestPath)) ? { run: r, data: await readJson(manifestPath) } : { run: r, error: '解析没有生成 manifest.json' }
}

/**
 * Import a platform vision result into a NEW run: carry over the parent's vision results for other
 * tasks, place the new result, and parse again so the parser validates and merges it.
 * The imported file is copied as-is; the app never edits it.
 */
export async function importVision(l: Layout, store: ProjectStore, projectId: string, parentRun: string, taskId: string, resultFile: string, onProgress?: (p: ParseProgress) => void, signal?: AbortSignal) {
  const run = await store.newRun(projectId, 'vision', parentRun)
  const parentVision = join(store.runDir(projectId, parentRun), 'stage1', 'vision')
  let tasks: string[] = []
  try { tasks = await readdir(parentVision) } catch { /* parent had no vision tasks */ }
  for (const t of tasks) {
    const prev = join(parentVision, t, `${t}.vision.json`)
    if (t !== taskId && await exists(prev)) { await mkdir(join(run.dir, 'stage1', 'vision', t), { recursive: true }); await copyFile(prev, join(run.dir, 'stage1', 'vision', t, `${t}.vision.json`)) }
  }
  await mkdir(join(run.dir, 'stage1', 'vision', taskId), { recursive: true })
  await copyFile(resultFile, join(run.dir, 'stage1', 'vision', taskId, `${taskId}.vision.json`))
  return { run, result: await parse(l, store, projectId, run, onProgress, signal) }
}

/** The bundled public sample behind the home page's 试用示例: its material files and the platform's earlier vision
 *  results (`<task>.vision.json`). null when the folder is missing (a package built with --no-sample). */
export interface DemoSource { materials: string[]; vision: { task: string; file: string }[] }
export async function findDemo(dirs: { materials: string; vision: string }): Promise<DemoSource | null> {
  try {
    const materials = (await readdir(dirs.materials, { withFileTypes: true })).filter(e => e.isFile()).map(e => join(dirs.materials, e.name)).sort()
    const vision = (await readdir(dirs.vision)).flatMap(f => { const m = f.match(/^(.+)\.vision\.json$/); return m ? [{ task: m[1], file: join(dirs.vision, f) }] : [] })
    return materials.length ? { materials, vision } : null
  } catch { return null }
}

export type DemoProgress = ParseProgress & { step: 'parse' | 'vision' | 'build' }
export interface DemoResult { run: string; code: number | null; cancelled: boolean; error?: string }
type VisionTasks = { vision_tasks: { task_id: string; done: boolean }[] }

/**
 * 试用示例 as one job, the same steps a user takes: parse the project's materials, import each bundled vision result
 * into a new run (importVision: copied unchanged, validated and merged by the parser), then build the graph once, on
 * the last run. The first run keeps its parse with the vision task still pending, and no graph of its own.
 */
export async function demo(l: Layout, store: ProjectStore, projectId: string, vision: DemoSource['vision'], onProgress: (p: DemoProgress) => void, signal?: AbortSignal): Promise<DemoResult> {
  const first = await store.newRun(projectId, 'parse')
  onProgress({ step: 'parse', done: 0, total: (await store.get(projectId)).materials.length })
  const p = await parse(l, store, projectId, first, x => onProgress({ step: 'parse', ...x }), signal)
  if (p.run.cancelled || !p.data) return { run: first.id, code: p.run.code, cancelled: p.run.cancelled, error: p.error }
  let run = first.id, manifest = p.data as VisionTasks
  for (const v of vision) {
    if (!manifest.vision_tasks.some(t => t.task_id === v.task)) return { run, code: null, cancelled: false, error: `示例附带的视觉结果 ${v.task} 在解析结果中没有对应的视觉任务` }
    onProgress({ step: 'vision', done: 0, total: 0, file: `${v.task}.vision.json` })
    const out = await importVision(l, store, projectId, run, v.task, v.file, x => onProgress({ step: 'vision', ...x }), signal)
    run = out.run.id
    if (out.result.run.cancelled || !out.result.data) return { run, code: out.result.run.code, cancelled: out.result.run.cancelled, error: out.result.error }
    manifest = out.result.data as VisionTasks
    if (!manifest.vision_tasks.find(t => t.task_id === v.task)?.done) return { run, code: null, cancelled: false, error: `示例附带的视觉结果 ${v.task} 未通过解析器校验，原因见视觉任务页` }
  }
  onProgress({ step: 'build', done: 0, total: 0 })
  const b = await build(l, store.runDir(projectId, run), signal)
  if (b.data) await store.markBuilt(projectId, run)
  return { run, code: b.run.code, cancelled: b.run.cancelled, error: b.error }
}

/** build_graph.py: exit 0 = structure check passed, 1 = written but structure check failed, 2 = could not build. */
export async function build(l: Layout, runDir: string, signal?: AbortSignal): Promise<StepResult<unknown>> {
  const out = join(runDir, 'graph', 'knowledge_graph.json')
  const r = await runTool(l, 'build', ['--stage1', join(runDir, 'stage1'), '--output', out], { cwd: runDir, signal })
  await saveRunLog(runDir, 'build', r)
  return (await exists(out)) && r.code !== 2 ? { run: r, data: await readJson(out) } : { run: r, error: (r.stdout + r.stderr).trim().split('\n').slice(-3).join('\n') || '建图失败' }
}
