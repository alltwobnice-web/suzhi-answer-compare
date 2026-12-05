// Download the pinned Windows embeddable CPython, check it against the SHA-256 published on
// python.org, extract it to resources/python/ and record per-file hashes in resources/python.lock.json.
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { APP_ROOT, RESOURCES, sha256, sha256File, listFiles, unzip, fail } from './lib.mjs'

const pin = JSON.parse(await readFile(join(APP_ROOT, 'scripts', 'python.pin.json'), 'utf8'))
const cacheDir = join(APP_ROOT, 'node_modules', '.cache', 'suzhi')
const zipPath = join(cacheDir, `python-${pin.version}-embed-amd64.zip`)
const target = join(RESOURCES, 'python')

await mkdir(cacheDir, { recursive: true })
let data = existsSync(zipPath) ? await readFile(zipPath) : null
if (!data || sha256(data) !== pin.sha256) {
  console.log(`下载 ${pin.url}`)
  const res = await fetch(pin.url)
  if (!res.ok) fail(`下载失败：HTTP ${res.status}`)
  data = Buffer.from(await res.arrayBuffer())
  await writeFile(zipPath, data)
}
const got = sha256(data)
if (got !== pin.sha256) fail(`SHA-256 不一致\n  期望 ${pin.sha256}\n  实际 ${got}`)
console.log(`SHA-256 与 python.org 公布值一致：${got}`)

await rm(target, { recursive: true, force: true })
await mkdir(target, { recursive: true })
unzip(zipPath, target)

const exe = join(target, 'python.exe')
const version = execFileSync(exe, ['-I', '-c', 'import sys;print(sys.version.split()[0])'], { encoding: 'utf8' }).trim()
if (version !== pin.version) fail(`解出的 python.exe 版本是 ${version}，不是 ${pin.version}`)

const files = {}
for (const f of await listFiles(target)) files[f] = await sha256File(join(target, f))
const lock = { schema: 'suzhi-python-lock/1', version: pin.version, url: pin.url, zip_sha256: pin.sha256, sha256_source: pin.sha256_source, files }
await writeFile(join(RESOURCES, 'python.lock.json'), JSON.stringify(lock, null, 2) + '\n', 'utf8')
console.log(`已解出 Python ${version}：${Object.keys(files).length} 个文件，清单写入 resources/python.lock.json`)
