// Build the Windows x64 package: built app (out/) in app.asar, frozen backend + embedded Python +
// lock files in resources/, user README, optional public sample, then a zip and a delivery manifest
// with the SHA-256 of every file. Run `npm run build` first (npm run package does both).
import { packager } from '@electron/packager'
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { APP_ROOT, REPO_ROOT, RESOURCES, sha256File, fail } from './lib.mjs'

const pkg = JSON.parse(await readFile(join(APP_ROOT, 'package.json'), 'utf8'))
const electronVersion = JSON.parse(await readFile(join(APP_ROOT, 'node_modules', 'electron', 'package.json'), 'utf8')).version
const withSample = !process.argv.includes('--no-sample')
const NAME = `Suzhi-${pkg.version}-win-x64`
const DIST = join(APP_ROOT, 'dist'), TARGET = join(DIST, NAME)

for (const p of ['backend.lock.json', 'python.lock.json', 'backend', 'python']) if (!existsSync(join(RESOURCES, p))) fail(`缺少 resources/${p}，先运行 npm run setup`)
if (!existsSync(join(APP_ROOT, 'out', 'main', 'index.js'))) fail('缺少 out/，先运行 npm run build')
if (!existsSync(join(APP_ROOT, 'build', 'icon.ico'))) fail('缺少 build/icon.ico，先运行 npx electron scripts/make-icon.cjs')

await rm(TARGET, { recursive: true, force: true })
const [built] = await packager({
  dir: APP_ROOT, out: DIST, overwrite: true, platform: 'win32', arch: 'x64',
  electronVersion, electronZipDir: join(APP_ROOT, 'node_modules', '.cache', 'suzhi'),
  name: 'Suzhi', executableName: 'Suzhi', appVersion: pkg.version, buildVersion: pkg.version,
  icon: join(APP_ROOT, 'build', 'icon.ico'), asar: true, prune: false,
  ignore: p => !(p === '' || p === '/package.json' || p === '/out' || p.startsWith('/out/')),
  extraResource: ['backend', 'python', 'backend.lock.json', 'python.lock.json'].map(p => join(RESOURCES, p)),
  win32metadata: { CompanyName: '溯知', FileDescription: '溯知 · 知乎回答对照与可追溯知识图谱', ProductName: '溯知', InternalName: 'Suzhi', OriginalFilename: 'Suzhi.exe' },
  appCopyright: '溯知 · 知乎黑客松 S3 参赛作品'
})
await rm(TARGET, { recursive: true, force: true })
await cp(built, TARGET, { recursive: true })
await rm(built, { recursive: true, force: true })

// The interface is Chinese; Chromium only needs its own strings for zh-CN (and en-US as fallback).
for (const f of await readdir(join(TARGET, 'locales'))) if (!['zh-CN.pak', 'en-US.pak'].includes(f)) await rm(join(TARGET, 'locales', f))
await cp(join(APP_ROOT, 'build', 'README.user.md'), join(TARGET, 'README.md'))
// The home page's 试用示例 builds a project from these files (src/main/index.ts DEMO: a development build reads the same sources).
if (withSample) {
  const s = join(TARGET, 'samples', 'dev-02')
  await mkdir(join(s, 'vision-result'), { recursive: true })
  await cp(join(REPO_ROOT, 'task2-skill', 'evaluation', 'dev-02', 'input'), join(s, 'materials'), { recursive: true })
  await cp(join(REPO_ROOT, 'task2-skill', 'out', 'teleagent-dev02-0612-fresh-prep-01', 'parsed', 'vision', 'D02', 'D02.vision.json'), join(s, 'vision-result', 'D02.vision.json'))
  await writeFile(join(s, 'README.md'), '# 公开示例：dev-02\n\n`materials/` 是公开开发包 dev-02 的 6 份材料（合成资料，虚构业务），可用来走一遍完整流程。\n\n`vision-result/D02.vision.json` 是 TeleAgent 平台此前对其中网络图的看图结果，用于演示“导入视觉结果”；应用会原样复制并由解析器校验，不是应用自动识别的结果。\n\n这里不包含任何题目答案。\n', 'utf8')
}

// Delivery manifest: every file with its SHA-256 (the manifest itself is written next to the folder).
const files = []
const walk = async d => { for (const e of await readdir(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) await walk(p); else files.push(p) } }
await walk(TARGET)
const entries = []
for (const f of files.sort()) entries.push({ path: relative(TARGET, f).split(sep).join('/'), bytes: (await stat(f)).size, sha256: await sha256File(f) })
const lock = JSON.parse(await readFile(join(RESOURCES, 'backend.lock.json'), 'utf8'))
const manifest = { schema: 'suzhi-delivery/1', name: NAME, app: { name: '溯知', version: pkg.version, electron: electronVersion }, backend: lock.versions, backendLockSha256: await sha256File(join(RESOURCES, 'backend.lock.json')), pythonLockSha256: await sha256File(join(RESOURCES, 'python.lock.json')), includesSample: withSample, builtAt: new Date().toISOString(), files: entries.length, bytes: entries.reduce((n, e) => n + e.bytes, 0), entries }
await writeFile(join(DIST, `${NAME}.manifest.json`), JSON.stringify(manifest, null, 2) + '\n', 'utf8')

// Zip with UTF-8 names (PowerShell 7 Compress-Archive writes the UTF-8 flag).
const zip = join(DIST, `${NAME}.zip`)
await rm(zip, { force: true })
execFileSync('pwsh', ['-NoProfile', '-Command', `Compress-Archive -LiteralPath '${TARGET.replace(/'/g, "''")}' -DestinationPath '${zip.replace(/'/g, "''")}' -CompressionLevel Optimal`], { stdio: 'inherit' })
const zipSha = await sha256File(zip)
await writeFile(join(DIST, `${NAME}.zip.sha256`), `${zipSha}  ${NAME}.zip\n`, 'utf8')
console.log(`打包完成：${TARGET}\n  文件 ${entries.length} 个，${(manifest.bytes / 1048576).toFixed(1)} MB\n  压缩包 ${zip}（${((await stat(zip)).size / 1048576).toFixed(1)} MB）\n  SHA-256 ${zipSha}`)
