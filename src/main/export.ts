// Export a run into a new folder the user picks: graph, answers (raw JSON + readable Markdown),
// run manifest with hashes, the app's local log, and optionally stage 1 output and materials.
// Nothing in the project is changed. No Electron imports.
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, relative, sep } from 'node:path'
import { PINS } from '../shared/pins'
import type { ProjectStore } from './store/projects'

export type ExportKey = 'graph' | 'answers' | 'manifest' | 'log' | 'stage1' | 'materials'
export interface PlanItem { key: ExportKey; files: { rel: string; bytes: number }[]; bytes: number }

async function walk(dir: string): Promise<string[]> {
  const out: string[] = []
  const go = async (d: string): Promise<void> => { let es; try { es = await readdir(d, { withFileTypes: true }) } catch { return } for (const e of es) { const p = join(d, e.name); if (e.isDirectory()) await go(p); else if (e.isFile()) out.push(p) } }
  await go(dir); return out.sort()
}
const size = async (p: string) => { try { return (await stat(p)).size } catch { return -1 } }

/** What each export option contains for this run: [absolute source, path inside the export folder]. */
async function sources(store: ProjectStore, id: string, run: string, logFile: string): Promise<Record<ExportKey, [string, string][]>> {
  const r = store.runDir(id, run)
  const g = ['knowledge_graph.json', 'knowledge_graph.md', 'agent_review_task.json'].map(f => [join(r, 'graph', f), `graph/${f}`] as [string, string])
  const ans = (await walk(join(r, 'answers'))).map(p => [p, `answers/${relative(join(r, 'answers'), p).split(sep).join('/')}`] as [string, string])
  const logs = (await walk(join(r, 'logs'))).map(p => [p, `logs/run/${relative(join(r, 'logs'), p).split(sep).join('/')}`] as [string, string])
  const s1 = (await walk(join(r, 'stage1'))).map(p => [p, `stage1/${relative(join(r, 'stage1'), p).split(sep).join('/')}`] as [string, string])
  const mats = (await walk(store.materialsDir(id))).map(p => [p, `materials/${relative(store.materialsDir(id), p).split(sep).join('/')}`] as [string, string])
  return { graph: g, answers: ans, manifest: [[join(r, 'run.json'), 'run.json']], log: [[logFile, 'logs/app-log.jsonl'], ...logs], stage1: s1, materials: mats }
}

export async function plan(store: ProjectStore, id: string, run: string, logFile: string): Promise<PlanItem[]> {
  const src = await sources(store, id, run, logFile)
  const items: PlanItem[] = []
  for (const key of Object.keys(src) as ExportKey[]) {
    const files: { rel: string; bytes: number }[] = []
    for (const [abs, rel] of src[key]) { const b = await size(abs); if (b >= 0) files.push({ rel, bytes: b }) }
    if (key === 'answers' && files.length) files.push({ rel: 'answers.md', bytes: 0 })
    if (key === 'manifest') files.push({ rel: 'export_manifest.json', bytes: 0 })
    items.push({ key, files, bytes: files.reduce((n, f) => n + f.bytes, 0) })
  }
  return items
}

const SUPPORT_TEXT: Record<string, string> = { supported: '证据链完整', partial: '证据链有缺口', unsupported: '图谱无依据' }

/** Readable companion to the raw answers; the JSON files stay the record. */
async function answersMarkdown(store: ProjectStore, id: string, run: string, title: string): Promise<string> {
  const dir = join(store.runDir(id, run), 'answers')
  let index: { id: string; question: string; at: string; file: string }[] = []
  try { index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8')) } catch { return '' }
  // the run's own record: these answers were made by the backend of their time, not necessarily the current one
  let rec: { backend?: string; parser?: string; freeze?: string } = {}
  try { rec = JSON.parse(await readFile(join(store.runDir(id, run), 'run.json'), 'utf8')) } catch { /* no record */ }
  const out = [`# 问答导出：${title}`, '', `运行 ${run} · 后端 builder ${rec.backend ?? '版本不明'} · parser ${rec.parser ?? '版本不明'}${rec.freeze ? ` · ${rec.freeze}` : ''}`, '', '每个回答只来自该运行的图谱。“证据链完整”表示每一跳都有材料依据，不代表事实已被人工核实。原始输出见 answers/ 目录中的 JSON 文件。', '']
  for (const [n, e] of index.entries()) {
    let file: { answers: any[] }[] = []
    try { file = JSON.parse(await readFile(join(dir, e.file), 'utf8')) } catch { continue }
    out.push(`## ${n + 1}. ${e.question}`, '')
    for (const [i, a] of (file[0]?.answers ?? []).entries()) {
      if (file[0].answers.length > 1) out.push(`### 子问 ${i + 1}`, '')
      out.push(`- 支持状态：${SUPPORT_TEXT[a.support] ?? a.support}${a.reason ? `（${a.reason.code}：${a.reason.text}）` : ''}`, `- 结论：${a.conclusion}`)
      if (a.path.length) out.push('- 推理路径：')
      a.path.forEach((h: any, k: number) => {
        out.push(`  ${k + 1}. ${h.from} —${h.relation}→ ${h.to}`)
        h.sources.forEach((s: any) => out.push(`     - ${s.file} · ${s.cite} · 「${s.quote}」（${s.evidence}）`))
      })
      a.gaps.forEach((g: any) => out.push(`- 缺口：${g.from} —${g.relation}→ ${g.to ?? '（材料中未列出）'}：${g.reason}`))
      ;(a.uncertain ?? []).forEach((u: any) => out.push(`- 待确认：${typeof u === 'string' ? u : u.text ?? JSON.stringify(u)}`))
      out.push('')
    }
  }
  return out.join('\n')
}

export async function exportRun(store: ProjectStore, id: string, run: string, keys: ExportKey[], targetParent: string, logFile: string, appVersion: string) {
  const project = await store.get(id), idx = project.runs.findIndex(r => r.id === run) + 1
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  const safe = project.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40)
  const dir = join(targetParent, `溯知导出_${safe}_运行${idx}_${stamp}`)
  await mkdir(dir, { recursive: true })
  const src = await sources(store, id, run, logFile)
  const written: { path: string; bytes: number; sha256: string }[] = []
  const put = async (rel: string, data: Buffer) => { const p = join(dir, ...rel.split('/')); await mkdir(join(p, '..'), { recursive: true }); await writeFile(p, data); written.push({ path: rel, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }) }
  for (const key of keys) {
    for (const [abs, rel] of src[key]) {
      if ((await size(abs)) < 0) continue
      const p = join(dir, ...rel.split('/')); await mkdir(join(p, '..'), { recursive: true }); await copyFile(abs, p)
      const data = await readFile(p); written.push({ path: rel, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') })
    }
    if (key === 'answers') { const md = await answersMarkdown(store, id, run, project.name); if (md) await put('answers.md', Buffer.from(md, 'utf8')) }
  }
  // `backend` is the app's built-in backend at export time; `run.builtWith` is what the run's record says made it
  // (an older run, or a development sample built outside the app).
  const rec = project.runs.find(r => r.id === run)
  const manifest = {
    schema: 'suzhi-export/1', exportedAt: new Date().toISOString(), app: { name: '溯知', version: appVersion },
    project: { id, name: project.name }, run: { id: run, index: idx, builtWith: { backend: rec?.backend, parser: rec?.parser, sample: !!project.sample } }, backend: PINS, included: keys,
    notes: ['logs/app-log.jsonl 是本应用的本地日志，不是 TeleAgent 原生日志。', '图谱 JSON（以及早期运行留下的问答 JSON）为后端原始输出，未经修改。'],
    files: written
  }
  if (keys.includes('manifest')) await put('export_manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'))
  return { dir, files: written.length, bytes: written.reduce((n, f) => n + f.bytes, 0) }
}
