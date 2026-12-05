// Typed wrapper over the preload bridge (window.suzhi). IPC handlers answer { error } on failure.
import type { Project, AddResult, JobProgress, JobDone } from '../../../shared/project'
import type { Manifest, IrDoc, TaskJson } from './model'
import { parseGraph } from './graphWorker'
import type { GraphSize } from '../../../shared/graphSize'
import type { Notebook } from '../../../shared/notebook'

const s = () => window.suzhi
const check = <T>(x: unknown): T => {
  if (x && typeof x === 'object' && typeof (x as { error?: unknown }).error === 'string' && Object.keys(x as object).length === 1) throw new Error((x as { error: string }).error)
  return x as T
}

export const api = {
  listProjects: async () => check<Project[]>(await s().projects.list()),
  createProject: async (name: string) => check<Project>(await s().projects.create(name)),
  getProject: async (id: string) => check<Project>(await s().projects.get(id)),
  deleteProject: async (id: string) => check<{ ok: boolean }>(await s().projects.delete(id)),
  openSample: async () => check<{ canceled?: boolean; project?: Project; existing?: boolean }>(await s().projects.openSample()),
  demoInfo: async () => check<{ files: number; tasks: string[] } | null>(await s().projects.demoInfo()),
  demo: async () => check<Project>(await s().projects.demo()),
  revealSample: async (id: string) => check<{ ok: boolean }>(await s().projects.revealSample(id)),
  addFiles: async (id: string, paths?: string[]) => check<AddResult>(await s().projects.addFiles(id, paths)),
  parse: async (id: string) => check<{ run: string }>(await s().pipeline.parse(id)),
  importVision: async (id: string, parentRun: string, taskId: string) => check<{ canceled?: boolean; run?: string; code?: number | null; manifest?: Manifest; error?: string }>(await s().pipeline.importVision(id, parentRun, taskId)),
  build: async (id: string, run: string) => check<{ code: number | null; ms: number; error?: string; summary?: Record<string, unknown> }>(await s().pipeline.build(id, run)),
  cancel: async (id: string) => check<{ cancelled: boolean }>(await s().pipeline.cancel(id)),
  /** A run product, or null when it does not exist (yet). */
  read: async <T>(id: string, run: string, rel: string): Promise<T | null> => {
    const x = await s().readRun(id, run, rel)
    return x && typeof x === 'object' && typeof (x as { error?: unknown }).error === 'string' && Object.keys(x as object).length === 1 ? null : (x as T)
  },
  manifest: (id: string, run: string) => api.read<Manifest>(id, run, 'stage1/manifest.json'),
  /** Parsed in a worker, from the file's bytes: parsing a set-A graph (3 MB) in either process held up the window. */
  graph: async (id: string, run: string) => {
    const b = await s().readRunBytes(id, run, 'graph/knowledge_graph.json')
    return b instanceof Uint8Array ? parseGraph(b) : null
  },
  graphSize: async (id: string, run: string) => check<GraphSize>(await s().graphSize(id, run)),
  pickSizeBase: async () => check<{ canceled?: boolean; path?: string; size?: GraphSize }>(await s().pickSizeBase()),
  notebook: async (id: string) => check<Notebook>(await s().notebook.get(id)),
  saveNotebook: async (id: string, nb: Notebook) => check<{ ok: boolean }>(await s().notebook.set(id, nb)),
  exportNotebook: async (id: string, name: string, text: string) => check<{ canceled?: boolean; path?: string }>(await s().notebook.export(id, name, text)),
  ir: (id: string, run: string, doc: string) => api.read<IrDoc>(id, run, `stage1/ir/${doc}.json`),
  visionTask: (id: string, run: string, task: string) => api.read<TaskJson>(id, run, `stage1/vision/${task}/task.json`),
  onProgress: (cb: (p: JobProgress) => void) => s().on('job:progress', p => cb(p as JobProgress)),
  onDone: (cb: (d: JobDone) => void) => s().on('job:done', d => cb(d as JobDone)),
  pathForFile: (f: File) => s().pathForFile(f)
}

/** URL for a file inside a run directory, served by the main process's suzhi:// protocol. */
export const runUrl = (id: string, run: string, rel: string) => `suzhi://${encodeURIComponent(id)}/${encodeURIComponent(run)}/${rel.split('/').map(encodeURIComponent).join('/')}`
