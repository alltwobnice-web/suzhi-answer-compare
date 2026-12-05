// Projects and runs on disk (no Electron imports, so check scripts can use it).
// Materials are copied into the project and marked read-only. Every parse, vision merge or
// rebuild writes a new run directory, so earlier results are never changed.
import { copyFile, cp, mkdir, readdir, readFile, rm, writeFile, stat, chmod, rename } from 'node:fs/promises'
import { createHash, randomBytes } from 'node:crypto'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { PINS } from '../../shared/pins'
import { EMPTY_NOTEBOOK, type Notebook } from '../../shared/notebook'

/** Extensions parse_materials.py 0.3.2 reads (hkg/runner.py EXT). */
export const SUPPORTED = new Set(['.pdf', '.docx', '.docm', '.xlsx', '.xlsm', '.pptx', '.pptm', '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.tif', '.tiff', '.csv', '.txt', '.md'])
export const LEGACY: Record<string, string> = { '.doc': 'Word 97-2003', '.xls': 'Excel 97-2003', '.ppt': 'PowerPoint 97-2003' }

import type { Material, RunReason, RunRecord, Project, AddResult, SampleSource } from '../../shared/project'
export type { Material, RunReason, RunRecord, Project, AddResult, SampleSource }

/** What a graph file says about itself, checked before it becomes a development sample. */
export interface SampleCheck { sha256: string; schema: string; builder: string; parser: string; generatedAt?: string; docs: { doc: string; file: string }[]; stage1: string | null }

const now = () => new Date().toISOString()
const stamp = () => now().replace(/[-:]/g, '').replace('T', '-').replace(/\.(\d{3})Z$/, '-$1')
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex')

async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
  await rename(tmp, path)
}

export class ProjectStore {
  constructor(readonly root: string) {}

  dir(id: string): string { return join(this.root, id) }
  materialsDir(id: string): string { return join(this.dir(id), 'materials') }
  runDir(id: string, run: string): string { return join(this.dir(id), 'runs', run) }
  /** The project's evidence notebook (shared/notebook.ts); empty when none was written yet. */
  async readNotebook(id: string): Promise<Notebook> {
    const text = await readFile(join(this.dir(id), 'notebook.json'), 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e })
    if (text === null) return EMPTY_NOTEBOOK
    let nb: Notebook
    try { nb = JSON.parse(text) } catch (e) { throw new Error(`笔记文件已损坏（notebook.json：${(e as Error).message}）`) }
    if (nb?.version !== 1 || !Array.isArray(nb.pins)) throw new Error('笔记文件的格式无法识别（notebook.json）')
    return nb
  }
  async writeNotebook(id: string, nb: Notebook): Promise<void> { await this.get(id); await writeJsonAtomic(join(this.dir(id), 'notebook.json'), nb) }

  async create(name: string): Promise<Project> {
    const id = `p-${stamp().slice(0, 8)}-${randomBytes(3).toString('hex')}`
    const p: Project = { schema: 'suzhi-project/1', id, name: name.trim() || '未命名项目', createdAt: now(), updatedAt: now(), materials: [], runs: [] }
    await mkdir(this.materialsDir(id), { recursive: true })
    await mkdir(join(this.dir(id), 'runs'), { recursive: true })
    await this.save(p)
    return p
  }

  async get(id: string): Promise<Project> {
    return JSON.parse(await readFile(join(this.dir(id), 'project.json'), 'utf8'))
  }

  async list(): Promise<Project[]> {
    let names: string[] = []
    try { names = await readdir(this.root) } catch { return [] }
    const out: Project[] = []
    for (const n of names) { try { out.push(await this.get(n)) } catch { /* not a project folder */ } }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async save(p: Project): Promise<void> {
    p.updatedAt = now()
    await writeJsonAtomic(join(this.dir(p.id), 'project.json'), p)
  }

  /** Copy files in (read-only). Same content under the same name is skipped; a different file with a taken name gets “ (2)”. */
  async addMaterials(id: string, paths: string[]): Promise<AddResult> {
    const p = await this.get(id), res: AddResult = { added: [], skipped: [] }
    for (const src of paths) {
      const ext = extname(src).toLowerCase()
      if (LEGACY[ext]) { res.skipped.push({ path: src, reason: `旧版二进制格式（${LEGACY[ext]}），请另存为新格式后再导入` }); continue }
      if (!SUPPORTED.has(ext)) { res.skipped.push({ path: src, reason: '不支持的文件类型' }); continue }
      let data: Buffer
      try { if (!(await stat(src)).isFile()) throw new Error(); data = await readFile(src) } catch { res.skipped.push({ path: src, reason: '无法读取文件' }); continue }
      const hash = sha256(data)
      if (p.materials.some(m => m.sha256 === hash)) { res.skipped.push({ path: src, reason: '内容相同的文件已在项目中' }); continue }
      let name = basename(src)
      for (let k = 2; p.materials.some(m => m.name.toLowerCase() === name.toLowerCase()); k++) name = basename(src, extname(src)) + ` (${k})` + extname(src)
      const dest = join(this.materialsDir(id), name)
      await copyFile(src, dest)
      await chmod(dest, 0o444)
      const m: Material = { name, size: data.length, sha256: hash, source: src, addedAt: now() }
      p.materials.push(m); res.added.push(m)
    }
    if (res.added.length) await this.save(p)
    return res
  }

  /** A fresh run directory; nothing earlier is touched. `versions` names who built it when it was not the
   *  built-in backend (development samples). */
  async newRun(id: string, reason: RunReason, parent?: string, versions?: { backend: string; parser: string }): Promise<RunRecord & { dir: string }> {
    const p = await this.get(id)
    let run = `r-${stamp()}`
    while (p.runs.some(r => r.id === run)) run += 'x'
    const dir = this.runDir(id, run)
    for (const sub of ['stage1', 'graph', 'answers', 'logs']) await mkdir(join(dir, sub), { recursive: true })
    const rec: RunRecord = { id: run, createdAt: now(), reason, parent, backend: versions?.backend ?? PINS.backendVersion, parser: versions?.parser ?? PINS.parserVersion }
    p.runs.push(rec)
    await this.save(p)
    await writeJsonAtomic(join(dir, 'run.json'), versions ? { ...rec, project: id, builtBy: 'outside the app (development sample)' } : { ...rec, project: id, freeze: PINS.freeze, freezeSha256: PINS.freezeSha256 })
    return { ...rec, dir }
  }

  /** A graph (re)built in a run by the built-in backend. A run made before a backend switch keeps its parse, and from
   *  now on records the builder that wrote its graph (project.json and run.json), so nothing claims the old one. */
  async markBuilt(id: string, run: string): Promise<void> {
    const p = await this.get(id), r = p.runs.find(x => x.id === run)
    if (!r || r.backend === PINS.backendVersion) return
    const before = r.backend
    r.backend = PINS.backendVersion
    await this.save(p)
    const file = join(this.runDir(id, run), 'run.json')
    const j = JSON.parse(await readFile(file, 'utf8').catch(() => '{}'))
    await writeJsonAtomic(file, { ...j, backend: PINS.backendVersion, freeze: PINS.freeze, freezeSha256: PINS.freezeSha256, graphRebuilt: { at: now(), before } })
  }

  /* ---------------- development samples ---------------- */

  /** Read a graph file and say what it is. Throws when it is not an hkg-graph. The parse folder comes from
   *  generator.stage1_dir (relative to the graph's folder, or absolute in older graphs). */
  async inspectSample(graphPath: string): Promise<SampleCheck> {
    const buf = await readFile(graphPath)
    let g: Record<string, any>
    try { g = JSON.parse(buf.toString('utf8')) } catch { throw new Error('这不是有效的 JSON 文件') }
    if (typeof g?.schema !== 'string' || !/^hkg-graph\/\d+(\.\d+)*$/.test(g.schema) || !['documents', 'entities', 'relations', 'events', 'evidence'].every(k => Array.isArray(g[k])))
      throw new Error('这不是 hkg-graph 知识图谱文件（缺少 schema 或 documents、entities、relations、events、evidence）')
    const gen = (g.generator ?? {}) as Record<string, unknown>, sd = typeof gen.stage1_dir === 'string' ? gen.stage1_dir : ''
    const stage1 = sd ? (isAbsolute(sd) ? sd : resolve(dirname(graphPath), sd)) : null
    const docs = (g.documents as { doc?: string; file?: string }[]).map(d => ({ doc: String(d.doc ?? ''), file: String(d.file ?? '') })).filter(d => d.doc)
    return {
      sha256: sha256(buf), schema: g.schema, builder: String(gen.builder ?? '').replace(/^hkg-graph\s*/, '') || '版本不明', parser: String(gen.stage1_parser ?? ''),
      generatedAt: typeof gen.generated_at === 'string' ? gen.generated_at : undefined, docs,
      stage1: stage1 && (await this.problemWithStage1(stage1, docs)) === null ? stage1 : null
    }
  }

  /** null when `dir` is the parse folder this graph was built from: its manifest has every graph document
   *  under the same id and file name (ids alone are positional, D01…), and the reading files the reader
   *  opens are there; otherwise why not. */
  async problemWithStage1(dir: string, docs: { doc: string; file: string }[]): Promise<string | null> {
    let m: { documents?: { doc_id: string; file?: string; ir?: string }[] }
    try { m = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) } catch { return '所选目录中没有解析清单 manifest.json' }
    const have = new Map((m.documents ?? []).map(d => [d.doc_id, d])), name = (f?: string) => basename(String(f ?? '').replace(/\\/g, '/'))
    const missing = docs.filter(d => !have.has(d.doc)), other = docs.filter(d => have.has(d.doc) && d.file && name(have.get(d.doc)!.file) !== name(d.file))
    if (missing.length) return `解析目录与图谱不对应：清单中没有 ${missing.slice(0, 4).map(d => d.doc).join('、')}`
    if (other.length) return `解析目录与图谱不对应：${other[0].doc} 在图谱中是「${name(other[0].file)}」，在清单中是「${name(have.get(other[0].doc)!.file)}」`
    for (const d of docs) { const ir = have.get(d.doc)?.ir; if (ir && !(await stat(join(dir, ir)).then(s => s.isFile(), () => false))) return `解析目录不完整：缺少 ${ir}` }
    return null
  }

  /** An existing sample made from the same graph file content, if any. */
  async findSample(sha: string): Promise<Project | undefined> {
    return (await this.list()).find(p => p.sample?.sha256 === sha)
  }

  /** A new read-only project whose single run holds copies of the graph and of its parse folder. */
  async createSample(graphPath: string, check: SampleCheck, stage1: string): Promise<Project> {
    const p = await this.create(`开发样例 · ${check.builder} · ${basename(dirname(resolve(graphPath)))}`)
    try {
      const run = await this.newRun(p.id, 'sample', undefined, { backend: check.builder, parser: check.parser })
      await copyFile(graphPath, join(run.dir, 'graph', 'knowledge_graph.json'))
      await cp(stage1, join(run.dir, 'stage1'), { recursive: true })
      const copied = sha256(await readFile(join(run.dir, 'graph', 'knowledge_graph.json')))
      if (copied !== check.sha256) throw new Error('复制图谱时内容发生变化，已停止（来源文件可能正在被写入）')
      const q = await this.get(p.id)
      q.sample = { graph: resolve(graphPath), sha256: check.sha256, schema: check.schema, builder: check.builder, parser: check.parser, generatedAt: check.generatedAt, stage1: resolve(stage1), importedAt: now() }
      await this.save(q)
      return q
    } catch (e) {
      // Roll back the half-made project: it holds only the copies made just now.
      await rm(this.dir(p.id), { recursive: true, force: true }).catch(() => undefined)
      throw e
    }
  }
}
