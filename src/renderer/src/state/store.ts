import { create } from 'zustand'
import { api } from '../lib/api'
import type { Project, RunRecord, JobProgress, JobDone } from '../../../shared/project'
import type { Manifest, Graph } from '../lib/model'
import type { PathHop } from '../lib/graphEngine'
import { EMPTY_NOTEBOOK, type Pin } from '../../../shared/notebook'

export type View = 'home' | 'materials' | 'vision' | 'graph' | 'browse' | 'export' | 'system' | 'compare'
export interface Toast { id: number; text: string; icon: string }
/** `demo`: one step of the 试用示例 job; `kind` follows its step, so every page shows it as it shows that step. */
export interface Job { kind: 'parse' | 'vision' | 'build'; label: string; progress?: JobProgress; cancellable: boolean; finished?: { file: string; status: string; doc?: string }[]; demo?: boolean }
export interface RunState { record: RunRecord; index: number; manifest: Manifest | null; graph: Graph | null }
/** Where the 检索 page is: card history (null = the overview), search text, and the evidence open in the
 *  reader. Kept here so a trip to the graph and back returns to the same place. */
export interface BrowseState { hist: (string | null)[]; pos: number; query: string; evidence: string | null }
const BROWSE0: BrowseState = { hist: [null], pos: 0, query: '', evidence: null }

interface State {
  view: View
  projects: Project[]
  project: Project | null
  run: RunState | null
  job: Job | null
  toasts: Toast[]
  browse: BrowseState
  /** a path the graph view should replay (a cause chain from the 检索 page) */
  graphPath: { title: string; kind: string; hops: PathHop[] } | null
  /** a node the graph view should select and centre when it opens */
  graphFocus: string | null
  /** newest run that never finished (cancelled, failed, or the app was closed); the view shows the last complete run */
  incomplete: RunRecord | null
  /** startup integrity result; false locks the pipeline */
  integrityOk: boolean | null
  /** the state-label legend when open: `focus` is the label clicked (`field:value`), `at` the element it opened from */
  legend: { focus?: string; at?: { x: number; y: number; w: number; h: number } } | null
  openLegend(focus?: string, at?: { x: number; y: number; w: number; h: number }): void
  /** the graph size panel */
  sizeOpen: boolean
  openSize(): void
  closeSize(): void
  /** the open project's evidence notebook (shared/notebook.ts), saved to the project on every change */
  notes: Pin[]
  /** why the project's notebook could not be read; nothing is written over it then */
  notesError: string | null
  notesOpen: boolean
  showNotes(open: boolean): void
  /** pin a line, or unpin it when it is already in the notebook (same key) */
  togglePin(p: Omit<Pin, 'at' | 'note'>): void
  setNote(key: string, note: string): void
  movePin(key: string, d: -1 | 1): void
  removePin(key: string): void
  clearNotes(): void
  closeLegend(): void
  rebuild(): Promise<void>
  showPath(title: string, kind: string, hops: PathHop[]): void
  showInGraph(id: string): void
  /** open a card on the 检索 page (null = overview), as a new step in its history */
  openCard(id: string | null): void
  openEvidence(evidence: string): void
  setBrowse(p: Partial<BrowseState>): void
  go(v: View): void
  toast(text: string, icon?: string): void
  loadProjects(): Promise<void>
  openProject(id: string, runId?: string): Promise<void>
  closeProject(): void
  createProject(name: string, paths?: string[]): Promise<void>
  /** Pick a graph built outside the app and open it as a read-only development sample. */
  openSample(): Promise<void>
  /** 试用示例: a new project from the bundled public sample; parse, import its vision result and build in one job,
   *  then show the graph. */
  startDemo(): Promise<void>
  /** Move a project to the system Recycle Bin (restorable); true when done. The caller refreshes the list
   *  (the home page first lets the card fold away). */
  deleteProject(id: string): Promise<boolean>
  addFiles(paths?: string[]): Promise<void>
  loadRun(runId?: string): Promise<void>
  parse(): Promise<void>
  cancel(): Promise<void>
  importVision(taskId: string): Promise<void>
}

let toastId = 0
const DEMO_LABEL = { parse: '试用示例：解析材料', vision: '试用示例：导入视觉结果并重新解析', build: '试用示例：建图' } as const

export const useApp = create<State>((set, get) => ({
  view: 'home', projects: [], project: null, run: null, job: null, toasts: [], browse: BROWSE0, graphPath: null, graphFocus: null, incomplete: null, integrityOk: null, legend: null,
  openLegend: (focus, at) => set({ legend: { focus, at } }),
  sizeOpen: false,
  openSize: () => set({ sizeOpen: true, legend: null }),
  closeSize: () => set({ sizeOpen: false }),
  notes: [], notesError: null, notesOpen: false,
  showNotes: open => set({ notesOpen: open }),
  togglePin: p => saveNotes(get().notes.some(x => x.key === p.key) ? get().notes.filter(x => x.key !== p.key) : [...get().notes, { ...p, at: new Date().toISOString(), note: '' }]),
  setNote: (key, note) => saveNotes(get().notes.map(x => (x.key === key ? { ...x, note } : x))),
  movePin: (key, d) => { const a = [...get().notes], i = a.findIndex(x => x.key === key), j = i + d; if (i < 0 || j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; saveNotes(a) },
  removePin: key => saveNotes(get().notes.filter(x => x.key !== key)),
  clearNotes: () => saveNotes([]),
  closeLegend: () => set({ legend: null }),
  rebuild: async () => { const r = useApp.getState().run; if (r && !useApp.getState().job) await buildAndLoad(r.record.id, '图谱已重新生成') },
  showPath: (title, kind, hops) => set({ graphPath: { title, kind, hops }, graphFocus: null, view: 'graph' }),
  showInGraph: id => set({ graphFocus: id, graphPath: null, view: 'graph' }),
  openCard: id => set(s => {
    const b = s.browse
    if (b.hist[b.pos] === id) return { view: 'browse' }
    // A new card closes the reader: the evidence open there belonged to the previous card.
    return { view: 'browse', browse: { ...b, hist: [...b.hist.slice(0, b.pos + 1), id].slice(-60), pos: Math.min(b.pos + 1, 59), evidence: null } }
  }),
  openEvidence: evidence => set(s => ({ view: 'browse', browse: { ...s.browse, evidence } })),
  setBrowse: p => set(s => ({ browse: { ...s.browse, ...p } })),

  go: v => set({ view: v, legend: null }),
  toast: (text, icon = 'i-info') => {
    const t = { id: ++toastId, text, icon }
    set(s => ({ toasts: [...s.toasts, t] }))
    setTimeout(() => set(s => ({ toasts: s.toasts.filter(x => x.id !== t.id) })), 3200)
  },
  loadProjects: async () => set({ projects: await api.listProjects() }),

  openProject: async (id, runId) => {
    const project = await api.getProject(id)
    let notesError: string | null = null
    const nb = await api.notebook(id).catch(e => { notesError = (e as Error).message; return EMPTY_NOTEBOOK })
    set({ project, run: null, notes: nb.pins, notesError })
    const v0 = get().view
    await get().loadRun(runId)
    // The process rail is usable while the run loads; if the user already went somewhere, stay there.
    if (get().view !== v0 || get().project?.id !== id) return
    const r = get().run
    set({ view: r?.manifest && r.graph ? 'graph' : 'materials' })
  },
  closeProject: () => { set({ project: null, run: null, view: 'home', browse: BROWSE0, graphPath: null, graphFocus: null, legend: null, sizeOpen: false, notes: [], notesError: null, notesOpen: false }); void get().loadProjects() },

  createProject: async (name, paths) => {
    const p = await api.createProject(name)
    if (paths?.length) await api.addFiles(p.id, paths)
    await get().openProject(p.id)
    set({ view: 'materials' })
    get().toast(`已创建项目「${p.name}」`, 'i-check')
  },
  openSample: async () => {
    try {
      const r = await api.openSample()
      if (r.canceled || !r.project) return
      await get().openProject(r.project.id)
      get().toast(r.existing ? `这份图谱已经打开过，沿用「${r.project.name}」` : `已只读打开「${r.project.name}」（外部图谱）`, 'i-layers')
    } catch (e) { get().toast(`没有打开开发样例：${(e as Error).message}`, 'i-alert') }
  },
  startDemo: async () => {
    if (get().job) return
    try {
      const p = await api.demo()
      set({ job: { kind: 'parse', label: DEMO_LABEL.parse, cancellable: true, demo: true, progress: { project: p.id, step: 'parse', done: 0, total: p.materials.length } } })
      await get().openProject(p.id)
    } catch (e) { set({ job: null }); get().toast(`没有建成试用示例：${(e as Error).message}`, 'i-alert'); void get().loadProjects() }
  },
  deleteProject: async id => {
    const name = get().projects.find(p => p.id === id)?.name ?? id
    if (get().project?.id === id) get().closeProject()
    try {
      await api.deleteProject(id)
      get().toast(`已把项目「${name}」移到回收站，需要时可以从回收站还原`, 'i-check')
      return true
    } catch (e) {
      get().toast(`没有删除「${name}」：${(e as Error).message}`, 'i-alert')
      void get().loadProjects()
      return false
    }
  },
  addFiles: async paths => {
    const p = get().project; if (!p) return
    const r = await api.addFiles(p.id, paths)
    set({ project: await api.getProject(p.id) })
    if (r.added.length) get().toast(`已添加 ${r.added.length} 份材料，原文件保持只读`, 'i-check')
    for (const s of r.skipped.slice(0, 3)) get().toast(`未添加 ${s.path.split(/[\\/]/).pop()}：${s.reason}`, 'i-alert')
  },

  loadRun: async runId => {
    const p = get().project; if (!p) return
    const runs = p.runs
    let record = runId ? runs.find(r => r.id === runId) : runs[runs.length - 1]
    if (!record) { set({ run: null, incomplete: null, browse: BROWSE0 }); return }
    let incomplete: RunRecord | null = null
    let manifest = await api.manifest(p.id, record.id)
    if (!manifest && !runId) {
      incomplete = record
      for (let i = runs.length - 2; i >= 0; i--) { const m = await api.manifest(p.id, runs[i].id); if (m) { record = runs[i]; manifest = m; break } }
    }
    const graph = await api.graph(p.id, record.id)
    // A new run gets a fresh 检索 page: card ids from the previous graph may mean something else now.
    set({ run: { record, index: runs.indexOf(record) + 1, manifest, graph }, incomplete: incomplete && incomplete.id !== record.id ? incomplete : manifest ? null : incomplete, browse: BROWSE0, graphPath: null, graphFocus: null })
  },

  parse: async () => {
    const p = get().project; if (!p || get().job) return
    set({ job: { kind: 'parse', label: '解析中', cancellable: true, progress: { project: p.id, step: 'parse', done: 0, total: p.materials.length } } })
    try { await api.parse(p.id) } catch (e) { set({ job: null }); get().toast(String((e as Error).message), 'i-alert') }
  },
  cancel: async () => { const p = get().project; if (p) await api.cancel(p.id) },

  importVision: async taskId => {
    const p = get().project, r = get().run; if (!p || !r || get().job) return
    set({ job: { kind: 'vision', label: '导入视觉结果并重新解析', cancellable: false } })
    try {
      const res = await api.importVision(p.id, r.record.id, taskId)
      if (res.canceled) { set({ job: null }); return }
      set({ project: await api.getProject(p.id) })
      const task = res.manifest?.vision_tasks.find(t => t.task_id === taskId)
      if (task?.done) { await buildAndLoad(res.run!, '视觉结果已合并，图谱已按新运行重建'); set({ view: 'vision' }) }
      else { set({ job: null }); await get().loadRun(res.run); get().toast('视觉结果未通过校验，原因见视觉任务页', 'i-alert') }
    } catch (e) { set({ job: null }); get().toast(String((e as Error).message), 'i-alert') }
  }
}))

/** Set the notebook and write it to the project. Writes go one after another, so the file ends as the last change. */
let saving: Promise<unknown> = Promise.resolve()
function saveNotes(pins: Pin[]) {
  const { project: p, notesError } = useApp.getState(); if (!p) return
  if (notesError) { useApp.getState().toast(`笔记文件无法读取，为免覆盖已停止保存：${notesError}`, 'i-alert'); return }
  useApp.setState({ notes: pins })
  saving = saving.then(() => api.saveNotebook(p.id, { version: 1, pins })).catch(e => useApp.getState().toast(`笔记没有保存：${(e as Error).message}`, 'i-alert'))
}

/** Build the graph for a run, then show it. build_graph.py exit 1 still writes the graph (structure check failed). */
async function buildAndLoad(runId: string, doneText: string) {
  const { project } = useApp.getState(); if (!project) return
  useApp.setState({ job: { kind: 'build', label: '建图中', cancellable: false } })
  const b = await api.build(project.id, runId).catch(e => ({ code: null, ms: 0, error: String((e as Error).message) }))
  useApp.setState({ job: null, project: await api.getProject(project.id) })
  await useApp.getState().loadRun(runId)
  if (b.code === 0) useApp.getState().toast(doneText, 'i-check')
  else if (b.code === 1) useApp.getState().toast('图谱已生成，但结构检查未通过，详见运行日志', 'i-alert')
  else useApp.getState().toast(`建图失败：${b.error ?? '未知原因'}`, 'i-alert')
}

// Pipeline events from the main process.
api.onProgress(p => {
  const s = useApp.getState()
  if (s.project?.id !== p.project || !s.job) return
  if (s.job.demo && p.step !== s.job.kind) { // the 试用示例 moved on to its next step
    useApp.setState({ job: { ...s.job, kind: p.step, label: DEMO_LABEL[p.step], progress: p, finished: [] } })
    if (p.step === 'vision') void demoParsed()
    return
  }
  if (s.job.kind === 'parse' || s.job.kind === 'vision') useApp.setState({ job: { ...s.job, progress: p, finished: p.file ? [...(s.job.finished ?? []), { file: p.file, status: p.status ?? 'ok', doc: p.doc }] : s.job.finished } })
})
api.onDone(async d => {
  const s = useApp.getState()
  if (s.project?.id !== d.project) return
  if (d.step === 'demo') { await demoDone(d); return }
  useApp.setState({ job: null, project: await api.getProject(d.project) })
  // Cancelled or failed: show the last complete run and flag this one as unfinished.
  if (d.cancelled) { await s.loadRun(); s.toast('已取消解析；已完成的部分保留在本次运行目录中', 'i-x'); return }
  if (d.code === 0 || d.code === 1) await buildAndLoad(d.run, d.code === 0 ? '解析完成，图谱已生成' : '解析完成但有文件失败，图谱已按成功的文件生成')
  else { await s.loadRun(); s.toast(`解析失败：${d.error ?? `退出码 ${d.code}`}`, 'i-alert') }
})

/** 试用示例, parse done: show its run (the vision task is now listed) and, if the user is still watching the materials,
 *  the vision page while the bundled result is imported. */
async function demoParsed() {
  const { project } = useApp.getState(); if (!project) return
  useApp.setState({ project: await api.getProject(project.id) })
  await useApp.getState().loadRun()
  if (useApp.getState().view === 'materials') useApp.getState().go('vision')
}
async function demoDone(d: JobDone) {
  const s = useApp.getState()
  const project = await api.getProject(d.project)
  useApp.setState({ job: null, project })
  if (d.cancelled) { await s.loadRun(); s.toast('已取消试用示例；已完成的运行保留在项目中', 'i-x'); return }
  await s.loadRun(d.run || undefined)
  if (d.error || (d.code !== 0 && d.code !== 1)) { s.toast(`试用示例没有完成：${d.error ?? `退出码 ${d.code}`}`, 'i-alert'); return }
  if (['materials', 'vision'].includes(useApp.getState().view)) useApp.getState().go('graph')
  s.toast(d.code === 0 ? `试用示例已就绪：${project.materials.length} 份材料已解析，平台此前的看图结果已合并，图谱已生成` : '图谱已生成，但结构检查未通过，详见运行日志', d.code === 0 ? 'i-check' : 'i-alert')
}
