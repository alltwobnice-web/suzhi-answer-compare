import { app, BrowserWindow, crashReporter, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { layout, verify, pythonInfo, probeTools } from './backend/core'
import { AppLog } from './log'
import { PINS } from '../shared/pins'
import { registerScheme, handleScheme } from './files'
import { registerProjectIpc } from './ipc-projects'
import { registerCompareIpc } from './compare'
import { ProjectStore } from './store/projects'
import type { AppInfo, IntegrityReport, ToolProbe } from '../shared/types'

// SUZHI_DATA_DIR lets automated checks use a throwaway data folder instead of the user's projects. Chromium's own
// profile (and with it the single-instance lock) then lives there too, so a check neither meets the user's open
// window nor another check, and starts from default settings; two launches on the same folder still allow one.
const DATA = process.env.SUZHI_DATA_DIR || join(process.env.LOCALAPPDATA || app.getPath('appData'), 'Suzhi')
if (process.env.SUZHI_DATA_DIR) app.setPath('userData', join(DATA, 'profile'))
if (!app.requestSingleInstanceLock()) app.exit(0)
app.setAppUserModelId('cn.suzhi.app')
registerScheme()

const RESOURCES = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
const PATHS = { resources: RESOURCES, data: DATA, logs: join(DATA, 'logs'), runs: join(DATA, 'projects') }
// Crash dumps stay on this computer, next to the logs (<data>/crashes); nothing is uploaded.
app.setPath('crashDumps', join(DATA, 'crashes'))
crashReporter.start({ uploadToServer: false })
const L = layout(RESOURCES)
// The public dev-02 sample behind the home page's 试用示例. scripts/package.mjs copies it next to Suzhi.exe
// (samples/dev-02/materials and vision-result); a development build reads the files package.mjs copies from.
const DEMO = app.isPackaged
  ? { materials: join(dirname(process.execPath), 'samples', 'dev-02', 'materials'), vision: join(dirname(process.execPath), 'samples', 'dev-02', 'vision-result') }
  : { materials: join(app.getAppPath(), '..', 'task2-skill', 'evaluation', 'dev-02', 'input'), vision: join(app.getAppPath(), '..', 'task2-skill', 'out', 'teleagent-dev02-0612-fresh-prep-01', 'parsed', 'vision', 'D02') }
const log = new AppLog(PATHS.logs)
const selfTestArg = process.argv.find(a => a.startsWith('--self-test'))
process.on('uncaughtException', e => { void log.write('main.error', { message: e.message, stack: e.stack }) })
process.on('unhandledRejection', e => { void log.write('main.error', { message: String((e as Error)?.message ?? e) }) })

let win: BrowserWindow | null = null
let integrity: IntegrityReport | null = null
/** Set when the window was reloaded after its page process died; reported once to the reloaded page. */
let recovered = false, lastReload = 0

const CHROME = {
  light: { color: '#eceef2', symbolColor: '#465063', bg: '#f3f4f7' },
  dark: { color: '#0a0c11', symbolColor: '#adb4c3', bg: '#0e1016' }
}
const chrome = () => CHROME[nativeTheme.shouldUseDarkColors ? 'dark' : 'light']

async function checkIntegrity(): Promise<IntegrityReport> {
  integrity = await verify(L)
  await log.write('integrity', { ok: integrity.ok, ms: integrity.ms, errors: integrity.errors, backend: `${integrity.backend.ok}/${integrity.backend.total}`, python: `${integrity.python.ok}/${integrity.python.total}` })
  return integrity
}

function createWindow(): BrowserWindow {
  const c = chrome()
  const w = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1180, minHeight: 720,
    show: false, title: '溯知', backgroundColor: c.bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: c.color, symbolColor: c.symbolColor, height: 48 },
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false }
  })
  w.once('ready-to-show', () => (selfTestArg ? w.showInactive() : w.show()))
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', e => e.preventDefault())
  // A page process that dies leaves a blank window: log why, reload once, and let the page say so.
  // Dying again within a minute is only logged, so a page that keeps crashing cannot loop.
  w.webContents.on('render-process-gone', (_e, d) => {
    void log.write('renderer.gone', { reason: d.reason, exitCode: d.exitCode, dumps: app.getPath('crashDumps') })
    if (d.reason === 'clean-exit' || w.isDestroyed() || Date.now() - lastReload < 60000) return
    lastReload = Date.now(); recovered = true
    w.webContents.reload()
  })
  if (process.env.ELECTRON_RENDERER_URL) w.loadURL(process.env.ELECTRON_RENDERER_URL)
  else w.loadFile(join(__dirname, '../renderer/index.html'))
  return w
}

const fromOurWindow = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => !!win && e.sender === win.webContents

function registerIpc(): void {
  const info = (): AppInfo => { const r = recovered; recovered = false; return { appVersion: app.getVersion(), electron: process.versions.electron, packaged: app.isPackaged, selfTest: !!selfTestArg, paths: PATHS, recovered: r } }
  ipcMain.handle('app:info', e => (fromOurWindow(e) ? info() : null))
  ipcMain.handle('diag:integrity', e => (fromOurWindow(e) ? checkIntegrity() : null))
  ipcMain.handle('diag:python', async e => {
    if (!fromOurWindow(e)) return null
    if (!integrity?.ok) return { ok: false, error: '后端核验未通过，已拒绝启动内置 Python' }
    const r = await pythonInfo(L)
    await log.write('python', { ...r })
    return r
  })
  ipcMain.handle('diag:tools', async e => {
    if (!fromOurWindow(e)) return null
    if (!integrity?.ok) return (['parse', 'build'] as const).map(tool => ({ tool, script: '', ok: false, output: '后端核验未通过，已拒绝运行', ms: 0 })) as ToolProbe[]
    const cwd = join(PATHS.data, 'tmp')
    await mkdir(cwd, { recursive: true })
    const r = await probeTools(L, cwd)
    await log.write('tools.probe', { results: r.map(p => ({ tool: p.tool, ok: p.ok, ms: p.ms, output: p.output })) })
    return r
  })
  ipcMain.handle('app:setTheme', (e, mode: 'system' | 'light' | 'dark') => {
    if (!fromOurWindow(e) || !['system', 'light', 'dark'].includes(mode)) return
    nativeTheme.themeSource = mode
    const c = chrome()
    win?.setTitleBarOverlay({ color: c.color, symbolColor: c.symbolColor, height: 48 })
    win?.setBackgroundColor(c.bg)
  })
  ipcMain.handle('app:openLogs', async e => { if (fromOurWindow(e)) { await mkdir(PATHS.logs, { recursive: true }); await shell.openPath(PATHS.logs) } })
  ipcMain.handle('app:pickFiles', async e => {
    if (!fromOurWindow(e) || !win) return []
    const r = await dialog.showOpenDialog(win, { title: '选择材料', properties: ['openFile', 'multiSelections'], filters: [{ name: '支持的材料', extensions: ['pdf', 'docx', 'docm', 'xlsx', 'xlsm', 'pptx', 'pptm', 'png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'tif', 'tiff', 'csv', 'txt', 'md'] }] })
    return r.canceled ? [] : r.filePaths
  })
  ipcMain.on('selftest:done', (e, summary: unknown) => { if (fromOurWindow(e) && selfTestArg) finishSelfTest(summary) })
}

/* --self-test[=dir]: open the real window, let the renderer run its diagnostics, capture it, exit. */
async function finishSelfTest(summary: unknown): Promise<void> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dir = selfTestArg!.includes('=') ? selfTestArg!.split('=')[1] : join(app.isPackaged ? PATHS.logs : join(app.getAppPath(), 'verification'), `selftest-${stamp}`)
  await mkdir(dir, { recursive: true })
  await new Promise(r => setTimeout(r, 900))
  const img = await win!.webContents.capturePage()
  await writeFile(join(dir, 'window.png'), img.toPNG())
  const ok = !!integrity?.ok && !!(summary as { ok?: boolean })?.ok
  await writeFile(join(dir, 'selftest.json'), JSON.stringify({ ok, at: new Date().toISOString(), app: app.getVersion(), electron: process.versions.electron, pins: PINS, paths: PATHS, integrity, renderer: summary }, null, 2), 'utf8')
  await log.write('selftest', { ok, dir })
  console.log(`SELFTEST ${ok ? 'PASS' : 'FAIL'} ${dir}`)
  app.exit(ok ? 0 : 1)
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } })
app.on('window-all-closed', () => app.quit())

app.whenReady().then(async () => {
  await log.write('app.start', { version: app.getVersion(), electron: process.versions.electron, packaged: app.isPackaged, resources: RESOURCES, selfTest: !!selfTestArg })
  registerIpc()
  registerCompareIpc(DATA, fromOurWindow)
  handleScheme(PATHS.runs)
  const abortJobs = registerProjectIpc({ store: new ProjectStore(PATHS.runs), layout: L, log, ready: () => !!integrity?.ok, owner: () => win, demo: DEMO })
  app.on('before-quit', () => { abortJobs(); void log.write('app.quit', {}) })
  await checkIntegrity()
  win = createWindow()
  win.on('closed', () => { win = null })
  if (selfTestArg) setTimeout(() => { console.log('SELFTEST TIMEOUT'); app.exit(2) }, 90000)
})
