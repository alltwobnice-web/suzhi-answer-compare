// UI check: drive the real Electron app (built output) with Playwright, against a throwaway data
// folder, and capture every screen. Native file dialogs are stubbed in the main process to return
// the public dev-02 materials. reference/ is never read. Run `npm run build` first.
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { CONTRAST } from './contrast-lib'
import { measureGraph } from '../src/shared/graphSize'

const APP = join(__dirname, '..')
const T2 = join(APP, '..', 'task2-skill')
const MATERIALS = join(T2, 'evaluation', 'dev-02', 'input')
const VISION = join(T2, 'out', 'teleagent-dev02-0612-fresh-prep-01', 'parsed', 'vision', 'D02', 'D02.vision.json')
// A development sample: the accepted WS1 graph of the public dev-02 (hkg-graph/2.0, builder 0.7.0). Only read.
const SAMPLE = join(T2, 'out', 'claude-review-0700-02', 'ws1', 'dev02', 'knowledge_graph.json')
// Two more from the frozen B1 output (10-09: hkg-graph/2.1 with the WS3 overview layer hkg-overview/1.0, builder
// 0.7.17-x6.18, sealed output b1-freeze-20261009-01/graphs; before it the accepted 0.7.6, codex-ws2-076-01/graphs-final-02): the public dev-03 for the state labels and their basis, the
// public dev-02 for the overview. Only read; what is checked is the display, not the backend's judgements.
// SAMPLE21_GRAPHS=<a graphs folder with dev03/ and dev02/> runs these steps on another output.
const SAMPLE21_DIR = process.env.SAMPLE21_GRAPHS ?? join(T2, 'out', 'b1-freeze-20261009-01', 'graphs')
const SAMPLE21 = join(SAMPLE21_DIR, 'dev03', 'knowledge_graph.json')
const SAMPLE_OV = join(SAMPLE21_DIR, 'dev02', 'knowledge_graph.json')
/** The banner names the imported graph's builder: the version the graph itself records. */
const builderOf = (p: string) => String(JSON.parse(readFileSync(p, 'utf8')).generator.builder).replace(/^hkg-graph\s+/, '')
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
// SUZHI_EXE=<path to Suzhi.exe> drives a packaged build instead of the development build.
const EXE = process.env.SUZHI_EXE
const OUT = join(APP, 'verification', `ui-${EXE ? 'pkg-' : ''}${stamp}`)
const DATA = join(OUT, 'data', "用户数据 含空格 $'’")
const only = process.argv.slice(2)

const results: { step: string; ok: boolean; note?: string; shot?: string }[] = []
const errors: string[] = []
let shotNo = 0

async function shot(win: Page, name: string): Promise<string> {
  const file = `${String(++shotNo).padStart(2, '0')}-${name}.png`
  await win.waitForTimeout(450) // let entrance animations settle
  await win.screenshot({ path: join(OUT, file) })
  return file
}
async function step(name: string, fn: () => Promise<string | void>) {
  process.stdout.write(`${name} … `)
  try { const s = await fn(); results.push({ step: name, ok: true, shot: s || undefined }); console.log('通过') }
  catch (e) { results.push({ step: name, ok: false, note: String((e as Error).message).split('\n')[0] }); console.log('未通过：' + String((e as Error).message).split('\n')[0]) }
}
/** Dark or light, whatever the system theme is: the title-bar button flips between them. */
async function setDark(win: Page, on: boolean) {
  const isDark = () => win.evaluate(() => { const d = document.documentElement.dataset.theme; return d ? d === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches })
  for (let i = 0; i < 2 && (await isDark()) !== on; i++) { await win.getByRole('button', { name: '切换浅色 / 深色' }).click(); await win.waitForTimeout(250) }
  if ((await isDark()) !== on) throw new Error(`无法切换到${on ? '深色' : '浅色'}主题`)
}
async function stubDialog(app: ElectronApplication, paths: string[]) {
  await app.evaluate(({ dialog }, p) => { (dialog as any).showOpenDialog = async () => ({ canceled: false, filePaths: p }) }, paths)
}

async function checkSampleLabels(win: Page, graph: string) {
  await win.waitForFunction(source => document.querySelector('.sample-src')?.getAttribute('title') === source, graph, { timeout: 30000 })
  const bar = await win.locator('.sample-what').innerText()
  const schema = String(JSON.parse(readFileSync(graph, 'utf8')).schema)
  for (const word of ['外部图谱', '从应用外导入', '只读', builderOf(graph), schema]) {
    if (!bar.includes(word)) throw new Error('外部图谱横幅缺少：' + word)
  }
  const footer = await win.locator('.sb-sample').innerText()
  if (!footer.includes('外部图谱') || !footer.includes('只读') || !footer.includes(builderOf(graph))) throw new Error('外部图谱状态栏不完整：' + footer)
  if (/候选|未验收|已验收|不是本应用内置后端/.test(bar + footer)) throw new Error('来源标签错误推断版本或验收状态：' + bar + footer)
}

async function checkSampleExport(win: Page, graph: string) {
  await win.locator('.rail .st', { hasText: '导出' }).click()
  await win.getByRole('heading', { name: '导出', exact: true }).waitFor()
  const text = await win.locator('.phead .sub').innerText()
  const sha = createHash('sha256').update(await readFile(graph)).digest('hex').slice(0, 12)
  for (const word of ['从应用外导入的图谱副本（只读）', '来源文件', graph, sha, '导出只用于本应用内置后端生成的运行']) {
    if (!text.includes(word)) throw new Error('外部图谱导出说明缺少：' + word)
  }
  if (/候选|未验收|已验收|不是本应用内置后端/.test(text)) throw new Error('导出页错误推断外部图谱身份：' + text)
  if (await win.locator('.xo').count() || await win.getByRole('button', { name: /导出到/ }).count()) throw new Error('外部图谱仍有整包导出控件')
  await shot(win, 'sample-export-origin')
}

async function main() {
  await mkdir(DATA, { recursive: true })
  const files = (await readdir(MATERIALS)).map(f => join(MATERIALS, f))
  const env = { ...process.env, SUZHI_DATA_DIR: DATA } as Record<string, string>
  const app = EXE ? await electron.launch({ executablePath: EXE, args: [], env }) : await electron.launch({ args: [APP], cwd: APP, env })
  process.on('exit', () => { try { const pid = app.process().pid; if (pid) require('node:child_process').execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' }) } catch { /* closed */ } })
  const win = await app.firstWindow()
  win.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`) })
  win.on('pageerror', e => errors.push(`pageerror: ${e.message}`))
  await win.waitForSelector('.tb')
  const want = (s: string) => only.length === 0 || only.includes(s)

  await step('首页（空）', async () => { await win.getByText('让每一步推理').waitFor(); return shot(win, 'home-empty') })

  await step('新建项目：选择文件后确认', async () => {
    await stubDialog(app, files)
    await win.getByRole('button', { name: /选择文件/ }).first().click()
    await win.locator('#pjName').waitFor()
    await win.locator('#pjName').fill('公开 dev-02（开发验证）')
    const s = await shot(win, 'home-draft')
    await win.getByRole('button', { name: '创建项目' }).click()
    await win.getByRole('heading', { name: '材料' }).waitFor()
    return s
  })

  await step('材料：导入后未解析', async () => { await win.locator('.frow').nth(5).waitFor(); return shot(win, 'materials-new') })

  await step('解析：逐文件进度与自动建图', async () => {
    await win.getByRole('button', { name: '开始解析' }).click()
    await win.locator('.sb-task').waitFor({ timeout: 10000 })
    await win.getByText('解析摘要').waitFor()
    await win.locator('.toast', { hasText: '图谱已生成' }).waitFor({ timeout: 60000 })
    return shot(win, 'materials-parsed')
  })

  await step('材料：展开一行查看需复核项', async () => {
    await win.locator('.frow-h').first().click()
    return shot(win, 'materials-row-open')
  })

  if (want('dark')) await step('深色主题', async () => { await win.getByRole('button', { name: '切换浅色 / 深色' }).click(); const s = await shot(win, 'materials-dark'); await win.getByRole('button', { name: '切换浅色 / 深色' }).click(); return s })

  await step('视觉：等待导入', async () => {
    await win.locator('.rail .st', { hasText: '视觉' }).click()
    await win.getByRole('heading', { name: '视觉任务' }).waitFor()
    await win.locator('.vsrc img').waitFor()
    await win.locator('.vt').nth(1).hover()
    return shot(win, 'vision-waiting')
  })

  await step('视觉：导入有误的结果，显示解析器给出的原因', async () => {
    const bad = JSON.parse(await readFile(VISION, 'utf8'))
    bad.nodes[0].tile = 'r9c9' // a tile the task does not have: the parser must reject it
    const badPath = join(OUT, '测试用 有误的视觉结果', 'D02.vision.json')
    await mkdir(join(OUT, '测试用 有误的视觉结果'), { recursive: true })
    await writeFile(badPath, JSON.stringify(bad, null, 1), 'utf8')
    await stubDialog(app, [badPath])
    await win.getByRole('button', { name: /导入 D02\.vision\.json/ }).click()
    await win.locator('.probs li').first().waitFor({ timeout: 60000 })
    return shot(win, 'vision-rejected')
  })

  await step('视觉：导入平台现有结果，合并并重建图谱', async () => {
    await stubDialog(app, [VISION])
    await win.getByRole('button', { name: /修正后重新导入/ }).click()
    await win.locator('.toast', { hasText: '视觉结果已合并' }).waitFor({ timeout: 60000 })
    await win.locator('.mbar').first().waitFor()
    return shot(win, 'vision-merged')
  })
  await step('图谱：关系网', async () => {
    await win.locator('.rail .st', { hasText: '图谱' }).click()
    await win.locator('.gn').first().waitFor()
    await win.waitForTimeout(600)
    return shot(win, 'graph-network')
  })

  await step('图谱：悬停只亮出该节点及相邻项（整层变淡），移开后复原原有顺序', async () => {
    const order = () => win.evaluate(() => [...document.querySelectorAll('.gbase .gn, .gbase .ge')].map(e => (e as HTMLElement).dataset.id).join(','))
    const before = await order()
    const node = win.locator('.gn:not(.event):not(.gone)').first(), id = await node.getAttribute('data-id')
    await node.hover()
    await win.locator('.ghover').waitFor()
    await win.waitForTimeout(450)
    const st = await win.evaluate(nid => ({ focus: document.querySelector('#gsvg')!.classList.contains('focus'), lifted: !!document.querySelector(`.glit .gn[data-id="${nid}"]`), lit: document.querySelectorAll('.glit .gn').length, dimmed: +getComputedStyle(document.querySelector('.gbase')!).opacity, perNode: document.querySelectorAll('.gn.dim, .ge.dim').length }), id)
    if (!st.focus || !st.lifted || st.dimmed > .2) throw new Error('悬停没有整层变淡并亮出该节点：' + JSON.stringify(st))
    if (st.perNode) throw new Error('仍在逐个节点变淡')
    const s = await shot(win, 'graph-hover')
    await win.mouse.move(4, (win.viewportSize()?.height ?? 900) - 4) // the status bar: off the stage
    await win.waitForTimeout(600)
    const after = await win.evaluate(() => ({ focus: document.querySelector('#gsvg')!.classList.contains('focus'), lit: document.querySelectorAll('.glit .gn, .glit .ge').length, tip: !!document.querySelector('.ghover') }))
    if (after.focus || after.lit || after.tip) throw new Error('移开后没有复原：' + JSON.stringify(after))
    if ((await order()) !== before) throw new Error('移开后节点或连线的次序变了')
    return s
  })

  await step('图谱：选中实体，查看检查器', async () => {
    await win.locator('.gn:not(.event)').first().click()
    await win.locator('.insp.on .insp-name').waitFor()
    await win.waitForTimeout(700)
    return shot(win, 'graph-inspector')
  })

  await step('图谱：时间轴布局', async () => {
    await win.locator('.insp-x').click()
    await win.getByRole('button', { name: '时间轴' }).click()
    await win.waitForTimeout(1800)
    return shot(win, 'graph-timeline')
  })

  // 检索 (0.2.0): the page reads the graph JSON only. Results are picked by name, not by position, except
  // for the one Enter check (the first result is the alias match).
  const card = (title: string) => win.locator('.bhead-t', { hasText: title }).waitFor()
  await step('检索：概览', async () => {
    await win.locator('.rail .st', { hasText: '检索' }).click()
    await card('从一个名字开始'); await win.locator('.kpi').first().waitFor()
    await win.locator('.bgrp-h', { hasText: '设施/场所' }).waitFor() // the directory, grouped by type
    return shot(win, 'browse-overview')
  })
  await step('检索：别名“B2库”的第一条结果是北仓B2冷库，Enter 打开', async () => {
    await win.locator('#bq').fill('B2库')
    await win.locator('.hit', { hasText: '北仓B2冷库' }).first().waitFor()
    const first = (await win.locator('.hit').first().innerText()).split('\n')[0]
    if (first !== '北仓B2冷库') throw new Error(`第一条结果是「${first}」`)
    const s = await shot(win, 'browse-search')
    await win.locator('#bq').press('Enter'); await card('北仓B2冷库')
    return s
  })
  await step('检索：实体卡（各材料中的名称、关系、时间线）', async () => {
    const fmts = await win.locator('.fmt').count()
    if (fmts < 4) throw new Error(`只列出 ${fmts} 种格式中的名称`)
    await win.locator('.relg').first().waitFor(); await win.locator('.tl .ln').first().waitFor()
    return shot(win, 'browse-entity')
  })
  await step('检索：点击出处，阅读栏与证据连线', async () => {
    await win.locator('.bsheet .evchip').first().click()
    await win.locator('#rdBody .hl-target').waitFor()
    await win.waitForTimeout(1300)
    if ((await win.locator('.threads').evaluate(el => (el as unknown as { style: { opacity: string } }).style.opacity)) !== '1') throw new Error('没有画出证据连线')
    return shot(win, 'browse-evidence')
  })
  await step('检索：Excel 出处（时间线中的损耗记录）', async () => {
    await win.locator('.bsheet .tl .evchip', { has: win.locator('.fb.xlsx') }).first().click()
    await win.locator('#rdBody .xl .hlrow').first().waitFor()
    await win.waitForTimeout(1300)
    return shot(win, 'browse-xlsx')
  })
  await step('检索：事件卡与因果链；换卡片时阅读栏关闭', async () => {
    await win.locator('#bq').fill('压缩机故障停机')
    await win.locator('.hit', { hasText: '主压缩机故障停机' }).first().click()
    await card('主压缩机故障停机'); await win.locator('.cz .cnode').first().waitFor()
    if (await win.locator('.reader .rd-h').count()) throw new Error('阅读栏仍显示上一张卡片的出处')
    return shot(win, 'browse-event')
  })
  await step('检索：编号卡（同号多用）', async () => {
    await win.locator('#bq').fill('LS-18')
    await win.locator('.hit', { hasText: 'LS-18' }).first().click()
    await win.locator('.bhead-t.code', { hasText: 'LS-18' }).waitFor(); await win.locator('.bsheet .callout.warn').waitFor()
    return shot(win, 'browse-identifier')
  })
  await step('检索：后退回到事件卡；复制卡片与出处（不写系统剪贴板）', async () => {
    await win.getByRole('button', { name: '后退' }).click(); await card('主压缩机故障停机')
    type Page = { copied: string; navigator: { clipboard: { writeText(t: string): Promise<void> } } }
    await win.evaluate(() => { const w = globalThis as unknown as Page; w.copied = ''; w.navigator.clipboard.writeText = async (t: string) => { w.copied = t } })
    await win.getByRole('button', { name: '复制卡片与出处' }).click()
    await win.locator('.toast', { hasText: '已复制' }).waitFor()
    const text = await win.evaluate(() => (globalThis as unknown as Page).copied)
    if (!text.includes('主压缩机故障停机') || !text.includes('【原因与后果】') || !text.includes('.pdf')) throw new Error('复制的内容不完整：' + text.slice(0, 80))
  })
  await step('图谱：在图谱中查看因果链，再回到检索', async () => {
    await win.getByRole('button', { name: '在图谱中查看因果链' }).click()
    await win.locator('.gpath', { hasText: '因果链' }).waitFor()
    await win.waitForTimeout(900)
    const s1 = await shot(win, 'graph-chain')
    await win.getByTitle('下一跳').click(); await win.getByTitle('下一跳').click()
    await win.waitForTimeout(900)
    await shot(win, 'graph-chain-step')
    await win.getByRole('button', { name: '回到检索' }).click(); await card('主压缩机故障停机')
    return s1
  })
  await step('图谱：检查器“在检索页打开”与出处', async () => {
    await win.locator('.rail .st', { hasText: '图谱' }).click()
    if (await win.locator('.gpath').count()) throw new Error('回到检索后，图谱仍停在因果链')
    await win.locator('.gn:not(.event)').first().click()
    const name = await win.locator('.insp.on .insp-name').innerText()
    await win.getByRole('button', { name: '在检索页打开' }).click(); await card(name)
    await win.locator('.rail .st', { hasText: '图谱' }).click()
    await win.locator('.gn:not(.event)').first().click()
    await win.locator('.insp.on .evchip').first().click()
    await win.locator('#rdBody .hl-target').waitFor(); await card(name)
    return shot(win, 'browse-from-graph')
  })

  await step('导出：写出文件与清单', async () => {
    const parent = join(OUT, '导出位置 含空格')
    await mkdir(parent, { recursive: true })
    await stubDialog(app, [parent])
    await win.locator('.rail .st', { hasText: '导出' }).click()
    await win.locator('.xo').first().waitFor()
    if (await win.locator('.xo', { hasText: '问答' }).count()) throw new Error('没有提问过的运行仍显示问答选项')
    await win.getByRole('button', { name: /导出到/ }).click()
    await win.locator('.expdone').waitFor({ timeout: 60000 })
    const dir = join(parent, (await readdir(parent))[0])
    const man = JSON.parse(await readFile(join(dir, 'export_manifest.json'), 'utf8'))
    const paths: string[] = man.files.map((f: { path: string }) => f.path)
    const need = ['graph/knowledge_graph.json', 'run.json', 'logs/app-log.jsonl']
    const missing = need.filter(n => !paths.includes(n))
    if (missing.length) throw new Error('导出缺少：' + missing.join('、'))
    if (paths.some(p => p.startsWith('answers'))) throw new Error('导出中出现了问答文件')
    return shot(win, 'export-done')
  })

  await step('开发样例：只读打开外部图谱（横幅、只读材料页、检索与出处、再次打开沿用、来源未改动）', async () => {
    const digest = async (p: string) => createHash('sha256').update(await readFile(p)).digest('hex')
    const before = await digest(SAMPLE)
    await stubDialog(app, [SAMPLE])
    await win.locator('.brand').click()
    await win.getByRole('button', { name: /打开开发样例图谱/ }).click()
    await win.locator('.toast', { hasText: '已只读打开' }).waitFor({ timeout: 30000 })
    await checkSampleLabels(win, SAMPLE)
    if (!(await win.locator('.toast', { hasText: '已只读打开' }).innerText()).includes('外部图谱')) throw new Error('导入提示缺少来源说明')
    await win.locator('.rail .st', { hasText: '材料' }).click()
    await win.locator('.sample-src-card').waitFor()
    const source = await win.locator('.sample-src-card').innerText()
    for (const word of ['来源图谱', SAMPLE, before, builderOf(SAMPLE)]) if (!source.includes(word)) throw new Error('来源页缺少：' + word)
    if (await win.getByRole('button', { name: /开始解析|重新解析|添加材料/ }).count()) throw new Error('开发样例仍显示解析或添加材料按钮')
    await checkSampleExport(win, SAMPLE)
    await win.locator('.rail .st', { hasText: '检索' }).click()
    await win.locator('#bq').fill('B2库'); await win.locator('.hit', { hasText: '北仓B2冷库' }).first().click()
    await win.locator('.bsheet .evchip').first().click(); await win.locator('#rdBody .hl-target').waitFor()
    await win.waitForTimeout(900)
    const s = await shot(win, 'sample-browse')
    await win.locator('.brand').click()
    const badge = win.locator('.pcard-w', { hasText: '开发样例' }).locator('.tag.sample')
    await badge.waitFor()
    if ((await badge.innerText()) !== '外部图谱 · 只读') throw new Error('首页外部图谱标签不正确')
    await shot(win, 'sample-home')
    await win.getByRole('button', { name: /打开开发样例图谱/ }).click()
    await win.locator('.toast', { hasText: '已经打开过' }).waitFor()
    if ((await readdir(join(DATA, 'projects'))).length !== 2) throw new Error('再次打开同一图谱时多建了项目')
    if ((await digest(SAMPLE)) !== before) throw new Error('来源图谱被改动')
    return s
  })

  await step('开发样例（2.1）：状态标签与依据（事件“计划”、说法“被否认”划线、“已取消”不划线、阅读栏注明所属行、图谱虚线框）', async () => {
    const digest = async (p: string) => createHash('sha256').update(await readFile(p)).digest('hex')
    const before = await digest(SAMPLE21)
    await stubDialog(app, [SAMPLE21])
    await win.locator('.brand').click()
    await win.getByRole('button', { name: /打开开发样例图谱/ }).click()
    await win.locator('.toast', { hasText: '已只读打开' }).waitFor({ timeout: 30000 })
    await checkSampleLabels(win, SAMPLE21)
    await checkSampleExport(win, SAMPLE21)
    await win.locator('.rail .st', { hasText: '检索' }).click()
    // an event the graph marks as planned: the label in the head, the basis below it
    await win.locator('#bq').fill('启用推迟'); await win.locator('.hit', { hasText: '原定7月3日的启用推迟' }).first().click()
    await card('原定7月3日的启用推迟')
    await win.locator('.bhead .spill.plan', { hasText: '计划' }).waitFor()
    if (!(await win.locator('.bsec', { hasText: '状态与依据' }).innerText()).includes('实现状态：计划')) throw new Error('事件卡的“状态与依据”没有写出实现状态')
    // a denied claim on the entity card: struck through, listed before unlabelled claims; a cancelled one keeps its words
    // readable (they say “取消” themselves); the reader names the line it was opened from, with the state
    await win.locator('#bq').fill('东湖馆'); await win.locator('.hit', { hasText: '1号馆' }).first().click()
    await card('1号馆')
    const denied = win.locator('.bsheet .ln.denied', { hasText: '有儿童在东湖馆游泳后' })
    await denied.locator('.spill.bad', { hasText: '被否认' }).waitFor()
    const strike = (l: typeof denied) => l.locator('.ln-x').evaluate(e => (globalThis as unknown as { getComputedStyle(x: unknown): { textDecorationLine: string } }).getComputedStyle(e).textDecorationLine)
    if ((await strike(denied)) !== 'line-through') throw new Error('被否认的说法没有划线')
    const cancelled = win.locator('.bsheet .ln.negated', { hasText: '已预约的成人课程全部取消' })
    await cancelled.locator('.spill', { hasText: '已取消' }).waitFor()
    if ((await strike(cancelled)) === 'line-through') throw new Error('已取消的说法被划线（原文本身写着“取消”，划线会读反）')
    await denied.locator('.evchip').first().click(); await win.locator('#rdBody .hl-target').waitFor()
    const ctx = await win.locator('.rd-ctx').innerText()
    if (!ctx.includes('被否认') || !ctx.includes('有儿童在东湖馆游泳后')) throw new Error('阅读栏没有注明所属行及其状态：' + ctx)
    await win.waitForTimeout(900)
    const s = await shot(win, 'sample21-entity')
    // the claim's own card: the basis quotes the original words
    await denied.locator('.ln-x').click()
    await win.locator('.bhead .spill.bad', { hasText: '被否认' }).waitFor()
    if (!(await win.locator('.bsec', { hasText: '状态与依据' }).innerText()).includes('该说法不属实')) throw new Error('说法卡的依据没有引用原文')
    await shot(win, 'sample21-statement')
    // graph: planned events have a dashed outline, and the legend says so
    await win.locator('.rail .st', { hasText: '图谱' }).click()
    await win.locator('.gn').first().waitFor()
    await win.getByRole('button', { name: '时间轴' }).click()
    await win.waitForTimeout(1800)
    if (!(await win.locator('.gn.event.st-plan:not(.gone)').count())) throw new Error('时间轴中没有虚线框的计划事件')
    if (!(await win.locator('.glegend').innerText()).includes('虚线框')) throw new Error('图例没有说明虚线框')
    await shot(win, 'sample21-graph')
    if ((await readdir(join(DATA, 'projects'))).length !== 3) throw new Error('项目数不对')
    if ((await digest(SAMPLE21)) !== before) throw new Error('来源图谱被改动')
    return s
  })

  await step('开发样例（概览层）：检索首页的各部分入口、部分卡片、条目原文、出处与对应卡片、合计为空的原因', async () => {
    const digest = async (p: string) => createHash('sha256').update(await readFile(p)).digest('hex')
    const before = await digest(SAMPLE_OV)
    await stubDialog(app, [SAMPLE_OV])
    await win.locator('.brand').click()
    await win.getByRole('button', { name: /打开开发样例图谱/ }).click()
    await win.locator('.toast', { hasText: '已只读打开' }).waitFor({ timeout: 30000 })
    await checkSampleLabels(win, SAMPLE_OV)
    await checkSampleExport(win, SAMPLE_OV)
    await win.locator('.rail .st', { hasText: '检索' }).click()
    const tiles = win.locator('.ovtile')
    await tiles.first().waitFor()
    const ov = JSON.parse(await readFile(SAMPLE_OV, 'utf8')).overview as Record<string, unknown>
    if ((await tiles.count()) !== Object.keys(ov).length - 1) throw new Error(`概览层入口应有 ${Object.keys(ov).length - 1} 个，实际 ${await tiles.count()} 个`)
    await win.locator('.bsec', { hasText: '概览层' }).first().scrollIntoViewIfNeeded()
    const s = await shot(win, 'overview-tiles')
    await tiles.filter({ hasText: '时间线' }).click()
    await card('时间线')
    const row = win.locator('.ovr').first()
    await row.locator('.ovr-raw').click()
    await row.locator('.ovr-text').waitFor()
    await row.locator('.evchip').first().click(); await win.locator('#rdBody .hl-target').waitFor()
    await win.waitForTimeout(800)
    await shot(win, 'overview-timeline')
    const title = (await row.locator('.ln-x').innerText()).trim()
    if (!(await row.locator('button.rtag').count())) throw new Error('时间线条目没有可点开的明细编号')
    await row.locator('.ln-x').click()
    await card(title)
    await win.locator('.bbar .icon-btn').first().click()
    await card('时间线')
    await win.locator('.bbar .icon-btn').first().click()
    await tiles.filter({ hasText: '合计' }).click()
    // the reason is the builder's own text (0.7.6 and 0.7.17 word it differently), shown as written
    const why = String(JSON.parse(readFileSync(SAMPLE_OV, 'utf8')).overview.aggregates.unavailable_reason)
    if (!(await win.locator('.callout', { hasText: why }).count())) throw new Error('合计部分没有说明为什么为空')
    if ((await digest(SAMPLE_OV)) !== before) throw new Error('来源图谱被改动')
    return s
  })

  // 0.3.2: the folded reading guide, the state-label legend (opened from a label, the 检索 bar or the graph legend),
  // and the new screens in dark with a contrast check
  const toLanding = async () => { for (let k = 0; k < 40 && !(await win.locator('.kpis').count()); k++) { const b = win.locator('.bbar .icon-btn').first(); if (await b.isDisabled()) break; await b.click(); await win.waitForTimeout(80) } await win.locator('.kpis').waitFor() }
  const reopen = async (p: string) => {
    await stubDialog(app, [p]); await win.locator('.brand').click()
    await win.getByRole('button', { name: /打开开发样例图谱/ }).click()
    await win.locator('.toast', { hasText: /已只读打开|已经打开过/ }).last().waitFor({ timeout: 30000 })
    await win.locator('.rail .st', { hasText: '检索' }).click()
  }
  type Box = { x: number; y: number; width: number; height: number } | null
  const overlaps = (a: Box, b: Box) => !!a && !!b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

  await step('检索首页：读图说明默认折叠成一行，可展开、收起', async () => {
    await toLanding()
    const guide = win.locator('.guide')
    if (!(await guide.count())) throw new Error('这份图谱没有读图说明（应为 SAMPLE_OV 的 dev-02）')
    if (await win.locator('.guide.open').count()) throw new Error('读图说明没有默认折叠')
    if ((await guide.locator('p').count()) !== 1) throw new Error('折叠时应只显示第一段')
    const box = await guide.boundingBox()
    if (!box || box.height > 60) throw new Error(`折叠后仍有 ${box?.height} px 高`)
    const s = await shot(win, 'landing-guide-folded')
    await guide.locator('.guide-more').click()
    if ((await guide.locator('p').count()) < 5) throw new Error('展开后段落不全')
    await win.locator('.guide-fold').click()
    if (await win.locator('.guide.open').count()) throw new Error('标题旁的“收起”没有折叠')
    return s
  })

  await step('状态标签说明：点标签在其旁打开并定位（不遮挡该标签），Esc 只关说明；标签说明按钮与图谱图例也能打开', async () => {
    await reopen(SAMPLE21)
    await win.locator('#bq').fill('东湖馆'); await win.locator('.hit', { hasText: '1号馆' }).first().click(); await card('1号馆')
    const denied = win.locator('.bsheet .ln.denied', { hasText: '有儿童在东湖馆游泳后' })
    await denied.locator('.evchip').first().click(); await win.locator('#rdBody .hl-target').waitFor()
    const pill = denied.locator('.spill.bad', { hasText: '被否认' })
    await pill.click()
    const pop = win.locator('.lgd-pop'); await pop.waitFor()
    if (!(await pop.locator('.lgd-on').innerText()).includes('被否认')) throw new Error('说明没有定位到“被否认”')
    const text = await pop.innerText()
    for (const w of ['计划', '否定句', '未标明', '被否认', '划线']) if (!text.includes(w)) throw new Error('说明缺少：' + w)
    const g = JSON.parse(await readFile(SAMPLE21, 'utf8')), nDenied = [...g.events, ...(g.statements ?? []), ...(g.records ?? [])].filter((x: { veracity?: string }) => x.veracity === 'denied').length
    if (!(await pop.locator('.lgd-k.lgd-on').innerText()).includes(`${nDenied} 处`)) throw new Error(`“被否认”应为 ${nDenied} 处`)
    if (overlaps(await pop.boundingBox(), await pill.boundingBox())) throw new Error('说明遮住了被点的标签')
    await win.waitForTimeout(300)
    const s = await shot(win, 'legend-from-label')
    await win.keyboard.press('Escape'); await pop.waitFor({ state: 'detached' })
    if (!(await win.locator('.reader .rd-h').count())) throw new Error('Esc 把阅读栏也关了')
    await win.getByRole('button', { name: '标签说明' }).click(); await pop.waitFor()
    await win.locator('.brail-f').click(); await pop.waitFor({ state: 'detached' }) // a click elsewhere closes it
    await win.locator('.rail .st', { hasText: '图谱' }).click(); await win.locator('.gn').first().waitFor()
    await win.getByRole('button', { name: '时间轴' }).click(); await win.waitForTimeout(1500)
    await win.locator('.glegend-btn').click(); await pop.waitFor()
    await win.keyboard.press('Escape'); await pop.waitFor({ state: 'detached' })
    return s
  })

  await step('深色主题：状态标签、标签说明、概览层、阅读栏与图谱检查器（截图；标签与说明的文字对比度不低于 4.5，其余文字不低于 3）', async () => {
    await win.evaluate('globalThis.__name = globalThis.__name || (f => f)')
    type Low = { text: string; cls: string; ratio: number }
    const low: Low[] = [], bad: string[] = []
    const audit = async (root: string, where: string) => {
      for (const x of await win.evaluate(CONTRAST, { root, min: 4.5 }) as Low[]) {
        if (/\b(bid|dir|fb)\b/.test(x.cls)) continue // reader block ids, arrows and format badges: marks, not reading text
        if (x.ratio < 3 || /spill|lgd/.test(x.cls) || root === '.lgd-pop') bad.push(`${where} ${x.cls}「${x.text}」${x.ratio}`); else low.push(x)
      }
    }
    await setDark(win, true)
    const shots: string[] = []
    try {
      // dev-03: a planned event in the graph's inspector, then the entity card with labels and the reader
      if (await win.locator('.lgd-pop').count()) await win.keyboard.press('Escape')
      await reopen(SAMPLE21)
      await win.locator('.rail .st', { hasText: '图谱' }).click(); await win.locator('.gn').first().waitFor()
      await win.getByRole('button', { name: '时间轴' }).click(); await win.waitForTimeout(1500)
      const plan = win.locator('.gn.event.st-plan:not(.gone)').first()
      await plan.click(); await win.locator('.insp.on .spill').first().waitFor(); await win.waitForTimeout(700)
      shots.push(await shot(win, 'dark-graph-inspector')); await audit('.insp', '图谱检查器'); await audit('.glegend', '图谱图例')
      await win.locator('.insp-x').click()
      await win.locator('.rail .st', { hasText: '检索' }).click()
      await win.locator('#bq').fill('东湖馆'); await win.locator('.hit', { hasText: '1号馆' }).first().click(); await card('1号馆')
      const denied = win.locator('.bsheet .ln.denied').first()
      await denied.locator('.evchip').first().click(); await win.locator('#rdBody .hl-target').waitFor(); await win.waitForTimeout(900)
      shots.push(await shot(win, 'dark-labels-reader')); await audit('.bsheet', '实体卡'); await audit('.reader', '阅读栏')
      await denied.locator('.spill').first().click(); await win.locator('.lgd-pop').waitFor(); await win.waitForTimeout(300)
      shots.push(await shot(win, 'dark-legend')); await audit('.lgd-pop', '标签说明')
      await win.keyboard.press('Escape')
      // dev-02: the landing with the overview tiles, then an overview section with the reader
      await reopen(SAMPLE_OV); await toLanding()
      await win.locator('.ovtile').first().waitFor(); await win.waitForTimeout(400)
      shots.push(await shot(win, 'dark-landing')); await audit('.bsheet', '检索首页')
      await win.locator('.ovtile', { hasText: '时间线' }).click(); await card('时间线')
      await win.locator('.ovr .evchip').first().click(); await win.locator('#rdBody .hl-target, #rdBody .callout').first().waitFor(); await win.waitForTimeout(900)
      shots.push(await shot(win, 'dark-overview-section')); await audit('.bsheet', '概览层部分'); await audit('.reader', '阅读栏')
    } finally { await setDark(win, false) }
    if (bad.length) throw new Error('深色下对比度不足：' + bad.slice(0, 6).join('；'))
    const note = low.length ? `另有 ${low.length} 处次要文字对比度在 3 到 4.5 之间（最低 ${Math.min(...low.map(x => x.ratio))}）` : ''
    results.push({ step: '  深色截图', ok: true, note: [shots.join('、'), note].filter(Boolean).join('；') })
    return shots[0]
  })

  // 0.3.4: graph size panel and evidence notebook, on the 2.1 sample with an overview (dev-02, open from the steps above)
  await step('图谱体积：状态栏粗估 token，面板各部分与证据元数据与 size_report 算法一致，可与另一份图谱对照、复制为 Markdown，Esc 关闭', async () => {
    const want = measureGraph(await readFile(SAMPLE_OV, 'utf8'), (await stat(SAMPLE_OV)).size)
    await win.locator('.rail .st', { hasText: '图谱' }).click()
    const sb = win.locator('.sb-size'); await sb.waitFor()
    if (!(await sb.innerText()).includes(`${(want.compact.tokens / 10000).toFixed(1)} 万 token`)) throw new Error('状态栏：' + await sb.innerText())
    await sb.click(); await win.locator('.sz-t').first().waitFor()
    const hero = await win.locator('.sz-fig').innerText()
    if (!hero.includes((want.compact.tokens / 10000).toFixed(1))) throw new Error('面板：' + hero)
    const rows = await win.locator('.sz-t').first().locator('tbody tr').count()
    if (rows !== want.sections.length) throw new Error(`各部分 ${rows} 行，图谱有 ${want.sections.length} 个部分`)
    const meta = ((want.evidence!.metadata / want.compact.chars) * 100).toFixed(1) + '%'
    if (!(await win.locator('.sz-split').innerText()).includes(meta)) throw new Error('证据元数据应为 ' + meta)
    const s = await shot(win, 'size-panel')
    await stubDialog(app, [SAMPLE21])
    await win.getByRole('button', { name: /与另一份图谱对照/ }).click()
    await win.locator('.sz-base').waitFor()
    if (!(await win.locator('.sz-t').first().locator('.sz-d').count())) throw new Error('对照后没有差值')
    type Page = { copied: string; navigator: { clipboard: { writeText(t: string): Promise<void> } } }
    await win.evaluate(() => { const w = globalThis as unknown as Page; w.copied = ''; w.navigator.clipboard.writeText = async (t: string) => { w.copied = t } })
    await win.getByRole('button', { name: '复制为 Markdown' }).click()
    const md = await win.evaluate(() => (globalThis as unknown as Page).copied)
    if (!md.startsWith('# 图谱体积报告') || !md.includes(`| 粗估token数 | ${want.compact.tokens.toLocaleString('en')}（原 `) || !md.includes('对照：')) throw new Error('Markdown 报告不对：' + md.slice(0, 160))
    await win.keyboard.press('Escape'); await win.locator('.sz-pop').waitFor({ state: 'detached' })
    return s
  })

  await step('证据笔记：在卡片上记入一行和一条关系（带出处），写笔记、导出 Markdown、取出一条；重新打开项目后仍在', async () => {
    await win.locator('.rail .st', { hasText: '检索' }).click()
    await win.locator('.brail .hit').first().click(); await win.locator('.bsheet .ln').first().waitFor()
    const title = await win.locator('.bhead-t').innerText(), pname = (await win.locator('.proj-sw').innerText()).trim()
    const ln = win.locator('.bsheet .ln').first(); await ln.hover(); await ln.locator('.pin').click()
    const rel = win.locator('.bsheet .rel').first(); await rel.hover(); await rel.locator('.pin').click()
    if ((await win.locator('.bsheet .pin.on').count()) !== 2) throw new Error('卡片上应有 2 个已记入的书签')
    await win.locator('.nb-btn').click(); await win.locator('.nb').waitFor()
    if ((await win.locator('.nb-item').count()) !== 2) throw new Error('笔记中应有 2 条')
    await win.locator('.nb-note').first().fill('人工核对：与原文一致'); await win.locator('.nb-h').click()
    const s = await shot(win, 'notebook')
    const out = join(OUT, '证据笔记 含空格.md')
    await app.evaluate(({ dialog }, f) => { (dialog as any).showSaveDialog = async () => ({ canceled: false, filePath: f }) }, out)
    await win.getByRole('button', { name: /导出 Markdown/ }).click()
    await win.locator('.toast', { hasText: '已导出 2 条笔记' }).waitFor()
    const md = await readFile(out, 'utf8')
    for (const x of ['# 证据笔记 · ', `## 1. ${title}`, '**笔记：** 人工核对：与原文一致', '出处：', '不代表事实已经核实']) if (!md.includes(x)) throw new Error('导出的 Markdown 缺少：' + x)
    if (!md.includes('- 外部图谱（只读）：') || /未验收的候选图谱/.test(md)) throw new Error('笔记导出的来源标记不正确')
    if (!/- `[^`]+` \S.+ · .+/.test(md)) throw new Error('导出的出处没有文件与位置')
    await win.locator('.nb-item').nth(1).getByRole('button', { name: '从笔记中取出' }).click()
    await win.keyboard.press('Escape'); await win.locator('.nb').waitFor({ state: 'detached' })
    if ((await win.locator('.bsheet .pin.on').count()) !== 1) throw new Error('取出后卡片上应剩 1 个书签')
    const proj = (await readdir(join(DATA, 'projects'))).find(d => existsSync(join(DATA, 'projects', d, 'notebook.json')))
    if (!proj || JSON.parse(await readFile(join(DATA, 'projects', proj, 'notebook.json'), 'utf8')).pins.length !== 1) throw new Error('项目中的 notebook.json 没有更新')
    await win.locator('.brand').click(); await win.locator('.pcard-w .pcard').first().waitFor()
    await win.locator('.pcard-w').filter({ has: win.locator('.pcard .n').getByText(pname, { exact: true }) }).locator('.pcard').click()
    await win.locator('.sb-item', { hasText: '笔记 1' }).waitFor()
    return s
  })

  await step('首页：删除一个项目（只删选中的；Esc 取消；确认后移到回收站，检查中改为移到证据目录）', async () => {
    // The app moves a deleted project to the system Recycle Bin (shell.trashItem). Here it goes into the
    // evidence folder instead, so the check never fills the user's Recycle Bin. A second, throwaway project
    // is deleted; the main one stays (graph:shots and browse:shots reuse it).
    const trash = join(OUT, '回收站（检查用）')
    await app.evaluate(({ shell }, dest) => {
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs'), path = process.getBuiltinModule('node:path') as typeof import('node:path')
      ;(shell as unknown as { trashItem(p: string): Promise<void> }).trashItem = async (p: string) => { fs.mkdirSync(dest, { recursive: true }); fs.renameSync(p, path.join(dest, path.basename(p))) }
    }, trash)
    await stubDialog(app, [files[0]])
    await win.locator('.brand').click()
    await win.getByRole('button', { name: /选择文件/ }).first().click()
    await win.locator('#pjName').fill('删除测试 含空格')
    await win.getByRole('button', { name: '创建项目' }).click()
    await win.getByRole('heading', { name: '材料' }).waitFor()
    await win.locator('.brand').click()
    const card = win.locator('.pcard-w', { hasText: '删除测试 含空格' }), keep = win.locator('.pcard-w', { hasText: '公开 dev-02（开发验证）' })
    await keep.waitFor()
    const n0 = (await readdir(join(DATA, 'projects'))).length
    await card.hover(); await card.locator('.pcard-del').click()
    await card.locator('.pcard-ask').waitFor()
    await win.keyboard.press('Escape')
    await card.locator('.pcard-ask').waitFor({ state: 'detached' })
    await card.hover(); await card.locator('.pcard-del').click()
    await card.getByRole('button', { name: '取消' }).waitFor()
    const s = await shot(win, 'home-delete-confirm')
    await card.getByRole('button', { name: /移到回收站/ }).click()
    await win.locator('.toast', { hasText: '移到回收站' }).waitFor()
    await card.waitFor({ state: 'detached' })
    await keep.waitFor()
    const left = await readdir(join(DATA, 'projects'))
    if (left.length !== n0 - 1) throw new Error(`应剩 ${n0 - 1} 个项目，实际 ${left.length} 个`)
    const moved = await readdir(trash)
    if (moved.length !== 1 || JSON.parse(await readFile(join(trash, moved[0], 'project.json'), 'utf8')).name !== '删除测试 含空格') throw new Error('移走的不是选中的项目')
    if (!(await readFile(join(DATA, 'logs', 'app-log.jsonl'), 'utf8')).includes('"project.delete"')) throw new Error('应用日志中没有删除记录')
    return s
  })

  await app.close()
  const ok = results.every(r => r.ok) && errors.length === 0
  await writeFile(join(OUT, 'report.json'), JSON.stringify({ ok, at: new Date().toISOString(), target: EXE ?? 'development build', data: DATA, results, errors }, null, 2), 'utf8')
  console.log(`\n${ok ? '全部通过' : '有未通过项'}（界面错误 ${errors.length} 条）：${OUT}`)
  if (errors.length) console.log(errors.slice(0, 5).join('\n'))
  process.exitCode = ok ? 0 : 1
}
main()
