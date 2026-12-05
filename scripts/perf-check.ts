/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// 6d performance check: drive the real app on set-A-scale graphs, opened as development samples, and time what a
// user waits for: opening the project, each keystroke in search, switching cards, the longest cards and overview
// sections fully expanded, leaving 检索 and coming back, the graph's first layout and its layout switch, frames while
// zooming, hovering nodes and sweeping the pointer across them, and the reader. Actions run inside the page; a time
// runs from the action to the moment the screen stops changing (no DOM mutation for three frames). Long tasks (>50 ms)
// and the JS heap are read in the page. Report: verification/perf-<time>/report.json. Run `npm run build` first
// (perf:check does).
//   PERF_GRAPHS=<graph.json>[;<graph.json>…]   graphs to open (default: set A from the frozen B1 output, 0.7.17-x6.18)
//   SUZHI_EXE=<Suzhi.exe>                       drive a packaged build instead of the development build
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HELPERS, type PerfApi } from './perf-lib'

const APP = join(__dirname, '..'), OUTS = join(APP, '..', 'task2-skill', 'out')
const GRAPHS = process.env.PERF_GRAPHS?.split(';').filter(Boolean) ?? [join(OUTS, 'b1-freeze-20261009-01', 'graphs', 'set_a', 'knowledge_graph.json')].filter(p => existsSync(p))
const EXE = process.env.SUZHI_EXE
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const OUT = join(APP, 'verification', `perf-${EXE ? 'pkg-' : ''}${stamp}`)

type Stat = { n: number; median: number; p95: number; max: number }
const stat = (xs: number[]): Stat => { const s = [...xs].sort((a, b) => a - b), q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))] ?? 0; return { n: s.length, median: r1(q(0.5)), p95: r1(q(0.95)), max: r1(s[s.length - 1] ?? 0) } }
const r1 = (x: number) => Math.round(x * 10) / 10

async function measure(win: Page, name: string, rec: Record<string, unknown>, fn: () => Promise<number | number[]>) {
  const a = await win.evaluate(() => performance.now())
  const v = await fn()
  const b = await win.evaluate(() => performance.now())
  const long = await win.evaluate(([x, y]) => (window as unknown as { __perf: PerfApi }).__perf.long(x, y), [a, b] as const)
  rec[name] = { ...(Array.isArray(v) ? stat(v) : { ms: r1(v) }), longTasksMs: r1(long) }
  console.log(`  ${name.padEnd(34)} ${Array.isArray(v) ? `median ${stat(v).median} · p95 ${stat(v).p95} · max ${stat(v).max} ms (n=${v.length})` : `${r1(v)} ms`}${long ? ` · 长任务 ${r1(long)} ms` : ''}`)
}
const click = (win: Page, sel: string, i = 0) => win.evaluate(([s, k]) => (window as unknown as { __perf: PerfApi }).__perf.click(s, k), [sel, i] as const)
const clickUntil = (win: Page, sel: string, i: number, until: string) => win.evaluate(([s, k, u]) => (window as unknown as { __perf: PerfApi }).__perf.clickUntil(s, k, u), [sel, i, until] as const)
const clickShown = (win: Page, sel: string, i: number, until: string) => win.evaluate(([s, k, u]) => (window as unknown as { __perf: PerfApi }).__perf.clickShown(s, k, u), [sel, i, until] as const)
const clickText = (win: Page, sel: string, text: string) => win.evaluate(([s, t]) => (window as unknown as { __perf: PerfApi }).__perf.clickText(s, t), [sel, text] as const)
const landing = (win: Page) => win.evaluate(() => (window as unknown as { __perf: PerfApi }).__perf.landing())

async function run(app: ElectronApplication, win: Page, graph: string) {
  const rec: Record<string, unknown> = { graph }
  // tsx keeps function names with an __name helper that the page does not have
  await win.evaluate('globalThis.__name = globalThis.__name || (f => f)')
  await win.evaluate(HELPERS)
  await app.evaluate(({ dialog }, p) => { (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog = async () => ({ canceled: false, filePaths: p }) }, [graph])
  await win.locator('.brand').click()
  await win.getByRole('button', { name: /打开开发样例图谱/ }).click()
  await win.locator('.toast', { hasText: /已只读打开|已经打开过/ }).waitFor({ timeout: 60000 })
  const name = (await win.locator('.tb').innerText()).split('\n').find(s => s.includes('开发样例')) ?? ''
  console.log(`\n${graph}\n  ${name.trim()}`)
  // open the project from the home page (reads the graph JSON) and land on 检索
  await win.locator('.brand').click(); await win.locator('.pcard-w').first().waitFor()
  await measure(win, 'open project → graph drawn', rec, () => clickUntil(win, '.pcard-w .pcard', 0, '.gn'))
  await measure(win, '图谱 → 检索 landing', rec, () => click(win, '.rail .st', 3))
  // search: each keystroke until the results settle
  const queries = ['AI代码助手插件', 'Cursor', 'IT-2026-008', '周报']
  for (const q of queries) {
    await win.evaluate(() => { const el = document.querySelector<HTMLInputElement>('#bq')!, set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })) })
    await measure(win, `search keystrokes "${q}"`, rec, () => win.evaluate(s => (window as unknown as { __perf: PerfApi }).__perf.type('#bq', s), q))
  }
  // cards: the first results of the last query, then the catalogue's entities
  await measure(win, 'open first search hit', rec, () => click(win, '.hit'))
  await win.evaluate(() => { const el = document.querySelector<HTMLInputElement>('#bq')!, set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })) })
  await win.waitForTimeout(300)
  const cardTimes: number[] = []
  for (let i = 0; i < 8; i++) cardTimes.push(await click(win, '.brail .hit', i))
  await measure(win, 'entity cards from the catalogue', rec, async () => cardTimes)
  // the longest entity card fully expanded
  await click(win, '.brail .hit', 0)
  await measure(win, 'expand every fold on the top card', rec, async () => { let t = 0; for (let k = 0; k < 30; k++) { const v = await clickText(win, '.bsheet .more', '显示全部'); if (v < 0) break; t += v } return t })
  // overview sections, fully expanded
  await landing(win)
  if (await win.locator('.ovtile').count()) {
    const sec: number[] = []
    for (let i = 0; i < await win.locator('.ovtile').count(); i++) { sec.push(await click(win, '.ovtile', i)); await click(win, '.bbar .icon-btn', 0) }
    await measure(win, 'overview section cards', rec, async () => sec)
    await click(win, '.ovtile', 2) // 实体卡, the biggest
    await measure(win, 'overview 实体卡 fully expanded', rec, async () => { let t = 0; for (let k = 0; k < 20; k++) { const v = await clickText(win, '.bsheet .more', '显示全部'); if (v < 0) break; t += v } return t })
    rec.overviewRows = await win.locator('.ovr').count()
  }
  // reader: evidence of each format
  const fmts = ['xlsx', 'pdf', 'docx', 'pptx', 'image']
  await landing(win)
  await click(win, '.brail .hit', 0)
  for (const f of fmts) {
    const i = await win.evaluate(fm => [...document.querySelectorAll('.bsheet .evchip')].findIndex(e => !!e.querySelector(`.fb.${fm}`)), f)
    if (i < 0) continue
    // the target painted; the thread that follows it as the reader slides in (about 0.4 s) is an animation, not waiting
    await measure(win, `reader: ${f} evidence shown`, rec, () => clickShown(win, '.bsheet .evchip', i, '#rdBody .hl-target, #rdBody .callout'))
  }
  // pages: leave 检索 and come back (both pages remount)
  await measure(win, '检索 → 图谱 (layout and draw)', rec, () => clickUntil(win, '.rail .st', 2, '.gn'))
  await measure(win, '图谱 → 检索', rec, () => click(win, '.rail .st', 3))
  await click(win, '.rail .st', 2)
  // graph: layout switch, events on, zoom frames, hover
  await measure(win, '图谱: 时间轴 layout', rec, () => win.evaluate(() => { const b = [...document.querySelectorAll<HTMLElement>('button')].find(x => x.textContent?.trim() === '时间轴')!; const t0 = performance.now(); b.click(); return (window as unknown as { __perf: PerfApi }).__perf.settle(t0) }))
  await measure(win, '图谱: 关系网 layout', rec, () => win.evaluate(() => { const b = [...document.querySelectorAll<HTMLElement>('button')].find(x => x.textContent?.trim() === '关系网')!; const t0 = performance.now(); b.click(); return (window as unknown as { __perf: PerfApi }).__perf.settle(t0) }))
  await measure(win, '图谱: 事件 family on', rec, () => win.evaluate(() => { const b = [...document.querySelectorAll<HTMLElement>('.gchip')].find(x => x.textContent?.includes('事件'))!; const t0 = performance.now(); b.click(); return (window as unknown as { __perf: PerfApi }).__perf.settle(t0) }))
  await measure(win, '图谱: frame time while zooming', rec, () => win.evaluate(() => new Promise<number[]>(res => {
    const st = document.querySelector<HTMLElement>('.gstage')!, r = st.getBoundingClientRect(), frames: number[] = []
    let last = performance.now(), i = 0
    const step = (t: number) => {
      frames.push(t - last); last = t
      if (i < 90) { st.dispatchEvent(new WheelEvent('wheel', { deltaY: i < 45 ? -40 : 40, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true })); i++; requestAnimationFrame(step) }
      else res(frames.slice(1))
    }
    requestAnimationFrame(step)
  })))
  // the zoom above eases out over a few hundred ms and brings the edge labels back: let that finish first, or the first
  // hovers below time the zoom's tail (both before and after 0.3.2)
  await win.waitForTimeout(800); await win.evaluate(() => (window as unknown as { __perf: PerfApi }).__perf.settle(performance.now()))
  await measure(win, '图谱: hover a node', rec, () => win.evaluate(async () => {
    // what the pointer sends on entering a node and on moving off it to the background: up to 0.3.1 each node listened
    // for pointerenter/pointerleave, from 0.3.2 the stage reads pointerover; both are sent, so either build reacts
    const out: number[] = [], nodes = [...document.querySelectorAll<SVGGElement>('.gn:not(.gone)')].slice(0, 40), bg = document.querySelector('#gsvg')!
    const enter = (n: Element) => { n.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); n.dispatchEvent(new PointerEvent('pointerenter')) }
    const leave = (n: Element) => { n.dispatchEvent(new PointerEvent('pointerleave')); bg.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })) }
    for (const n of nodes) { const t0 = performance.now(); enter(n); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); out.push(performance.now() - t0); leave(n) }
    return out
  }))
  // the pointer sweeping across the drawing with events shown, as a user does: frame times while it crosses nodes
  // (each crossing changes the emphasis). Real input through Chromium, not synthetic events.
  await measure(win, '图谱: frames while the pointer sweeps nodes', rec, async () => {
    await win.mouse.move(4, 300)
    await win.evaluate(() => { const w = window as unknown as { __fr: number[]; __on: boolean }; w.__fr = []; w.__on = true; let last = performance.now(); const f = (t: number) => { w.__fr.push(t - last); last = t; if (w.__on) requestAnimationFrame(f) }; requestAnimationFrame(f) })
    const b = (await win.locator('#gsvg').boundingBox())!
    for (const yf of [.3, .38, .46, .54]) { await win.mouse.move(b.x + 200, b.y + b.height * yf); await win.mouse.move(b.x + b.width - 300, b.y + b.height * yf, { steps: 160 }) }
    // then down and up the longest column of event rows: every row changes the emphasis
    const col = await win.evaluate(() => {
      const cols = new Map<number, DOMRect[]>()
      for (const e of document.querySelectorAll('.gn.event:not(.gone)')) { const r = e.getBoundingClientRect(), k = Math.round(r.left / 20); cols.set(k, [...(cols.get(k) ?? []), r]) }
      const c = [...cols.values()].sort((p, q) => q.length - p.length)[0] ?? []
      return c.length ? { x: c[0].left + c[0].width / 2, y0: Math.min(...c.map(r => r.top)), y1: Math.max(...c.map(r => r.bottom)) } : null
    })
    if (col) { await win.mouse.move(col.x, col.y0); await win.mouse.move(col.x, col.y1, { steps: 120 }); await win.mouse.move(col.x, col.y0, { steps: 120 }) }
    await win.mouse.move(4, 300)
    return win.evaluate(() => { const w = window as unknown as { __fr: number[]; __on: boolean }; w.__on = false; return w.__fr.slice(1) })
  })
  // the timeline layout draws every event as a card: zoom there too
  await win.evaluate(() => { [...document.querySelectorAll<HTMLElement>('button')].find(x => x.textContent?.trim() === '时间轴')!.click() })
  await win.waitForTimeout(1500)
  await measure(win, '图谱 时间轴: frame time while zooming', rec, () => win.evaluate(() => new Promise<number[]>(res => {
    const st = document.querySelector<HTMLElement>('.gstage')!, r = st.getBoundingClientRect(), frames: number[] = []
    let last = performance.now(), i = 0
    const step = (t: number) => {
      frames.push(t - last); last = t
      if (i < 90) { st.dispatchEvent(new WheelEvent('wheel', { deltaY: i < 45 ? -40 : 40, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true })); i++; requestAnimationFrame(step) }
      else res(frames.slice(1))
    }
    requestAnimationFrame(step)
  })))
  rec.heapMB = await win.evaluate(() => (window as unknown as { __perf: PerfApi }).__perf.heap())
  console.log(`  JS heap ${rec.heapMB} MB`)
  return rec
}

async function main() {
  if (!GRAPHS.length) throw new Error('没有找到要打开的图谱（PERF_GRAPHS）')
  const DATA = join(OUT, 'data'); await mkdir(DATA, { recursive: true })
  const env = { ...process.env, SUZHI_DATA_DIR: DATA } as Record<string, string>
  const app = EXE ? await electron.launch({ executablePath: EXE, args: [], env }) : await electron.launch({ args: [APP], cwd: APP, env })
  const results: Record<string, unknown>[] = []
  try {
    const win = await app.firstWindow()
    await win.waitForSelector('.tb')
    await win.setViewportSize({ width: 1600, height: 1000 }).catch(() => { /* window size is the app's */ })
    for (const g of GRAPHS) {
      results.push(await run(app, win, g))
      // a fresh start for the next graph: the sample stays in the data folder, the home page lists it first
      await win.locator('.brand').click()
    }
  } finally { await app.close() }
  await writeFile(join(OUT, 'report.json'), JSON.stringify({ at: new Date().toISOString(), target: EXE ?? 'development build', results }, null, 2), 'utf8')
  console.log(`\n报告：${join(OUT, 'report.json')}`)
}
main().catch(e => { console.error(e); process.exitCode = 1 })
