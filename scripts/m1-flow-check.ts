// M1 flow check (backend side, no UI): raw public materials -> new project -> parse -> import the
// platform's current vision result -> new run -> build, compared with the release's own sealed dev-02 graph
// (scripts/baseline.ts). The ten questions (old F6) went with the backend switch (6f). The vision result is the platform's existing output for this image (current vision
// result import); the app copies it unchanged and the parser validates it. reference/ is never read.
import { mkdir, readFile, readdir, writeFile, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { layout, verify } from '../src/main/backend/core'
import { ProjectStore } from '../src/main/store/projects'
import { parse, importVision, build, type ParseProgress } from '../src/main/pipeline'
import { BASELINE } from './baseline'

const APP = join(__dirname, '..')
const T2 = join(APP, '..', 'task2-skill')
const SRC = {
  materials: join(T2, 'evaluation', 'dev-02', 'input'),
  vision: join(T2, 'out', 'teleagent-dev02-0612-fresh-prep-01', 'parsed', 'vision', 'D02', 'D02.vision.json')
}
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const OUT = join(APP, 'verification', `m1-flow-${stamp}`)
const DATA = join(OUT, 'work', "数据 含空格 $'’", 'projects')
const L = layout(join(APP, 'resources'))
const readJson = async (p: string) => JSON.parse(await readFile(p, 'utf8'))
const sha = async (p: string) => createHash('sha256').update(await readFile(p)).digest('hex')

function diff(a: unknown, b: unknown, path = '$', out: string[] = []): string[] {
  if (out.length >= 20 || Object.is(a, b)) return out
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) { out.push(path); return out }
  if (Array.isArray(a)) { const bb = b as unknown[]; if (a.length !== bb.length) out.push(`${path}.length`); for (let i = 0; i < Math.min(a.length, bb.length); i++) diff(a[i], bb[i], `${path}[${i}]`, out); return out }
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>
  for (const k of new Set([...Object.keys(ao), ...Object.keys(bo)])) (k in ao && k in bo) ? diff(ao[k], bo[k], `${path}.${k}`, out) : out.push(`${path}.${k}`)
  return out
}

async function main() {
  await mkdir(DATA, { recursive: true })
  const checks: { id: string; title: string; ok: boolean; detail: unknown }[] = []
  const check = (id: string, title: string, ok: boolean, detail: unknown) => { checks.push({ id, title, ok, detail }); console.log(`${id} ${title} … ${ok ? '通过' : '未通过'}`) }
  const visionShaBefore = await sha(SRC.vision)

  const ig = await verify(L)
  check('F0', '后端与 Python 核验', ig.ok, { backend: `${ig.backend.ok}/${ig.backend.total}`, python: `${ig.python.ok}/${ig.python.total}` })

  const store = new ProjectStore(DATA)
  const p = await store.create('公开 dev-02（开发验证）')
  const files = (await readdir(SRC.materials)).map(f => join(SRC.materials, f))
  const add1 = await store.addMaterials(p.id, files)
  const add2 = await store.addMaterials(p.id, files)
  const fake = join(OUT, 'work', '旧格式.doc'); await writeFile(fake, 'x')
  const add3 = await store.addMaterials(p.id, [fake])
  let readOnly = true
  for (const m of add1.added) readOnly &&= !((await stat(join(store.materialsDir(p.id), m.name))).mode & 0o200)
  check('F1', '导入材料：复制、去重、拒绝旧格式、只读', add1.added.length === 6 && add2.added.length === 0 && add2.skipped.length === 6 && add3.skipped[0]?.reason.includes('旧版') && readOnly, { added: add1.added.map(m => m.name), duplicateSkipped: add2.skipped.length, legacy: add3.skipped[0]?.reason, readOnly })

  const run1 = await store.newRun(p.id, 'parse')
  const progress: ParseProgress[] = []
  const r1 = await parse(L, store, p.id, run1, e => { if (e.doc) progress.push(e) })
  const m1 = r1.data as { summary: Record<string, number>; vision_tasks: { task_id: string; done: boolean }[] }
  check('F2', '新解析（逐文件进度）', r1.run.code === 0 && m1.summary.documents === 6 && m1.summary.vision_pending === 1 && progress.length === 6 && progress[5].done === 6, { code: r1.run.code, ms: r1.run.ms, summary: m1.summary, progress: progress.map(e => `${e.done}/${e.total} ${e.doc} ${e.status}`) })

  const b1 = await build(L, run1.dir)
  const g1 = b1.data as { gaps: unknown[]; summary: Record<string, number> }
  check('F3', '视觉未完成时建图：缺口如实记录', b1.run.code === 0 && g1.gaps.length > 0, { code: b1.run.code, gaps: g1.gaps, summary: g1.summary })

  const task = m1.vision_tasks[0].task_id
  const { run: run2, result: r2 } = await importVision(L, store, p.id, run1.id, task, SRC.vision)
  const m2 = r2.data as { summary: Record<string, number>; vision_tasks: { task_id: string; done: boolean; problems: string[]; merged: Record<string, number> }[] }
  const t2 = m2.vision_tasks.find(t => t.task_id === task)!
  check('F4', '导入平台现有视觉结果：新运行目录、解析器校验并合并', r2.run.code === 0 && t2.done && t2.problems.length === 0 && run2.parent === run1.id && run2.id !== run1.id, { task, run: run2.id, parent: run2.parent, merged: t2.merged, problems: t2.problems })

  const b2 = await build(L, run2.dir)
  const g2 = b2.data as Record<string, any>, base = await readJson(BASELINE.dev02Graph)
  // input_fingerprint hashes the raw bytes of manifest.json + IR, which carry run-specific values
  // (generated_at, absolute paths, per-file elapsed_s), so it differs between any two parses.
  const fp = { app: g2.generator.input_fingerprint, baseline: base.generator.input_fingerprint }
  for (const x of [g2, base]) { delete x.generator.generated_at; delete x.generator.stage1_dir; delete x.generator.input_fingerprint }
  const gd = diff(g2, base)
  check('F5', `从原始材料得到的图谱与${BASELINE.label}一致`, b2.run.code === 0 && gd.length === 0, { code: b2.run.code, summary: g2.summary, differences: gd, ignored: ['generator.generated_at', 'generator.stage1_dir', 'generator.input_fingerprint（阶段 1 输出的字节哈希，含生成时间、绝对路径与解析耗时）'], fingerprints: fp })

  const run1Manifest = await readJson(join(run1.dir, 'stage1', 'manifest.json'))
  check('F7', '旧运行未被改动、导入的视觉结果原样', run1Manifest.summary.vision_pending === 1 && (await sha(SRC.vision)) === visionShaBefore && (await sha(join(run2.dir, 'stage1', 'vision', task, `${task}.vision.json`))) === visionShaBefore, { run1VisionPending: run1Manifest.summary.vision_pending })

  const ok = checks.every(c => c.ok)
  await writeFile(join(OUT, 'report.json'), JSON.stringify({ ok, at: new Date().toISOString(), data: DATA, project: p.id, runs: [run1.id, run2.id], labels: { vision: '平台现有视觉结果（0612 平台看图产物），应用原样复制，由解析器校验合并；本轮未新看图', scope: '公开 dev-02 只作开发验证；未读取 reference 或评分键' }, checks }, null, 2), 'utf8')
  console.log(`\n${ok ? '全部通过' : '有未通过项'}：${join(OUT, 'report.json')}`)
  process.exitCode = ok ? 0 : 1
}
main()
