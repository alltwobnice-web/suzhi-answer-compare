/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// Edge labels under emphasis: open graphs as development samples, hover every visible node in 关系网 (entities only,
// then with events) and 时间轴, and count the labels it shows that a node covers or that cover each other. A hover
// shows the labels of all the node's edges, also those that found no free spot at rest; the neighbours are drawn
// above the edges. Screenshots of one hover per graph. Report: verification/label-<time>/report.json. Run
// `npm run build` first (label:check does). Exits 1, after writing the report, when a graph or one of its three views
// was not measured (missing result, error, no node hovered) or shows a label under a lit node or over another label.
// A graph file that does not exist, or one declared twice (also under another spelling of the same file), is an error
// before anything runs: each declared graph gets exactly one record, checked in declaration order.
//   LABEL_GRAPHS=<graph.json>[;<graph.json>…]   graphs to open (default: the frozen B1 output's set A, dev-02, dev-03)
//   LABEL_SHOT=<node name>                       node hovered for the screenshots (default 丹顶草莓, when present)
//   SUZHI_EXE=<Suzhi.exe>                        drive a packaged build instead of the development build
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import { existsSync, realpathSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const APP = join(__dirname, '..'), OUTS = join(APP, '..', 'task2-skill', 'out', 'b1-freeze-20261009-01', 'graphs')
const GRAPHS = process.env.LABEL_GRAPHS?.split(';').filter(Boolean) ?? ['set_a', 'dev02', 'dev03'].map(d => join(OUTS, d, 'knowledge_graph.json'))
const SHOT = process.env.LABEL_SHOT ?? '丹顶草莓'
const EXE = process.env.SUZHI_EXE
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const OUT = join(APP, 'verification', `label-${EXE ? 'pkg-' : ''}${stamp}`)

const VIEWS = ['net', 'net-events', 'time'] as const
type Sweep = { hovers: number; labels: number; covered: number; overlapping: number; examples: string[] }

/** In the page: hover each visible node in turn and measure the labels shown on screen. */
function sweep(): Sweep {
  const svg = document.querySelector('#gsvg')!
  const box = (r: DOMRect) => ({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom })
  const meet = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 2 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 2
  const ids = [...svg.querySelectorAll<SVGGElement>('.gn:not(.gone)')].map(n => n.dataset.id!)
  const out: Sweep = { hovers: 0, labels: 0, covered: 0, overlapping: 0, examples: [] }
  for (const id of ids) {
    const n = svg.querySelector(`.gn[data-id="${CSS.escape(id)}"]`)!
    n.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
    out.hovers++
    const nodes = [...svg.querySelectorAll('.glit .gn')].map(g => ({ name: g.querySelector('.gn-lbl')?.textContent ?? '', r: box(g.querySelector('.gn-bg')!.getBoundingClientRect()) }))
    const labels = [...svg.querySelectorAll<SVGTextElement>('.glit .ge.hot .ge-lbl')].filter(t => t.textContent).map(t => ({ text: t.textContent!, r: box(t.getBoundingClientRect()) }))
    out.labels += labels.length
    const who = n.querySelector('.gn-lbl')?.textContent ?? id
    labels.forEach((l, i) => {
      const under = nodes.find(q => meet(l.r, q.r))
      if (under) { out.covered++; if (out.examples.length < 12) out.examples.push(`${who}: 「${l.text}」 under ${under.name}`) }
      if (labels.slice(i + 1).some(m => meet(l.r, m.r))) { out.overlapping++; if (out.examples.length < 12) out.examples.push(`${who}: 「${l.text}」 overlaps another label`) }
    })
  }
  svg.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
  return out
}

async function settle(win: Page, ms = 1500) { await win.waitForTimeout(ms); await win.mouse.move(3, 300) }

async function run(app: ElectronApplication, win: Page, graph: string, k: number, rec: Record<string, unknown>) {
  await win.evaluate('globalThis.__name = globalThis.__name || (f => f)')
  await app.evaluate(({ dialog }, p) => { (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog = async () => ({ canceled: false, filePaths: p }) }, [graph])
  await win.locator('.brand').click()
  await win.getByRole('button', { name: /打开开发样例图谱/ }).click()
  await win.locator('.toast', { hasText: /已只读打开|已经打开过/ }).waitFor({ timeout: 60000 })
  await win.locator('.brand').click(); await win.locator('.pcard-w .pcard').first().click()
  await win.locator('.rail .st', { hasText: '图谱' }).click()
  await win.locator('.gn').first().waitFor({ state: 'attached' })
  console.log(`\n${graph}`)
  const shot = async (name: string) => {
    const g = win.locator('.gn').filter({ has: win.locator('.gn-lbl', { hasText: new RegExp(`^${SHOT}$`) }) }).first()
    if (!(await g.count()) || !(await g.isVisible())) return
    await g.hover(); await win.waitForTimeout(500)
    await win.screenshot({ path: join(OUT, `${k}-${name}.png`) }); await win.mouse.move(3, 300)
  }
  const state = async (name: string) => {
    await settle(win)
    const s = await win.evaluate(sweep)
    rec[name] = s
    console.log(`  ${name.padEnd(12)} hovers ${s.hovers} · labels shown ${s.labels} · under a node ${s.covered} · overlapping ${s.overlapping}`)
    for (const e of s.examples.slice(0, 4)) console.log(`    ${e}`)
    await shot(name)
  }
  await state('net')
  await win.locator('.gchip', { hasText: '事件' }).click(); await state('net-events')
  await win.getByRole('button', { name: '时间轴' }).click(); await state('time')
  await win.getByRole('button', { name: '关系网' }).click(); await win.locator('.gchip', { hasText: '事件' }).click()
}

/** The record of each declared graph (by position: one per declaration) has all three views measured, each with at
 *  least one hovered node, and no label under a lit node or over another label. */
function failures(results: Record<string, unknown>[]): string[] {
  const out: string[] = []
  for (const [i, g] of GRAPHS.entries()) {
    const r = results[i]
    if (!r || r.graph !== g) { out.push(`${g}: not measured`); continue }
    if (r.error) out.push(`${g}: ${r.error}`)
    for (const v of VIEWS) {
      const s = r[v] as Sweep | undefined
      if (!s) { out.push(`${g} ${v}: no result`); continue }
      if (!s.hovers) out.push(`${g} ${v}: no node hovered`)
      if (s.covered) out.push(`${g} ${v}: ${s.covered} label(s) under a node`)
      if (s.overlapping) out.push(`${g} ${v}: ${s.overlapping} overlapping label pair(s)`)
    }
  }
  return out
}

async function main() {
  if (!GRAPHS.length) throw new Error('没有要打开的图谱（LABEL_GRAPHS）')
  const missing = GRAPHS.filter(p => !existsSync(p))
  if (missing.length) throw new Error(`图谱文件不存在：\n${missing.join('\n')}`)
  const same = (p: string) => { const r = realpathSync.native(p); return process.platform === 'win32' ? r.toLowerCase() : r }
  const seen = new Map<string, string>(), repeated: string[] = []
  for (const p of GRAPHS) { const k = same(p), first = seen.get(k); if (first === undefined) seen.set(k, p); else repeated.push(`${p}（与 ${first} 是同一文件）`) }
  if (repeated.length) throw new Error(`图谱重复声明，每个图谱只能声明一次：\n${repeated.join('\n')}`)
  const DATA = join(OUT, 'data'); await mkdir(DATA, { recursive: true })
  const env = { ...process.env, SUZHI_DATA_DIR: DATA } as Record<string, string>
  const app = EXE ? await electron.launch({ executablePath: EXE, args: [], env }) : await electron.launch({ args: [APP], cwd: APP, env })
  const results: Record<string, unknown>[] = []
  try {
    const win = await app.firstWindow()
    await win.waitForSelector('.tb')
    for (const [k, g] of GRAPHS.entries()) {
      const rec: Record<string, unknown> = { graph: g }; results.push(rec)
      try { await run(app, win, g, k + 1, rec) } catch (e) { rec.error = e instanceof Error ? e.message : String(e); console.log(`  失败：${rec.error}`) }
    }
  } finally { await app.close() }
  const failed = failures(results)
  await writeFile(join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), target: EXE ?? 'development build', views: VIEWS, ok: !failed.length, failures: failed, results }, null, 2), 'utf8')
  console.log(`\n报告：${join(OUT, 'report.json')}`)
  if (failed.length) { console.log(`未通过 ${failed.length} 项：\n  ${failed.join('\n  ')}`); process.exitCode = 1 } else console.log('全部通过')
}
main().catch(e => { console.error(e); process.exitCode = 1 })
