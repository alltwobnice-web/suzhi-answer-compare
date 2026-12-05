// M0 check: the embedded backend (src/shared/pins.ts) and Python run the two CLIs the app uses from a path with
// Chinese characters, spaces and quotes, and integrity checking catches tampering. The graph built from the public
// parsed dev-02 must equal the release's own sealed build (scripts/baseline.ts). The query step (old S7) went with the
// backend switch (6f): the app has not asked since 0.2.0.
// Protocol v0.10: the first app comparison may reuse the public parsed output, clearly labelled.
// That part is not a new parse and not a platform end-to-end run. reference/ is never read.
// Sources are only read; everything is written under verification/m0-<stamp>/.
import { cp, mkdir, readFile, writeFile, readdir, appendFile, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, join, relative, sep } from 'node:path'
import { layout, verify, pythonInfo, probeTools, runTool, type Layout } from '../src/main/backend/core'
import { AppLog, tail } from '../src/main/log'
import { PINS } from '../src/shared/pins'
import { BASELINE } from './baseline'

const APP = join(__dirname, '..')
const T2 = join(APP, '..', 'task2-skill')
const SRC = {
  materials: join(T2, 'evaluation', 'dev-02', 'input'),
  parsed: join(T2, 'out', 'teleagent-dev02-0612-fresh-prep-01', 'parsed'),
  baseline: dirname(BASELINE.dev02Graph)
}
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const OUT = join(APP, 'verification', `m0-${stamp}`)
const WORK = join(OUT, 'work', "工作区 含空格 $'’")
const L = layout(join(APP, 'resources'))
const log = new AppLog(OUT)

type Step = { id: string; title: string; ok: boolean; detail: Record<string, unknown> }
const steps: Step[] = []
const step = async (id: string, title: string, fn: () => Promise<Record<string, unknown> & { ok: boolean }>) => {
  process.stdout.write(`${id} ${title} … `)
  let r: Record<string, unknown> & { ok: boolean }
  try { r = await fn() } catch (e) { r = { ok: false, error: String((e as Error)?.stack ?? e) } }
  const { ok, ...detail } = r
  steps.push({ id, title, ok, detail })
  await log.write('m0.step', { id, ok, ...detail })
  console.log(ok ? '通过' : '未通过')
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
async function treeHash(dir: string): Promise<{ files: number; sha256: string }> {
  const files: string[] = []
  const walk = async (d: string): Promise<void> => { for (const e of await readdir(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) await walk(p); else files.push(p) } }
  await walk(dir)
  files.sort()
  const h = createHash('sha256')
  for (const f of files) h.update(relative(dir, f).split(sep).join('/') + '\0' + sha(await readFile(f)) + '\n')
  return { files: files.length, sha256: h.digest('hex') }
}
const readJson = async (p: string) => JSON.parse(await readFile(p, 'utf8'))

/** Structural diff (key order ignored); returns up to `limit` differing paths. */
function diff(a: unknown, b: unknown, path = '$', out: string[] = [], limit = 30): string[] {
  if (out.length >= limit) return out
  if (Object.is(a, b)) return out
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') { out.push(path); return out }
  if (Array.isArray(a) !== Array.isArray(b)) { out.push(path); return out }
  if (Array.isArray(a)) {
    const bb = b as unknown[]
    if (a.length !== bb.length) out.push(`${path}.length ${a.length}≠${bb.length}`)
    for (let i = 0; i < Math.min(a.length, bb.length); i++) diff(a[i], bb[i], `${path}[${i}]`, out, limit)
    return out
  }
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>
  for (const k of new Set([...Object.keys(ao), ...Object.keys(bo)])) {
    if (!(k in ao) || !(k in bo)) out.push(`${path}.${k} ${k in ao ? '仅应用' : '仅基线'}`)
    else diff(ao[k], bo[k], `${path}.${k}`, out, limit)
  }
  return out
}

async function tamperLayout(name: string, mutate: (l: Layout) => Promise<void>) {
  const root = join(WORK, '篡改测试', name)
  await cp(L.resources, root, { recursive: true })
  const t = layout(root)
  await mutate(t)
  return verify(t)
}

async function main() {
  await mkdir(WORK, { recursive: true })
  console.log(`证据目录：${OUT}\n工作区：${WORK}\n`)
  const before = { materials: await treeHash(SRC.materials), parsed: await treeHash(SRC.parsed), baseline: await treeHash(SRC.baseline), backend: await treeHash(L.backendDir), python: await treeHash(L.pythonDir) }

  await step('S1', '内置后端与 Python 完整性', async () => {
    const r = await verify(L)
    return { ok: r.ok && r.backend.total > 0 && r.backend.ok === r.backend.total && r.python.ok === r.python.total && r.backend.extra.length === 0, backend: `${r.backend.ok}/${r.backend.total}`, python: `${r.python.ok}/${r.python.total}`, backendLock: r.backend.lockSha256, pythonLock: r.python.lockSha256, ms: r.ms, errors: r.errors }
  })

  await step('S2', '篡改与缺失可被发现', async () => {
    const cases = {
      修改后端文件: await tamperLayout('修改后端文件', async t => appendFile(join(t.backendDir, 'scripts', 'kg', 'query.py'), '\n# tampered\n')),
      删除后端文件: await tamperLayout('删除后端文件', async t => rm(join(t.backendDir, 'scripts', 'hkg', 'views.py'))),
      修改锁定清单: await tamperLayout('修改锁定清单', async t => appendFile(t.backendLock, ' ')),
      修改Python文件: await tamperLayout('修改Python文件', async t => appendFile(join(t.pythonDir, 'LICENSE.txt'), ' ')),
      多出文件: await tamperLayout('多出文件', async t => writeFile(join(t.backendDir, 'scripts', 'extra.py'), 'print(1)\n'))
    }
    const got = Object.fromEntries(Object.entries(cases).map(([k, r]) => [k, { ok: r.ok, errors: r.errors, missing: r.backend.missing, mismatched: [...r.backend.mismatched, ...r.python.mismatched], extra: r.backend.extra }]))
    const pass = !cases.修改后端文件.ok && cases.修改后端文件.backend.mismatched.includes('scripts/kg/query.py')
      && !cases.删除后端文件.ok && cases.删除后端文件.backend.missing.includes('scripts/hkg/views.py')
      && !cases.修改锁定清单.ok && !cases.修改锁定清单.backend.lockOk
      && !cases.修改Python文件.ok && cases.修改Python文件.python.mismatched.includes('LICENSE.txt')
      && cases.多出文件.ok && cases.多出文件.backend.extra.includes('scripts/extra.py')
    await rm(join(WORK, '篡改测试'), { recursive: true, force: true })
    return { ok: pass, cases: got }
  })

  await step('S3', '内置 Python 与两个命令行入口（解析、建图）', async () => {
    const py = await pythonInfo(L)
    const probes = await probeTools(L, WORK)
    return { ok: py.ok && !!py.isolated && probes.every(p => p.ok), python: py, probes }
  })

  const matCopy = join(WORK, '材料（公开 dev-02，只读副本）')
  const newParse = join(WORK, '阶段1 新解析（无视觉结果）')
  await step('S4', '新解析：公开材料（冒烟，视觉任务未完成，不是平台端到端）', async () => {
    await cp(SRC.materials, matCopy, { recursive: true })
    const r = await runTool(L, 'parse', ['--input', matCopy, '--output', newParse, '--timeout', '300'], { cwd: WORK })
    const m = await readJson(join(newParse, 'manifest.json'))
    const s = m.summary
    await log.write('m0.parse', { code: r.code, ms: r.ms, stdout: tail(r.stdout), stderr: tail(r.stderr) })
    const childOk = !JSON.stringify(m).includes('子进程不可用')
    return { ok: r.code === 0 && s.documents === 6 && s.ok === 6 && s.failed === 0 && s.vision_pending === 1 && childOk, code: r.code, ms: r.ms, summary: s, perFileChildProcess: childOk }
  })

  await step('S5', '新解析与平台解析的非图片 IR 对照（同为 parser 0.3.2）', async () => {
    const platform = await readJson(join(SRC.parsed, 'manifest.json')), mine = await readJson(join(newParse, 'manifest.json'))
    const res: Record<string, string> = {}
    for (const d of mine.documents) {
      if (d.format === 'image') { res[d.doc_id] = '图片：新解析未合并视觉结果，按设计不同，跳过'; continue }
      const p = platform.documents.find((x: { file: string }) => x.file === d.file)
      if (!p) { res[d.doc_id] = '平台解析中无此文件'; continue }
      const a = await readJson(join(newParse, d.ir)), b = await readJson(join(SRC.parsed, p.ir))
      delete a.doc.elapsed_s; delete b.doc.elapsed_s // parse duration differs on every run
      const dd = diff(a, b)
      res[d.doc_id] = dd.length ? `不同：${dd.slice(0, 5).join('；')}` : '一致'
    }
    const nonImage = Object.values(res).filter(v => !v.startsWith('图片'))
    return { ok: nonImage.every(v => v === '一致'), perDocument: res, ignored: ['doc.elapsed_s（解析耗时）'] }
  })

  const parsedCopy = join(WORK, '复用输入 公开parsed（平台0612解析，只读副本）')
  const graphPath = join(WORK, '图谱', 'knowledge_graph.json')
  await step('S6', `建图：复用明确标记的公开 parsed，与${BASELINE.label}对照`, async () => {
    await cp(SRC.parsed, parsedCopy, { recursive: true })
    const r = await runTool(L, 'build', ['--stage1', parsedCopy, '--output', graphPath], { cwd: WORK })
    await log.write('m0.build', { code: r.code, ms: r.ms, stdout: tail(r.stdout), stderr: tail(r.stderr) })
    const g = await readJson(graphPath), base = await readJson(BASELINE.dev02Graph)
    for (const x of [g, base]) { delete x.generator.generated_at; delete x.generator.stage1_dir }
    const dd = diff(g, base)
    return { ok: r.code === 0 && dd.length === 0, code: r.code, ms: r.ms, summary: g.summary, differences: dd, ignored: ['generator.generated_at', 'generator.stage1_dir'], stdoutTail: tail(r.stdout, 6) }
  })

  await step('S8', '来源只读、内置资源未被写入', async () => {
    const after = { materials: await treeHash(SRC.materials), parsed: await treeHash(SRC.parsed), baseline: await treeHash(SRC.baseline), backend: await treeHash(L.backendDir), python: await treeHash(L.pythonDir) }
    const same = Object.fromEntries(Object.keys(before).map(k => [k, before[k as keyof typeof before].sha256 === after[k as keyof typeof after].sha256]))
    return { ok: Object.values(same).every(Boolean), unchanged: same, before, after }
  })

  const ok = steps.every(s => s.ok)
  const report = { ok, at: new Date().toISOString(), pins: PINS, workspace: WORK, labels: { S4: '新解析，仅冒烟：视觉任务未完成，不是平台端到端', S6: '复用输入：公开 parsed（平台 0612 解析，parser 0.3.2），不是新解析', S7: '问答一步已随后端切换（6f）去掉：应用自 0.2.0 起不再提问' }, sources: SRC, steps }
  await writeFile(join(OUT, 'report.json'), JSON.stringify(report, null, 2), 'utf8')
  const md = [`# M0 检查报告 ${stamp}`, '', `结论：${ok ? '全部通过' : '有未通过项'}`, '', `工作区（含中文、空格、$ 与引号）：\`${WORK}\``, '', '| 步骤 | 内容 | 结果 |', '|---|---|---|',
    ...steps.map(s => `| ${s.id} | ${s.title} | ${s.ok ? '通过' : '未通过'} |`), '',
    `标记：S4 为新解析的冒烟运行（视觉任务未完成，不是平台端到端）；S6 复用公开 parsed（平台 0612 解析），不是新解析，对照${BASELINE.label}。原 S7（问答）已随后端切换去掉。未读取 reference 或评分键。`, '',
    '明细见同目录 report.json 与 app-log.jsonl（本地日志，不是 TeleAgent 原生日志）。', ''].join('\n')
  await writeFile(join(OUT, 'report.md'), md, 'utf8')
  console.log(`\n${ok ? '全部通过' : '有未通过项'}：${join(OUT, 'report.md')}`)
  process.exitCode = ok ? 0 : 1
}

main()
