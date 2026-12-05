// Place the pinned backend into resources/backend/<builder version>, unchanged.
// Chain of trust: the lock's SHA-256 pinned in src/shared/pins.ts (backendLockFile, backendLockSha256; the lock is
// written by scripts/make-backend-lock.mjs) -> the ZIP's SHA-256 -> every file's SHA-256. resources/backend is
// emptied first, so a package never carries a previous backend. Sources are only read; nothing under task2-skill/
// or 竞赛计划/ is written.
import { mkdir, readFile, rm, rename, writeFile, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { APP_ROOT, REPO_ROOT, RESOURCES, sha256, sha256File, listFiles, unzip, fail } from './lib.mjs'

const pins = await readFile(join(APP_ROOT, 'src', 'shared', 'pins.ts'), 'utf8')
const pin = name => pins.match(new RegExp(`${name}:\\s*'([^']+)'`))?.[1] ?? fail(`pins.ts 中没有 ${name}`)
const LOCK_FILE = pin('backendLockFile'), LOCK_SHA256 = pin('backendLockSha256')

const lockBytes = await readFile(join(REPO_ROOT, ...LOCK_FILE.split('/')))
if (sha256(lockBytes) !== LOCK_SHA256) fail(`锁定清单哈希不符：${sha256(lockBytes)}（应用固定为 ${LOCK_SHA256}）`)
const lock = JSON.parse(lockBytes.toString('utf8'))
const version = lock.versions.builder
if (version !== pin('backendVersion')) fail(`锁定清单的 builder ${version} 与 pins.ts 的 backendVersion 不一致`)
console.log(`锁定清单一致：${LOCK_FILE} · builder ${version} · parser ${lock.versions.parser} · ${lock.versions.graph_schema}`)

const zipPath = join(REPO_ROOT, ...lock.zip_path.split('/'))
const zipSha = await sha256File(zipPath)
if (zipSha !== lock.zip_sha256) fail(`导入包哈希不符：${zipSha}`)
console.log(`导入包一致：${zipSha}`)

const staging = await mkdtemp(join(tmpdir(), 'suzhi-backend-'))
unzip(zipPath, staging)
const expected = Object.keys(lock.skill_files).sort()
const actual = await listFiles(staging)
const missing = expected.filter(f => !actual.includes(f)), extra = actual.filter(f => !expected.includes(f))
if (missing.length || extra.length) fail(`文件列表不符\n  缺少：${missing.join(', ') || '无'}\n  多出：${extra.join(', ') || '无'}`)
for (const f of expected) {
  const h = await sha256File(join(staging, f))
  if (h !== lock.skill_files[f]) fail(`${f} 哈希不符：${h}`)
}
console.log(`${expected.length} 个文件逐一比对一致`)

const target = join(RESOURCES, 'backend', version)
await rm(join(RESOURCES, 'backend'), { recursive: true, force: true })
await mkdir(join(RESOURCES, 'backend'), { recursive: true })
await rename(staging, target).catch(async () => { // rename fails across drives: copy instead
  const { cp } = await import('node:fs/promises')
  await cp(staging, target, { recursive: true })
  await rm(staging, { recursive: true, force: true })
})
await writeFile(join(RESOURCES, 'backend.lock.json'), lockBytes) // byte-identical copy
console.log(`已放入 ${join('resources', 'backend', version)}（resources/backend 已先清空），锁定清单原样复制为 resources/backend.lock.json`)
