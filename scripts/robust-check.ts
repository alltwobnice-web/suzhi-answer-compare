// Robustness checks on the packaged app (M3). The delivery zip is extracted into a folder whose path
// has Chinese characters and spaces; each scenario uses its own copy of the package and its own data
// folder. Scenarios run one at a time (the app allows a single instance).
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import { appendFile, cp, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { spawn, execFileSync, execSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { PINS } from '../src/shared/pins'

const APP = join(__dirname, '..')
const REPO = join(APP, '..')
const pkg = JSON.parse(require('node:fs').readFileSync(join(APP, 'package.json'), 'utf8'))
const NAME = `Suzhi-${pkg.version}-win-x64`
const ZIP = join(APP, 'dist', `${NAME}.zip`)
const MAT = join(REPO, 'task2-skill', 'evaluation', 'dev-02', 'input')
const HEAVY = join(REPO, 'TeleAgent.pdf') // 84 MB platform manual, used only to make a parse slow enough to interrupt
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const OUT = join(APP, 'verification', `robust-${stamp}`)
const INSTALL = join(OUT, '安装位置 含空格')
const results: { id: string; title: string; ok: boolean; note?: string; shot?: string }[] = []
let base = ''

const open: { app: ElectronApplication; pid?: number }[] = []
async function closeAll() {
  for (const { app, pid } of open.splice(0)) {
    await app.close().catch(() => undefined)
    try { if (pid) execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' }) } catch { /* already gone */ }
  }
}
async function run(id: string, title: string, fn: () => Promise<string | void>) {
  process.stdout.write(`${id} ${title} … `)
  try { const s = await fn(); results.push({ id, title, ok: true, shot: s || undefined }); console.log('通过') }
  catch (e) { results.push({ id, title, ok: false, note: String((e as Error).message).split('\n')[0] }); console.log('未通过：' + String((e as Error).message).split('\n')[0]) }
  finally { await closeAll() } // a failed scenario must not leave its window open: the app is single-instance
}
async function launch(exe: string, data: string): Promise<{ app: ElectronApplication; win: Page }> {
  await mkdir(data, { recursive: true })
  const app = await electron.launch({ executablePath: exe, args: [], env: { ...process.env, SUZHI_DATA_DIR: data } as Record<string, string> })
  open.push({ app, pid: app.process().pid })
  const win = await app.firstWindow(); await win.waitForSelector('.tb'); return { app, win }
}
async function stub(app: ElectronApplication, paths: string[]) {
  await app.evaluate(({ dialog }, p) => { (dialog as any).showOpenDialog = async () => ({ canceled: false, filePaths: p }) }, paths)
}
async function shot(win: Page, name: string) { await win.waitForTimeout(500); await win.screenshot({ path: join(OUT, `${name}.png`) }); return `${name}.png` }
async function copyOf(name: string) { const d = join(OUT, '副本', name); await cp(base, d, { recursive: true }); return join(d, 'Suzhi.exe') }
async function newProject(app: ElectronApplication, win: Page, files: string[], name: string) {
  await stub(app, files)
  await win.locator('.brand').click() // the app may have opened another page (e.g. 系统检查 after a failed check)
  await win.getByText('让每一步推理').waitFor()
  await win.getByRole('button', { name: /选择文件/ }).first().click()
  await win.locator('#pjName').fill(name)
  await win.getByRole('button', { name: '创建项目' }).click()
  await win.getByRole('heading', { name: '材料' }).waitFor()
}
const pythonProcs = () => { try { return execSync(`powershell -NoProfile -Command "(Get-Process python -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*robust-${stamp}*' }).Count"`, { encoding: 'utf8' }).trim() || '0' } catch { return '?' } }

async function main() {
  await mkdir(INSTALL, { recursive: true })
  console.log(`证据目录：${OUT}`)

  await run('R0', '解压交付压缩包到中文空格路径，逐文件核对交付清单', async () => {
    execFileSync('pwsh', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${ZIP}' -DestinationPath '${INSTALL.replace(/'/g, "''")}'`], { stdio: 'inherit' })
    base = join(INSTALL, NAME)
    const man = JSON.parse(await readFile(join(APP, 'dist', `${NAME}.manifest.json`), 'utf8'))
    let bad = 0
    for (const e of man.entries as { path: string; sha256: string }[]) if (createHash('sha256').update(await readFile(join(base, ...e.path.split('/')))).digest('hex') !== e.sha256) bad++
    if (bad) throw new Error(`${bad} 个文件与交付清单不一致`)
  })

  await run('R1', '后端文件被修改：拒绝运行并说明原因', async () => {
    const exe = await copyOf('后端被修改')
    await appendFile(join(exe, '..', 'resources', 'backend', PINS.backendVersion, 'scripts', 'kg', 'query.py'), '\n# tampered\n')
    const { app, win } = await launch(exe, join(OUT, '数据', 'R1'))
    await win.locator('.sb-bad').waitFor(); await win.locator('.errs li', { hasText: '被修改' }).first().waitFor()
    const s = await shot(win, 'R1-tampered-system')
    await newProject(app, win, [join(MAT, (await readdir(MAT))[0])], '核验失败测试')
    await win.locator('.vnote.bad').waitFor()
    if (await win.getByRole('button', { name: '开始解析' }).isEnabled()) throw new Error('核验失败时仍可开始解析')
    await shot(win, 'R1-tampered-locked'); await app.close(); return s
  })

  await run('R2', '内置 Python 缺失：拒绝运行并说明原因', async () => {
    const exe = await copyOf('缺少Python')
    await rename(join(exe, '..', 'resources', 'python', 'python.exe'), join(exe, '..', 'resources', 'python', 'python.exe.removed'))
    const { app, win } = await launch(exe, join(OUT, '数据', 'R2'))
    await win.locator('.sb-bad').waitFor(); await win.locator('.errs li', { hasText: 'Python' }).first().waitFor()
    const s = await shot(win, 'R2-no-python'); await app.close(); return s
  })

  await run('R3', '重复启动：第二个进程立即退出，已打开的窗口保持可用', async () => {
    const { app, win } = await launch(join(base, 'Suzhi.exe'), join(OUT, '数据', 'R3'))
    const t0 = Date.now()
    const code = await new Promise<number | null>(res => { const p = spawn(join(base, 'Suzhi.exe'), [], { env: { ...process.env, SUZHI_DATA_DIR: join(OUT, '数据', 'R3') } }); const t = setTimeout(() => { p.kill(); res(-1) }, 15000); p.on('exit', c => { clearTimeout(t); res(c) }) })
    if (code !== 0) throw new Error(`第二个进程没有正常退出（${code}）`)
    await win.locator('.tb').waitFor()
    await app.close(); return `第二个进程 ${Date.now() - t0} ms 内退出`
  })

  await run('R4', '坏文件：只有该文件失败并显示原因，其余照常解析', async () => {
    // Two kinds of bad input: random bytes (not a zip: the parser skips it with a reason) and a real zip
    // without Word's main part (a structurally broken .docx: the parser marks it failed and says why).
    const dir = join(OUT, '测试材料'); await mkdir(join(dir, 'zip内容'), { recursive: true })
    const junk = join(dir, '随机字节.docx'); await writeFile(junk, randomBytes(4096))
    await writeFile(join(dir, 'zip内容', '[Content_Types].xml'), '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
    execFileSync('pwsh', ['-NoProfile', '-Command', `Compress-Archive -Path '${join(dir, 'zip内容', '*').replace(/'/g, "''")}' -DestinationPath '${join(dir, 'broken.zip').replace(/'/g, "''")}' -Force`])
    const broken = join(dir, '结构损坏.docx'); await rename(join(dir, 'broken.zip'), broken)
    const bad = [junk, broken]
    const { app, win } = await launch(join(base, 'Suzhi.exe'), join(OUT, '数据', 'R4'))
    await newProject(app, win, [...(await readdir(MAT)).map(f => join(MAT, f)), ...bad], '坏文件测试')
    await win.getByRole('button', { name: '开始解析' }).click()
    await win.locator('.toast', { hasText: '图谱已' }).waitFor({ timeout: 90000 })
    await win.locator('.frow', { hasText: '随机字节.docx' }).locator('.pill.none', { hasText: '已跳过' }).waitFor()
    await win.locator('.rvg', { hasText: '随机字节.docx' }).waitFor() // the skip reason is listed under 需复核项
    await win.locator('.frow', { hasText: '结构损坏.docx' }).locator('.pill.bad').waitFor()
    await win.locator('.frow-h', { hasText: '结构损坏.docx' }).click()
    await win.locator('.fd-rv > div.bad').first().waitFor()
    const ok = await win.locator('.frow .pill.ok').count()
    if (ok < 5) throw new Error(`其余文件只有 ${ok} 个解析成功`)
    const s = await shot(win, 'R4-bad-file'); await app.close(); return s
  })

  await run('R5', '解析中途取消：进程结束，未完成的运行被标出，可以重新解析', async () => {
    const { app, win } = await launch(join(base, 'Suzhi.exe'), join(OUT, '数据', 'R5'))
    await newProject(app, win, [...(await readdir(MAT)).map(f => join(MAT, f)), HEAVY], '取消测试')
    await win.getByRole('button', { name: '开始解析' }).click()
    await win.locator('.sb-task').waitFor(); await win.waitForTimeout(900)
    await win.locator('.phead').getByRole('button', { name: '取消' }).click()
    await win.locator('.toast', { hasText: '已取消' }).waitFor({ timeout: 20000 })
    await win.locator('.vnote.warn', { hasText: '没有完成' }).waitFor()
    await win.waitForTimeout(1500)
    const left = pythonProcs()
    if (left !== '0') throw new Error(`取消后仍有 ${left} 个 Python 进程`)
    const s = await shot(win, 'R5-cancelled'); await app.close(); return s
  })

  await run('R6', '解析时强制结束应用后重新打开：未完成的运行被标出，重新解析后恢复', async () => {
    const data = join(OUT, '数据', 'R6')
    let { app, win } = await launch(join(base, 'Suzhi.exe'), data)
    await newProject(app, win, [...(await readdir(MAT)).map(f => join(MAT, f)), HEAVY], '强制结束测试')
    await win.getByRole('button', { name: '开始解析' }).click()
    await win.locator('.sb-task').waitFor(); await win.waitForTimeout(900)
    execSync(`taskkill /PID ${app.process().pid} /T /F`, { stdio: 'ignore' })
    await new Promise(r => setTimeout(r, 1500))
    ;({ app, win } = await launch(join(base, 'Suzhi.exe'), data))
    await win.locator('.pcard', { hasText: '强制结束测试' }).click()
    await win.locator('.vnote.warn', { hasText: '没有完成' }).waitFor()
    const s = await shot(win, 'R6-reopened')
    await win.locator('.phead').getByRole('button', { name: /重新解析|开始解析/ }).click()
    await win.locator('.toast', { hasText: '图谱已' }).waitFor({ timeout: 180000 })
    if (await win.locator('.vnote.warn', { hasText: '没有完成' }).count()) throw new Error('重新解析后仍显示未完成')
    await shot(win, 'R6-recovered'); await app.close(); return s
  })

  await run('R7', '界面进程意外退出：记下原因，自动重新载入一次并提示', async () => {
    // The Playwright page dies with the renderer; the checks go through the main process instead.
    const data = join(OUT, '数据', 'R7')
    const { app } = await launch(join(base, 'Suzhi.exe'), data)
    const page = (js: string) => app.evaluate(({ BrowserWindow }, code) => { const w = BrowserWindow.getAllWindows()[0]; return w.webContents.isCrashed() || w.webContents.isLoading() ? null : w.webContents.executeJavaScript(code) }, js).catch(() => null)
    // The home page is waited for through the main process too, then left to settle: a Playwright page call still in
    // flight when the renderer dies (e.g. a locator releasing its handles) gets a "Target crashed" reply that
    // Playwright asserts on and ends this script with, whatever the app does (seen with 0.3.2's fresh profiles).
    for (let i = 0; i < 50 && !(await page(`document.body.innerText.includes('让每一步推理')`)); i++) await new Promise(r => setTimeout(r, 200))
    await new Promise(r => setTimeout(r, 500))
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer() })
    let toast = ''
    for (let i = 0; i < 60 && !toast.includes('意外退出'); i++) { await new Promise(r => setTimeout(r, 200)); toast = String((await page(`document.querySelector('.toast')?.textContent ?? ''`)) ?? '') }
    if (!toast.includes('意外退出')) throw new Error('重新载入后没有出现提示')
    if (!(await page(`!!document.querySelector('.tb') && document.body.innerText.includes('让每一步推理')`))) throw new Error('重新载入后首页没有显示')
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
    await writeFile(join(OUT, 'R7-reloaded.png'), Buffer.from(png, 'base64'))
    const gone = (await readFile(join(data, 'logs', 'app-log.jsonl'), 'utf8')).split('\n').filter(l => l.includes('"renderer.gone"'))
    if (gone.length !== 1) throw new Error(`应用日志中 renderer.gone 有 ${gone.length} 条`)
    await app.close(); return `R7-reloaded.png · ${JSON.parse(gone[0]).reason}`
  })

  const ok = results.every(r => r.ok)
  await writeFile(join(OUT, 'report.json'), JSON.stringify({ ok, at: new Date().toISOString(), package: NAME, install: base, results }, null, 2), 'utf8')
  console.log(`\n${ok ? '全部通过' : '有未通过项'}：${OUT}`)
  process.exitCode = ok ? 0 : 1
}
main()
