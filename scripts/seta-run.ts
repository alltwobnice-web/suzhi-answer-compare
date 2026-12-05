/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// Set A end to end inside the real app: new project from the six official set A files → parse → automatic build →
// import the platform's existing D01 vision result → re-parse and rebuild → graph, 检索 (overview, search, reader) →
// export → restart and reopen. ui:check does this flow on dev-02 only; this run measures it at set A scale.
// Times run from the click to the paint/toast the user waits for, measured in the page; tool times come from the
// run logs. The final graph must equal the release's sealed set A graph (scripts/baseline.ts). The vision result is
// the platform's existing output for this image, copied unchanged and validated by the parser; nothing is looked at
// again. The question-set file is imported like any material (the backend marks it as not a fact source).
//   SUZHI_EXE=<Suzhi.exe>   drive a packaged build instead of the development build
//   SETA_VISION=<file>      another D01.vision.json
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import { mkdir, readdir, readFile, writeFile, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { HELPERS, type PerfApi } from './perf-lib'
import { BASELINE } from './baseline'

const APP = join(__dirname, '..'), ROOT = join(APP, '..')
const MATERIALS = join(ROOT, '竞赛计划', '官方材料', '赛题二', '测试数据')
const VISION = process.env.SETA_VISION ?? join(ROOT, 'task2-skill', 'out', 'codex-core0640-01', 'set-a-release', 'parsed', 'vision', 'D01', 'D01.vision.json')
const EXE = process.env.SUZHI_EXE
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const OUT = join(APP, 'verification', `seta-${EXE ? 'pkg-' : ''}${stamp}`)
const DATA = join(OUT, 'data', "用户数据 含空格 $'’")
const NAME = '公开 测试集A（开发验证）'
const JOB = 20 * 60_000 // parse/build at set A scale: generous, the times are what is measured

const results: { step: string; ok: boolean; note?: string; shot?: string }[] = []
const errors: string[] = []
const timings: Record<string, unknown> = {}
let shotNo = 0
const r1 = (x: number) => Math.round(x * 10) / 10
const sha = async (p: string) => createHash('sha256').update(await readFile(p)).digest('hex')
const readJson = async (p: string) => JSON.parse(await readFile(p, 'utf8'))

async function shot(win: Page, name: string): Promise<string> {
  const file = `${String(++shotNo).padStart(2, '0')}-${name}.png`
  await win.waitForTimeout(450)
  await win.screenshot({ path: join(OUT, file) })
  return file
}
async function step(name: string, fn: () => Promise<string | void>) {
  process.stdout.write(`${name} … `)
  try { const s = await fn(); results.push({ step: name, ok: true, shot: s || undefined }); console.log('通过') }
  catch (e) { results.push({ step: name, ok: false, note: String((e as Error).message).split('\n')[0] }); console.log('未通过：' + String((e as Error).message).split('\n')[0]) }
}
async function stubDialog(app: ElectronApplication, paths: string[]) {
  await app.evaluate(({ dialog }, p) => { (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog = async () => ({ canceled: false, filePaths: p }) }, paths)
}
function diff(a: unknown, b: unknown, path = '$', out: string[] = []): string[] {
  if (out.length >= 20 || Object.is(a, b)) return out
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) { out.push(path); return out }
  if (Array.isArray(a)) { const bb = b as unknown[]; if (a.length !== bb.length) out.push(`${path}.length`); for (let i = 0; i < Math.min(a.length, bb.length); i++) diff(a[i], bb[i], `${path}[${i}]`, out); return out }
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>
  for (const k of new Set([...Object.keys(ao), ...Object.keys(bo)])) (k in ao && k in bo) ? diff(ao[k], bo[k], `${path}.${k}`, out) : out.push(`${path}.${k}`)
  return out
}

/** Page-side log of toasts and of the status bar's job text, with times, plus the timing helpers. */
const WATCH = () => {
  const w = window as unknown as { __seta?: { toasts: [number, string][]; jobs: [number, string][] } }
  if (w.__seta) return
  const s = w.__seta = { toasts: [] as [number, string][], jobs: [] as [number, string][] }
  const seen = new WeakSet<Element>()
  let job = ''
  new MutationObserver(() => {
    const now = performance.now()
    for (const el of document.querySelectorAll('.toast')) if (!seen.has(el)) { seen.add(el); s.toasts.push([now, el.textContent ?? '']) }
    const j = document.querySelector('.sb-task')?.textContent ?? ''
    if (j !== job) { job = j; s.jobs.push([now, j]) }
  }).observe(document.body, { subtree: true, childList: true, characterData: true })
}
type Watch = { toasts: [number, string][]; jobs: [number, string][] }
const perf = (win: Page) => ({
  now: () => win.evaluate(() => performance.now()),
  long: (a: number, b: number) => win.evaluate(([x, y]) => (window as unknown as { __perf: PerfApi }).__perf.long(x, y), [a, b] as const),
  watch: () => win.evaluate(() => (window as unknown as { __seta: Watch }).__seta),
  heap: () => win.evaluate(() => (window as unknown as { __perf: PerfApi }).__perf.heap())
})
async function install(win: Page) {
  await win.evaluate('globalThis.__name = globalThis.__name || (f => f)')
  await win.evaluate(HELPERS)
  await win.evaluate(WATCH)
}
/** Click `sel` (the first one whose text contains `text`, if given) inside the page and return the click's page time.
 *  Waits (up to 30 s) until that element exists and is not disabled: the export page shows its options before its file
 *  plan arrives and keeps “导出到…” disabled until then, and a click on a disabled button does nothing (10-07 a run
 *  waited on it for an hour). */
const clickAt = (win: Page, sel: string, text = '') => win.evaluate(([s, t]) => new Promise<number>((res, rej) => {
  const t1 = performance.now()
  const f = () => {
    const el = [...document.querySelectorAll<HTMLElement>(s)].find(e => !t || e.textContent?.includes(t))
    if (el && !(el as HTMLButtonElement).disabled) { const t0 = performance.now(); el.click(); res(t0) }
    else if (performance.now() - t1 > 30000) rej(new Error(el ? `${s} ${t} 一直不可点` : `没有找到 ${s} ${t}`))
    else requestAnimationFrame(f)
  }
  f()
}), [sel, text] as const)
/** Page time from t0 until `sel` is on screen and the screen has settled; fails after a minute without it. */
const until = (win: Page, sel: string, t0: number) => win.evaluate(([s, t]) => new Promise<number>((res, rej) => {
  const f = () => { if (document.querySelector(s)) void (window as unknown as { __perf: PerfApi }).__perf.settle(t).then(res); else if (performance.now() - t > 60000) rej(new Error(`一分钟内没有出现 ${s}`)); else requestAnimationFrame(f) }
  f()
}), [sel, t0] as const)

/** A long job: from the click to the toast that ends it, split by the status bar's job labels, with tool times from the run logs. */
async function job(win: Page, name: string, t0: number, done: RegExp) {
  await win.locator('.toast', { hasText: done }).last().waitFor({ timeout: JOB })
  const t1 = await perf(win).now(), w = await perf(win).watch()
  const toast = w.toasts.find(([t, x]) => t >= t0 && done.test(x))
  const phases = w.jobs.filter(([t]) => t >= t0 && t <= (toast?.[0] ?? t1)).map(([t, x]) => ({ atMs: r1(t - t0), status: x.replace(/\s+/g, ' ').trim() }))
  // the page time at which the status bar first showed each finished-file count (n/6 · file)
  const fileProgress = phases.filter(p => /\d+\/\d+ · /.test(p.status)).map(p => ({ atMs: p.atMs, done: Number(p.status.match(/(\d+)\/\d+ · /)![1]) })).filter((p, i, a) => a.findIndex(x => x.done === p.done) === i)
  const rec = { totalMs: r1((toast?.[0] ?? t1) - t0), toast: toast?.[1], longTasksMs: r1(await perf(win).long(t0, t1)), statusChanges: phases.length, fileProgress, firstStatus: phases.slice(0, 3), lastStatus: phases.slice(-3) }
  timings[name] = rec
  return rec
}
/** Per-file progress must arrive while the parser runs: the status bar's first and last file counts are at least
 *  half the parser's own time for those files apart (stdout held in a pipe buffer gave 9 ms for 1.1 s, 10-06). */
function liveProgress(rec: { fileProgress: { atMs: number; done: number }[] }, files: { s: number }[]) {
  const p = rec.fileProgress, spread = p.length ? p[p.length - 1].atMs - p[0].atMs : 0, work = files.slice(1).reduce((n, f) => n + f.s * 1000, 0)
  if (p.length !== files.length) throw new Error(`状态栏只显示了 ${p.length}/${files.length} 个文件的进度`)
  if (spread < work / 2) throw new Error(`逐文件进度不是实时的：第 1 到第 ${files.length} 个文件的进度相隔 ${r1(spread)} ms，解析器用时 ${r1(work)} ms`)
}

/** Tool times and per-file parse lines from a run's logs. */
async function runLogs(runDir: string) {
  const out: Record<string, unknown> = {}
  for (const tool of ['parse', 'build']) {
    try {
      const l = await readJson(join(runDir, 'logs', `${tool}.json`))
      out[tool] = { code: l.code, ms: l.ms, timedOut: l.timedOut, stdoutChars: l.stdout.length, stderrChars: l.stderr.length }
      if (tool === 'parse') out.files = (l.stdout as string).split(/\r?\n/).map(s => s.match(/^(D\d+)\s+(\S+)\s+(\S+)\s+([\d.]+)s\s+(.*)$/)).filter(Boolean).map(m => ({ doc: m![1], format: m![2], status: m![3], s: Number(m![4]), note: m![5].replace(/\s{2,}/g, ' · ') }))
    } catch { /* not run */ }
  }
  return out
}

async function launch() {
  const env = { ...process.env, SUZHI_DATA_DIR: DATA } as Record<string, string>
  const app = EXE ? await electron.launch({ executablePath: EXE, args: [], env }) : await electron.launch({ args: [APP], cwd: APP, env })
  const win = await app.firstWindow()
  win.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`) })
  win.on('pageerror', e => errors.push(`pageerror: ${e.message}`))
  await win.waitForSelector('.tb')
  await install(win)
  return { app, win }
}
const kill = (app: ElectronApplication) => { try { const pid = app.process().pid; if (pid) require('node:child_process').execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' }) } catch { /* closed */ } }
async function memory(app: ElectronApplication, win: Page) {
  const m = await app.evaluate(({ app: a }) => a.getAppMetrics().map(p => ({ type: p.type, workingSetMB: Math.round(p.memory.workingSetSize / 1024), peakMB: Math.round(p.memory.peakWorkingSetSize / 1024) })))
  return { processes: m, totalWorkingSetMB: m.reduce((n, p) => n + p.workingSetMB, 0), rendererHeapMB: await perf(win).heap() }
}

async function main() {
  await mkdir(DATA, { recursive: true })
  const files = (await readdir(MATERIALS)).map(f => join(MATERIALS, f))
  const visionSha = await sha(VISION)
  const inputs = { materials: await Promise.all(files.map(async f => ({ file: f.slice(ROOT.length + 1), bytes: (await stat(f)).size, sha256: await sha(f) }))), vision: { file: VISION.slice(ROOT.length + 1), sha256: visionSha }, baseline: { label: BASELINE.label, file: BASELINE.setAGraph.slice(ROOT.length + 1), sha256: await sha(BASELINE.setAGraph) } }
  let { app, win } = await launch()
  process.on('exit', () => kill(app))
  const projDir = async () => { const ids = await readdir(join(DATA, 'projects')); if (ids.length !== 1) throw new Error(`应有 1 个项目，实际 ${ids.length} 个`); return join(DATA, 'projects', ids[0]) }
  const runs = async () => (await readJson(join(await projDir(), 'project.json'))).runs as { id: string; kind: string; parent?: string }[]
  const runDir = async (id: string) => join(await projDir(), 'runs', id)

  await step('新建项目：测试集A的六个文件', async () => {
    await stubDialog(app, files)
    await win.getByRole('button', { name: /选择文件/ }).first().click()
    await win.locator('#pjName').fill(NAME)
    await win.getByRole('button', { name: '创建项目' }).click()
    await win.getByRole('heading', { name: '材料' }).waitFor()
    await win.locator('.frow').nth(files.length - 1).waitFor()
    if (await win.locator('.frow').count() !== files.length) throw new Error(`材料页列出 ${await win.locator('.frow').count()} 行`)
    return shot(win, 'materials-new')
  })

  await step('解析与自动建图（视觉未完成）', async () => {
    const t0 = await clickAt(win, 'button', '开始解析')
    const rec = await job(win, 'parse+build', t0, /解析完成|解析失败|建图失败|结构检查未通过/)
    if (!/解析完成，图谱已生成/.test(rec.toast ?? '')) throw new Error('结束提示：' + rec.toast)
    const [r] = await runs(), dir = await runDir(r.id)
    const logs = await runLogs(dir), man = await readJson(join(dir, 'stage1', 'manifest.json')), g = await readJson(join(dir, 'graph', 'knowledge_graph.json'))
    Object.assign(rec, { run: r.id, tools: logs, summary: man.summary, graphBytes: (await stat(join(dir, 'graph', 'knowledge_graph.json'))).size, gaps: g.gaps.length })
    liveProgress(rec, logs.files as { s: number }[])
    if (man.summary.documents !== files.length || man.summary.vision_pending !== 1) throw new Error('解析摘要：' + JSON.stringify(man.summary))
    if (!g.gaps.length) throw new Error('视觉未完成，图谱却没有缺口')
    await win.getByText('解析摘要').waitFor()
    return shot(win, 'materials-parsed')
  })

  await step('视觉：导入平台现有的 D01 结果，重新解析并重建', async () => {
    await win.locator('.rail .st', { hasText: '视觉' }).click()
    await win.getByRole('heading', { name: '视觉任务' }).waitFor()
    await win.locator('.vsrc img').waitFor()
    await shot(win, 'vision-waiting')
    await stubDialog(app, [VISION])
    const t0 = await clickAt(win, 'button', '导入 D01.vision.json')
    const rec = await job(win, 'vision+build', t0, /视觉结果已合并|未通过校验|建图失败|结构检查未通过/)
    if (!/视觉结果已合并/.test(rec.toast ?? '')) throw new Error('结束提示：' + rec.toast)
    const rs = await runs(), r = rs[rs.length - 1], dir = await runDir(r.id)
    const logs = await runLogs(dir)
    Object.assign(rec, { run: r.id, parent: r.parent, tools: logs, graphBytes: (await stat(join(dir, 'graph', 'knowledge_graph.json'))).size })
    liveProgress(rec, logs.files as { s: number }[])
    if (r.parent !== rs[0].id) throw new Error('新运行的上一运行不对')
    await win.locator('.mbar').first().waitFor()
    return shot(win, 'vision-merged')
  })

  await step(`图谱与${BASELINE.label}一致（忽略生成时间、解析目录、输入指纹）；视觉结果原样、旧运行未动`, async () => {
    const rs = await runs(), first = await runDir(rs[0].id), last = await runDir(rs[rs.length - 1].id)
    const g = await readJson(join(last, 'graph', 'knowledge_graph.json')), base = await readJson(BASELINE.setAGraph)
    timings.graph = { schema: g.schema, builder: g.generator.builder, summary: g.summary, overviewKeys: Object.keys(g.overview ?? {}), fingerprints: { app: g.generator.input_fingerprint, baseline: base.generator.input_fingerprint } }
    for (const x of [g, base]) { delete x.generator.generated_at; delete x.generator.stage1_dir; delete x.generator.input_fingerprint }
    const d = diff(g, base)
    if (d.length) throw new Error('不一致：' + d.slice(0, 5).join('、'))
    if ((await readJson(join(first, 'stage1', 'manifest.json'))).summary.vision_pending !== 1) throw new Error('旧运行被改动')
    if ((await sha(join(last, 'stage1', 'vision', 'D01', 'D01.vision.json'))) !== visionSha || (await sha(VISION)) !== visionSha) throw new Error('视觉结果不是原样')
  })

  const page = async (name: string, rail: string, sel: string) => {
    const t0 = await clickAt(win, '.rail .st', rail), ms = await until(win, sel, t0)
    timings[name] = { ms: r1(ms), longTasksMs: r1(await perf(win).long(t0, t0 + ms)) }
    return ms
  }
  await step('图谱：关系网首次布局与绘制', async () => { await page('图谱 first draw', '图谱', '.gn'); return shot(win, 'graph-network') })
  await step('图谱：切到时间轴、再回关系网', async () => {
    for (const [name, label] of [['时间轴', 'graph-timeline'], ['关系网', 'graph-network-again']]) {
      const t0 = await clickAt(win, 'button', name), ms = await win.evaluate(t => (window as unknown as { __perf: PerfApi }).__perf.settle(t), t0)
      timings[`图谱 ${name} layout`] = { ms: r1(ms), longTasksMs: r1(await perf(win).long(t0, t0 + ms)) }
      await shot(win, label)
    }
    if (!(await win.locator('.gn:not(.gone)').count())) throw new Error('没有画出节点')
  })

  await step('检索：首页与概览层各部分入口', async () => {
    await page('检索 landing', '检索', '.kpi')
    const g = await readJson(join(await runDir((await runs()).at(-1)!.id), 'graph', 'knowledge_graph.json'))
    await win.locator('.ovtile').first().waitFor()
    const n = await win.locator('.ovtile').count(), want = Object.keys(g.overview).length - 1
    if (n !== want) throw new Error(`概览层入口应有 ${want} 个，实际 ${n} 个`)
    const sec: number[] = []
    for (let i = 0; i < n; i++) {
      const t0 = await win.evaluate(k => { const el = document.querySelectorAll<HTMLElement>('.ovtile')[k]; const t = performance.now(); el.click(); return t }, i)
      sec.push(r1(await win.evaluate(t => (window as unknown as { __perf: PerfApi }).__perf.settle(t), t0)))
      await win.locator('.bbar .icon-btn').first().click(); await win.locator('.ovtile').first().waitFor()
    }
    timings['概览层部分卡片'] = { ms: sec, max: Math.max(...sec) }
    await win.locator('.bsec', { hasText: '概览层' }).first().scrollIntoViewIfNeeded()
    return shot(win, 'browse-overview')
  })

  await step('检索：逐键检索、打开结果、点开出处', async () => {
    const q = '代码助手插件'
    const keys = await win.evaluate(s => (window as unknown as { __perf: PerfApi }).__perf.type('#bq', s), q)
    timings[`检索 逐键 "${q}"`] = { ms: keys.map(r1), max: r1(Math.max(...keys)) }
    await win.locator('.hit').first().waitFor()
    const t0 = await clickAt(win, '.hit'), ms = await win.evaluate(t => (window as unknown as { __perf: PerfApi }).__perf.settle(t), t0)
    timings['检索 打开第一条结果'] = { ms: r1(ms) }
    await win.locator('.bsheet .evchip').first().waitFor()
    await shot(win, 'browse-card')
    const t1 = await clickAt(win, '.bsheet .evchip'), shown = await until(win, '#rdBody .hl-target, #rdBody .callout', t1)
    timings['检索 出处在阅读栏'] = { ms: r1(shown) }
    await win.locator('#rdBody .hl-target').waitFor()
    await win.waitForTimeout(900)
    return shot(win, 'browse-reader')
  })

  await step('导出：写出图谱、运行记录与日志', async () => {
    const parent = join(OUT, '导出位置 含空格')
    await mkdir(parent, { recursive: true })
    await stubDialog(app, [parent])
    await win.locator('.rail .st', { hasText: '导出' }).click()
    await win.locator('.xo').first().waitFor()
    const t0 = await clickAt(win, 'button', '导出到'), ms = await until(win, '.expdone', t0)
    const dir = join(parent, (await readdir(parent))[0]), man = await readJson(join(dir, 'export_manifest.json'))
    const paths: string[] = man.files.map((f: { path: string }) => f.path)
    timings['导出'] = { ms: r1(ms), files: paths.length }
    const missing = ['graph/knowledge_graph.json', 'run.json', 'logs/app-log.jsonl'].filter(n => !paths.includes(n))
    if (missing.length) throw new Error('导出缺少：' + missing.join('、'))
    const last = await runDir((await runs()).at(-1)!.id)
    if ((await sha(join(dir, 'graph', 'knowledge_graph.json'))) !== (await sha(join(last, 'graph', 'knowledge_graph.json')))) throw new Error('导出的图谱与运行中的不同')
    return shot(win, 'export-done')
  })

  timings.memoryBeforeRestart = await memory(app, win)
  await app.close()

  await step('重启后从首页打开项目：读入最新运行并画出图谱', async () => {
    ({ app, win } = await launch())
    await win.locator('.pcard-w', { hasText: NAME }).waitFor()
    const t0 = await clickAt(win, '.pcard-w .pcard'), ms = await until(win, '.gn', t0)
    timings['重启后打开项目 → 图谱画出'] = { ms: r1(ms), longTasksMs: r1(await perf(win).long(t0, t0 + ms)) }
    if (!(await win.locator('.tb').innerText()).includes(NAME)) throw new Error('打开的不是该项目')
    await page('重启后 检索 landing', '检索', '.kpi')
    return shot(win, 'reopened')
  })
  timings.memoryAfterReopen = await memory(app, win)
  await app.close()

  const ok = results.every(r => r.ok) && errors.length === 0
  await writeFile(join(OUT, 'report.json'), JSON.stringify({ ok, at: new Date().toISOString(), target: EXE ?? 'development build', data: DATA, inputs, labels: { vision: '平台现有视觉结果（D01，图片原样复制，由解析器校验合并）；本轮未重新看图', scope: '公开测试集A只作开发验证；未读取参考答案或评分键' }, results, timings, errors }, null, 2), 'utf8')
  console.log(`\n${ok ? '全部通过' : '有未通过项'}（界面错误 ${errors.length} 条）：${OUT}`)
  for (const [k, v] of Object.entries(timings)) if (v && typeof v === 'object' && ('ms' in v || 'totalMs' in v)) console.log(`  ${k.padEnd(28)} ${JSON.stringify('totalMs' in v ? (v as { totalMs: number }).totalMs : (v as { ms: unknown }).ms)} ms`)
  if (errors.length) console.log(errors.slice(0, 5).join('\n'))
  process.exitCode = ok ? 0 : 1
}
main().catch(e => { console.error(e); process.exitCode = 1 })
