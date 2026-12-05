/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// 试用示例 in the real window: one click on the home page builds a project from the bundled public dev-02 sample, parses
// it, imports the platform's earlier D02 vision result (copied unchanged, validated by the parser) and builds the graph.
// Timed from the click to the drawn, settled graph, in the page. The graph must equal the release's sealed dev-02 graph
// (scripts/baseline.ts); the first run keeps its parse with the vision task pending. A second click is cancelled
// during parsing and must leave the first project alone.
//   SUZHI_EXE=<Suzhi.exe>   drive a packaged build (its samples/dev-02) instead of the development build
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import { mkdir, readdir, readFile, writeFile, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { HELPERS, type PerfApi } from './perf-lib'
import { BASELINE } from './baseline'

const APP = join(__dirname, '..'), ROOT = join(APP, '..')
const EXE = process.env.SUZHI_EXE
// the same files src/main/index.ts (DEMO) reads
const SRC = EXE
  ? { materials: join(dirname(EXE), 'samples', 'dev-02', 'materials'), vision: join(dirname(EXE), 'samples', 'dev-02', 'vision-result', 'D02.vision.json') }
  : { materials: join(ROOT, 'task2-skill', 'evaluation', 'dev-02', 'input'), vision: join(ROOT, 'task2-skill', 'out', 'teleagent-dev02-0612-fresh-prep-01', 'parsed', 'vision', 'D02', 'D02.vision.json') }
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const OUT = join(APP, 'verification', `demo-${EXE ? 'pkg-' : ''}${stamp}`)
const DATA = join(OUT, 'data', "用户数据 含空格 $'’")
const NAME = '试用示例 · dev-02'

const results: { step: string; ok: boolean; note?: string; shot?: string }[] = []
const errors: string[] = []
const timings: Record<string, unknown> = {}
let shotNo = 0
const r1 = (x: number) => Math.round(x * 10) / 10
const sha = async (p: string) => createHash('sha256').update(await readFile(p)).digest('hex')
const readJson = async (p: string) => JSON.parse(await readFile(p, 'utf8'))
const exists = (p: string) => stat(p).then(() => true, () => false)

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
function diff(a: unknown, b: unknown, path = '$', out: string[] = []): string[] {
  if (out.length >= 20 || Object.is(a, b)) return out
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) { out.push(path); return out }
  if (Array.isArray(a)) { const bb = b as unknown[]; if (a.length !== bb.length) out.push(`${path}.length`); for (let i = 0; i < Math.min(a.length, bb.length); i++) diff(a[i], bb[i], `${path}[${i}]`, out); return out }
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>
  for (const k of new Set([...Object.keys(ao), ...Object.keys(bo)])) (k in ao && k in bo) ? diff(ao[k], bo[k], `${path}.${k}`, out) : out.push(`${path}.${k}`)
  return out
}

/** Page-side log, with page times, of toasts, of the status bar's job text and of the page the rail marks current. */
const WATCH = () => {
  const w = window as unknown as { __demo?: Watch }
  if (w.__demo) return
  const s = w.__demo = { toasts: [], jobs: [], pages: [] } as Watch
  const seen = new WeakSet<Element>()
  let job = '', page = ''
  new MutationObserver(() => {
    const now = performance.now()
    for (const el of document.querySelectorAll('.toast')) if (!seen.has(el)) { seen.add(el); s.toasts.push([now, el.textContent ?? '']) }
    const j = document.querySelector('.sb-task')?.textContent ?? ''
    if (j !== job) { job = j; s.jobs.push([now, j]) }
    const p = document.querySelector('.rail .st.on')?.textContent ?? (document.querySelector('.projects-page') ? '首页' : '')
    if (p !== page) { page = p; s.pages.push([now, p]) }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] })
}
type Watch = { toasts: [number, string][]; jobs: [number, string][]; pages: [number, string][] }
const watch = (win: Page) => win.evaluate(() => (window as unknown as { __demo: Watch }).__demo)

async function launch() {
  const env = { ...process.env, SUZHI_DATA_DIR: DATA } as Record<string, string>
  const app = EXE ? await electron.launch({ executablePath: EXE, args: [], env }) : await electron.launch({ args: [APP], cwd: APP, env })
  const win = await app.firstWindow()
  win.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`) })
  win.on('pageerror', e => errors.push(`pageerror: ${e.message}`))
  await win.waitForSelector('.tb')
  await win.evaluate('globalThis.__name = globalThis.__name || (f => f)')
  await win.evaluate(HELPERS)
  await win.evaluate(WATCH)
  return { app, win }
}
const kill = (app: ElectronApplication) => { try { const pid = app.process().pid; if (pid) require('node:child_process').execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' }) } catch { /* closed */ } }

async function main() {
  await mkdir(DATA, { recursive: true })
  const files = (await readdir(SRC.materials)).sort()
  const srcSha = Object.fromEntries(await Promise.all(files.map(async f => [f, await sha(join(SRC.materials, f))] as const)))
  const visionSha = await sha(SRC.vision)
  const { app, win } = await launch()
  process.on('exit', () => kill(app))
  const projects = async () => Promise.all((await readdir(join(DATA, 'projects'))).map(async id => ({ id, ...(await readJson(join(DATA, 'projects', id, 'project.json'))) })))
  const runDir = (pid: string, run: string) => join(DATA, 'projects', pid, 'runs', run)

  await step('首页：试用示例按钮', async () => {
    await win.getByText('让每一步推理').waitFor()
    await win.getByRole('button', { name: '试用示例' }).waitFor()
    if (!(await win.locator('.pj-demo').innerText()).includes(`${files.length} 份材料`)) throw new Error('说明里的材料份数不对')
    return shot(win, 'home-demo')
  })

  let pid = ''
  await step('一键：解析 → 导入示例视觉结果 → 建图 → 图谱（计时到图谱画出并稳定）', async () => {
    const t0 = await win.evaluate(() => { const b = [...document.querySelectorAll<HTMLElement>('.pj-demo button')][0]; const t = performance.now(); b.click(); return t })
    await win.locator('.toast', { hasText: /试用示例已就绪|没有完成|没有建成|结构检查未通过/ }).last().waitFor({ timeout: 120_000 })
    const graphMs = await win.evaluate(t => new Promise<number>(res => {
      const f = () => { if (document.querySelector('.gn')) void (window as unknown as { __perf: PerfApi }).__perf.settle(t).then(res); else requestAnimationFrame(f) }
      f()
    }), t0)
    const w = await watch(win), toast = w.toasts.find(([t]) => t >= t0)
    const since = <T extends [number, string]>(xs: T[]) => xs.filter(([t]) => t >= t0).map(([t, x]) => ({ atMs: r1(t - t0), text: x.replace(/\s+/g, ' ').trim() }))
    const jobs = since(w.jobs), pages = since(w.pages)
    timings.demo = { toGraphSettledMs: r1(graphMs), toastAtMs: toast ? r1(toast[0] - t0) : null, toast: toast?.[1], longTasksMs: r1(await win.evaluate(([a, b]) => (window as unknown as { __perf: PerfApi }).__perf.long(a, b), [t0, t0 + graphMs] as const)), pages, jobs: jobs.filter((j, i) => i === 0 || j.text.split(' ')[0] !== jobs[i - 1].text.split(' ')[0] || i === jobs.length - 1) }
    if (!/试用示例已就绪/.test(toast?.[1] ?? '')) throw new Error('结束提示：' + toast?.[1])
    for (const label of ['试用示例：解析材料', '试用示例：导入视觉结果并重新解析', '试用示例：建图']) if (!jobs.some(j => j.text.startsWith(label))) throw new Error(`状态栏没有出现“${label}”`)
    const order = ['材料', '视觉', '图谱'].map(p => pages.findIndex(x => x.text.startsWith(p)))
    if (order.some(i => i < 0) || !(order[0] < order[1] && order[1] < order[2])) throw new Error('页面没有依次经过材料、视觉、图谱：' + pages.map(p => p.text).join(' → '))
    if (!(await win.locator('.tb').innerText()).includes(NAME)) throw new Error('标题栏不是试用示例项目')
    const ps = await projects()
    if (ps.length !== 1) throw new Error(`应有 1 个项目，实际 ${ps.length} 个`)
    pid = ps[0].id
    return shot(win, 'demo-graph')
  })

  await step(`项目与运行：材料原样复制；第一次运行只解析（视觉待完成、无图谱）；第二次运行合并原样的 D02 结果；图谱与${BASELINE.label}一致（忽略生成时间、解析目录、输入指纹）`, async () => {
    const p = (await projects()).find(x => x.id === pid)!
    if (p.name !== NAME) throw new Error('项目名称：' + p.name)
    const ms = (p.materials as { name: string; sha256: string }[]).map(m => m.name).sort()
    if (ms.join('|') !== files.join('|')) throw new Error('材料：' + ms.join('、'))
    for (const m of p.materials as { name: string; sha256: string }[]) if (m.sha256 !== srcSha[m.name] || (await sha(join(DATA, 'projects', pid, 'materials', m.name))) !== srcSha[m.name]) throw new Error(`材料 ${m.name} 不是原样`)
    const runs = p.runs as { id: string; reason: string; parent?: string }[]
    if (runs.length !== 2 || runs[0].reason !== 'parse' || runs[1].reason !== 'vision' || runs[1].parent !== runs[0].id) throw new Error('运行记录：' + JSON.stringify(runs))
    const first = runDir(pid, runs[0].id), last = runDir(pid, runs[1].id)
    const m0 = await readJson(join(first, 'stage1', 'manifest.json')), m1 = await readJson(join(last, 'stage1', 'manifest.json'))
    if (m0.summary.vision_pending !== 1 || await exists(join(first, 'graph', 'knowledge_graph.json'))) throw new Error('第一次运行：' + JSON.stringify(m0.summary))
    if (m1.summary.vision_pending !== 0 || !m1.vision_tasks.find((t: { task_id: string; done: boolean }) => t.task_id === 'D02')?.done) throw new Error('第二次运行：' + JSON.stringify(m1.summary))
    if ((await sha(join(last, 'stage1', 'vision', 'D02', 'D02.vision.json'))) !== visionSha) throw new Error('视觉结果不是原样')
    const g = await readJson(join(last, 'graph', 'knowledge_graph.json')), base = await readJson(BASELINE.dev02Graph)
    timings.graph = { schema: g.schema, builder: g.generator.builder, summary: g.summary, gaps: g.gaps.length }
    for (const x of [g, base]) { delete x.generator.generated_at; delete x.generator.stage1_dir; delete x.generator.input_fingerprint }
    const d = diff(g, base)
    if (d.length) throw new Error('与封存图谱不一致：' + d.slice(0, 5).join('、'))
    const logs = Object.fromEntries(await Promise.all([['parse', first], ['vision-parse', last]].map(async ([k, dir]) => [k, (await readJson(join(dir, 'logs', 'parse.json'))).ms] as const)))
    timings.tools = { ...logs, build: (await readJson(join(last, 'logs', 'build.json'))).ms }
  })

  await step('检索：试用示例的图谱可以检索并打开出处', async () => {
    await win.locator('.rail .st', { hasText: '检索' }).click()
    await win.locator('#bq').fill('B2库')
    await win.locator('.hit').first().waitFor()
    await win.locator('.hit').first().click()
    await win.locator('.bsheet .evchip').first().click()
    await win.locator('#rdBody .hl-target, #rdBody .callout').first().waitFor()
    return shot(win, 'demo-browse')
  })

  await step('再点一次后在解析中取消：新项目保留未完成的运行，第一个项目不受影响', async () => {
    await win.locator('.brand').click()
    await win.locator('.pj-demo button').click()
    await win.locator('.sb-task', { hasText: '试用示例：解析材料' }).waitFor()
    await win.locator('.frow').first().waitFor() // the project is open, so 取消 reaches its job
    await win.locator('.sb-task button', { hasText: '取消' }).click()
    await win.locator('.toast', { hasText: '已取消试用示例' }).waitFor({ timeout: 60_000 })
    const ps = await projects()
    if (ps.length !== 2) throw new Error(`应有 2 个项目，实际 ${ps.length} 个`)
    const again = ps.find(x => x.id !== pid)!, orig = ps.find(x => x.id === pid)!
    if (again.runs.length !== 1 || await exists(join(runDir(again.id, again.runs[0].id), 'graph', 'knowledge_graph.json'))) throw new Error('取消后的运行：' + JSON.stringify(again.runs))
    if (orig.runs.length !== 2) throw new Error('第一个项目被改动')
    await win.locator('.vnote.warn').waitFor()
    return shot(win, 'demo-cancelled')
  })

  await app.close()
  const ok = results.every(r => r.ok) && errors.length === 0
  await writeFile(join(OUT, 'report.json'), JSON.stringify({ ok, at: new Date().toISOString(), target: EXE ?? 'development build', data: DATA, inputs: { materials: SRC.materials, vision: { file: SRC.vision, sha256: visionSha }, baseline: BASELINE.dev02Graph }, labels: { vision: '平台此前的 D02 看图结果，原样复制，由解析器校验合并；本次未重新看图', scope: '公开 dev-02，只作演示与开发验证' }, results, timings, errors }, null, 2), 'utf8')
  console.log(`\n${ok ? '全部通过' : '有未通过项'}（界面错误 ${errors.length} 条）：${OUT}`)
  const d = timings.demo as { toGraphSettledMs?: number } | undefined
  if (d) console.log(`  点击 → 图谱画出并稳定 ${d.toGraphSettledMs} ms；工具 ${JSON.stringify(timings.tools)}`)
  if (errors.length) console.log(errors.slice(0, 5).join('\n'))
  process.exitCode = ok ? 0 : 1
}
main().catch(e => { console.error(e); process.exitCode = 1 })
