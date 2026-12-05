// IPC for projects and the pipeline. Long steps report progress on 'job:progress' and finish on
// 'job:done'; one job per project at a time, cancellable. Every step is written to the app log.
import { app, BrowserWindow, dialog, ipcMain, shell, webContents } from 'electron'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import type { Layout } from './backend/core'
import { ProjectStore } from './store/projects'
import { parse, importVision, build, demo, findDemo } from './pipeline'
import { plan, exportRun, type ExportKey } from './export'
import type { AppLog } from './log'
import createSizeWorker from './sizeWorker?nodeWorker'
import type { GraphSize } from '../shared/graphSize'
import type { Notebook } from '../shared/notebook'

type Job = { controller: AbortController; kind: string; run?: string }

/** Registers the handlers; returns a function that cancels every running job (used on quit). */
export function registerProjectIpc(opts: { store: ProjectStore; layout: Layout; log: AppLog; ready: () => boolean; owner: () => BrowserWindow | null; demo: { materials: string; vision: string } }): () => void {
  const { store, layout: L, log } = opts
  const jobs = new Map<string, Job>()
  const ours = (e: Electron.IpcMainInvokeEvent) => e.sender === opts.owner()?.webContents
  const guard = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (e: Electron.IpcMainInvokeEvent, ...a: A): Promise<R | { error: string }> => {
    if (!ours(e)) return { error: '拒绝：请求不是来自应用窗口' }
    try { return await fn(...a) } catch (err) { await log.write('ipc.error', { message: String((err as Error)?.message ?? err) }); return { error: String((err as Error)?.message ?? err) } }
  }
  const send = (channel: string, payload: unknown) => { for (const wc of webContents.getAllWebContents()) if (wc === opts.owner()?.webContents) wc.send(channel, payload) }
  const needBackend = () => { if (!opts.ready()) throw new Error('后端核验未通过，已拒绝运行') }
  const refuseSample = async (id: string) => { if ((await store.get(id)).sample) throw new Error('开发样例只读：不能添加材料、解析或建图') }
  const startJob = (projectId: string, kind: string): AbortController => {
    if (jobs.has(projectId)) throw new Error(`该项目正在${jobs.get(projectId)!.kind}，请等待完成或先取消`)
    const c = new AbortController(); jobs.set(projectId, { controller: c, kind }); return c
  }
  const inRun = (projectId: string, run: string, rel: string) => {
    const base = resolve(store.runDir(projectId, run)) + sep, p = resolve(base, rel)
    if (!p.startsWith(base)) throw new Error('路径不在运行目录内')
    return p
  }

  ipcMain.handle('projects:list', guard(async () => store.list()))
  ipcMain.handle('projects:create', guard(async (name: string) => { const p = await store.create(name); await log.write('project.create', { id: p.id, name: p.name }); return p }))
  ipcMain.handle('projects:get', guard(async (id: string) => store.get(id)))
  /** Move a project (its material copies and every run) to the system Recycle Bin, where it can be restored.
   *  The user's original files are never touched. Refused while a job runs for the project. */
  ipcMain.handle('projects:delete', guard(async (id: string) => {
    if (jobs.has(id)) throw new Error(`该项目正在${jobs.get(id)!.kind}，请等待完成或先取消`)
    const dir = resolve(store.dir(id))
    if (!/^p-[\w-]+$/.test(id) || dirname(dir) !== resolve(store.root)) throw new Error('项目编号无效')
    const p = await store.get(id) // only a folder with a project.json is a project
    try { await shell.trashItem(dir) } catch (err) { throw new Error(`无法移到回收站，可能有文件正被其他程序打开（${String((err as Error)?.message ?? err)}）`) }
    await log.write('project.delete', { id, name: p.name, materials: p.materials.length, runs: p.runs.length, to: 'recycle-bin' })
    return { ok: true }
  }))
  /** Open a graph built outside the app (e.g. a backend candidate) as a read-only development sample. The
   *  same content opened again returns the existing sample. The parse folder is asked for only when the
   *  graph's generator.stage1_dir does not lead to one that matches it. */
  ipcMain.handle('projects:openSample', guard(async () => {
    const r = await dialog.showOpenDialog(opts.owner()!, { title: '打开开发样例图谱（只读）', properties: ['openFile'], filters: [{ name: '知识图谱 JSON', extensions: ['json'] }] })
    if (r.canceled) return { canceled: true }
    const graph = r.filePaths[0], check = await store.inspectSample(graph)
    const existing = await store.findSample(check.sha256)
    if (existing) return { project: existing, existing: true }
    let stage1 = check.stage1
    if (!stage1) {
      const d = await dialog.showOpenDialog(opts.owner()!, { title: '没有找到这个图谱的解析结果：请选择对应的 parsed 目录', properties: ['openDirectory'] })
      if (d.canceled) return { canceled: true }
      const why = await store.problemWithStage1(d.filePaths[0], check.docs)
      if (why) throw new Error(why)
      stage1 = d.filePaths[0]
    }
    const p = await store.createSample(graph, check, stage1)
    await log.write('sample.open', { id: p.id, graph, sha256: check.sha256, schema: check.schema, builder: check.builder, stage1 })
    return { project: p }
  }))
  /** 试用示例: what the bundled public sample holds, or null when this package has none. */
  ipcMain.handle('projects:demoInfo', guard(async () => { const d = await findDemo(opts.demo); return d && { files: d.materials.length, tasks: d.vision.map(v => v.task) } }))
  /** 试用示例: a new ordinary project from the bundled sample, then parse → import its vision results → build as one
   *  job. Progress comes on 'job:progress' (step parse, vision, build), the end on 'job:done' with step 'demo'. */
  ipcMain.handle('projects:demo', guard(async () => {
    needBackend()
    const d = await findDemo(opts.demo)
    if (!d) throw new Error('这个软件包没有附带示例材料（samples/dev-02）')
    const p = await store.create('试用示例 · dev-02')
    const add = await store.addMaterials(p.id, d.materials)
    await log.write('project.create', { id: p.id, name: p.name, demo: opts.demo.materials, added: add.added.length, skipped: add.skipped })
    if (add.skipped.length) throw new Error(`示例材料没有全部复制进项目：${add.skipped.map(x => x.reason).join('；')}`)
    const c = startJob(p.id, '试用示例')
    void demo(L, store, p.id, d.vision, x => send('job:progress', { project: p.id, ...x }), c.signal)
      .catch(e => ({ run: '', code: null, cancelled: false, error: String((e as Error)?.message ?? e) }))
      .then(async r => {
        jobs.delete(p.id)
        await log.write('pipeline.demo', { project: p.id, run: r.run, code: r.code, cancelled: r.cancelled, error: r.error, vision: d.vision.map(v => v.file) })
        send('job:done', { project: p.id, run: r.run, step: 'demo', code: r.code, cancelled: r.cancelled, error: r.error })
      })
    return store.get(p.id)
  }))
  ipcMain.handle('project:revealSample', guard(async (id: string) => {
    const p = await store.get(id); if (!p.sample) throw new Error('这个项目不是开发样例')
    shell.showItemInFolder(p.sample.graph); return { ok: true }
  }))
  ipcMain.handle('projects:addFiles', guard(async (id: string, paths?: string[]) => {
    await refuseSample(id)
    let files = paths
    if (!files) {
      const r = await dialog.showOpenDialog(opts.owner()!, { title: '添加材料', properties: ['openFile', 'multiSelections'], filters: [{ name: '支持的材料', extensions: ['pdf', 'docx', 'docm', 'xlsx', 'xlsm', 'pptx', 'pptm', 'png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'tif', 'tiff', 'csv', 'txt', 'md'] }] })
      if (r.canceled) return { added: [], skipped: [] }
      files = r.filePaths
    }
    const res = await store.addMaterials(id, files)
    await log.write('materials.add', { project: id, added: res.added.map(m => m.name), skipped: res.skipped })
    return res
  }))

  ipcMain.handle('pipeline:parse', guard(async (id: string) => {
    needBackend(); await refuseSample(id)
    const c = startJob(id, '解析')
    const run = await store.newRun(id, 'parse')
    jobs.get(id)!.run = run.id
    void parse(L, store, id, run, p => send('job:progress', { project: id, run: run.id, step: 'parse', ...p }), c.signal).then(async r => {
      jobs.delete(id)
      await log.write('pipeline.parse', { project: id, run: run.id, code: r.run.code, ms: r.run.ms, cancelled: r.run.cancelled, error: r.error })
      send('job:done', { project: id, run: run.id, step: 'parse', code: r.run.code, cancelled: r.run.cancelled, error: r.error })
    })
    return { run: run.id }
  }))
  ipcMain.handle('pipeline:importVision', guard(async (id: string, parentRun: string, taskId: string) => {
    needBackend(); await refuseSample(id)
    const r = await dialog.showOpenDialog(opts.owner()!, { title: `导入 ${taskId} 的视觉结果`, properties: ['openFile'], filters: [{ name: '视觉结果 JSON', extensions: ['json'] }] })
    if (r.canceled) return { canceled: true }
    const c = startJob(id, '合并视觉结果')
    const out = await importVision(L, store, id, parentRun, taskId, r.filePaths[0], p => send('job:progress', { project: id, step: 'vision', ...p }), c.signal).finally(() => jobs.delete(id))
    await log.write('pipeline.vision', { project: id, parent: parentRun, run: out.run.id, task: taskId, source: r.filePaths[0], code: out.result.run.code })
    return { run: out.run.id, code: out.result.run.code, manifest: out.result.data, error: out.result.error }
  }))
  ipcMain.handle('pipeline:build', guard(async (id: string, run: string) => {
    needBackend(); await refuseSample(id)
    const c = startJob(id, '建图')
    const r = await build(L, store.runDir(id, run), c.signal).finally(() => jobs.delete(id))
    if (r.data) await store.markBuilt(id, run)
    await log.write('pipeline.build', { project: id, run, code: r.run.code, ms: r.run.ms, error: r.error })
    return { code: r.run.code, ms: r.run.ms, error: r.error, summary: (r.data as { summary?: unknown } | undefined)?.summary }
  }))
  ipcMain.handle('pipeline:cancel', guard(async (id: string) => { const j = jobs.get(id); j?.controller.abort(); await log.write('pipeline.cancel', { project: id, kind: j?.kind }); return { cancelled: !!j } }))

  ipcMain.handle('project:openMaterial', guard(async (id: string, name: string) => {
    const base = resolve(store.materialsDir(id)) + sep, p = resolve(base, name)
    if (!p.startsWith(base)) throw new Error('路径不在项目材料目录内')
    const err = await shell.openPath(p); return { ok: !err, error: err || undefined }
  }))
  let lastExport: string | null = null
  ipcMain.handle('export:plan', guard(async (id: string, run: string) => plan(store, id, run, log.file)))
  ipcMain.handle('export:run', guard(async (id: string, run: string, keys: ExportKey[]) => {
    const r = await dialog.showOpenDialog(opts.owner()!, { title: '选择导出位置', properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled) return { canceled: true }
    const res = await exportRun(store, id, run, keys, r.filePaths[0], log.file, app.getVersion())
    lastExport = res.dir
    await log.write('export', { project: id, run, keys, dir: res.dir, files: res.files, bytes: res.bytes })
    return res
  }))
  ipcMain.handle('export:reveal', guard(async () => { if (!lastExport) throw new Error('还没有导出'); const err = await shell.openPath(lastExport); return { ok: !err } }))
  ipcMain.handle('run:reveal', guard(async (id: string, run: string, rel: string) => { const p = inRun(id, run, rel); const err = await shell.openPath(p); return { ok: !err, error: err || undefined } }))

  /** Read a JSON or text product of a run (manifest, graph, IR, views). */
  ipcMain.handle('run:read', guard(async (id: string, run: string, rel: string) => {
    const p = inRun(id, run, rel)
    const st = await stat(p).catch(() => null)
    if (!st?.isFile()) return { error: '不存在' } // not produced (yet): normal, not logged
    const text = await readFile(p, 'utf8')
    return rel.endsWith('.json') ? JSON.parse(text) : text
  }))
  /** The same file's bytes, unparsed: the page parses the graph (3 MB at set A scale) in a worker, and parsing it
   *  here would hold up this process's thread, which also runs the window. */
  ipcMain.handle('run:readBytes', guard(async (id: string, run: string, rel: string) => {
    const p = inRun(id, run, rel)
    const st = await stat(p).catch(() => null)
    return st?.isFile() ? readFile(p) : null
  }))

  /** Size of a graph file by section (shared/graphSize.ts), measured in a worker thread; kept while the file is unchanged. */
  const sizes = new Map<string, { mtime: number; size: GraphSize }>()
  const sizeOf = async (file: string): Promise<GraphSize> => {
    const st = await stat(file), hit = sizes.get(file)
    if (hit && hit.mtime === st.mtimeMs) return hit.size
    const r = await new Promise<{ size?: GraphSize; error?: string }>((res, rej) => { const w = createSizeWorker({ workerData: file }); w.once('message', res); w.once('error', rej) })
    if (!r.size) throw new Error(r.error ?? '无法计算图谱体积')
    sizes.set(file, { mtime: st.mtimeMs, size: r.size })
    return r.size
  }
  ipcMain.handle('run:size', guard(async (id: string, run: string) => sizeOf(inRun(id, run, 'graph/knowledge_graph.json'))))
  /** Another graph to compare with (a candidate, the accepted main): picked by the user, only read. */
  ipcMain.handle('size:pickBase', guard(async () => {
    const r = await dialog.showOpenDialog(opts.owner()!, { title: '选择对照的图谱（只读取，计算体积）', properties: ['openFile'], filters: [{ name: '知识图谱 JSON', extensions: ['json'] }] })
    if (r.canceled) return { canceled: true }
    return { path: r.filePaths[0], size: await sizeOf(r.filePaths[0]) }
  }))

  ipcMain.handle('notebook:get', guard(async (id: string) => store.readNotebook(id)))
  ipcMain.handle('notebook:set', guard(async (id: string, nb: Notebook) => { await store.writeNotebook(id, nb); return { ok: true } }))
  ipcMain.handle('notebook:export', guard(async (id: string, name: string, text: string) => {
    const r = await dialog.showSaveDialog(opts.owner()!, { title: '导出证据笔记', defaultPath: join(app.getPath('documents'), name), filters: [{ name: 'Markdown', extensions: ['md'] }] })
    if (r.canceled || !r.filePath) return { canceled: true }
    await writeFile(r.filePath, text, 'utf8')
    await log.write('notebook.export', { project: id, file: r.filePath, chars: text.length })
    return { path: r.filePath }
  }))
  return () => { for (const j of jobs.values()) j.controller.abort() }
}
