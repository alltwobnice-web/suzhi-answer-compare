// Write the app's backend lock from a sealed skill ZIP (6f): the versions read from the package itself, the ZIP's
// SHA-256, every file's SHA-256, and where the release is recorded (its seal or freeze manifest and the acceptance
// record, each with a SHA-256). Sources are only read. The lock goes where --out says (under 竞赛计划/), and its
// SHA-256 is printed for src/shared/pins.ts (backendLockFile, backendLockSha256), which setup:backend and the app trust.
//   node scripts/make-backend-lock.mjs --zip <sealed zip> --label <ws2|B1> --freeze <manifest> --record <record> --out <lock.json> [--purpose <text>]
// Paths are relative to the competition folder (the parent of kg-studio).
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { REPO_ROOT, sha256, sha256File, listFiles, unzip, fail } from './lib.mjs'

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith('--') ? [...a, [x.slice(2), all[i + 1]]] : a), []))
for (const k of ['zip', 'label', 'freeze', 'record', 'out']) if (!args[k]) fail(`缺少 --${k}`)
const abs = rel => join(REPO_ROOT, ...rel.split('/'))
for (const k of ['zip', 'freeze', 'record']) if (!existsSync(abs(args[k]))) fail(`找不到 ${args[k]}`)

const staging = await mkdtemp(join(tmpdir(), 'suzhi-lock-'))
try {
  unzip(abs(args.zip), staging)
  const read = async f => (await readFile(join(staging, ...f.split('/')), 'utf8'))
  const pick = (text, name) => text.match(new RegExp(`^${name}\\s*=\\s*"([^"]+)"`, 'm'))?.[1] ?? fail(`包中没有 ${name}`)
  const kg = await read('scripts/kg/__init__.py'), hkg = await read('scripts/hkg/common.py')
  const versions = { parser: pick(hkg, 'PARSER_VERSION'), ir: pick(hkg, 'IR_VERSION'), builder: pick(kg, 'BUILDER_VERSION'), graph_schema: pick(kg, 'GRAPH_SCHEMA_VERSION') }
  const files = await listFiles(staging)
  const skill_files = {}
  for (const f of files) skill_files[f] = await sha256File(join(staging, ...f.split('/')))
  const lock = {
    schema: 'kg-studio-backend-lock/1',
    label: args.label,
    purpose: args.purpose ?? `Backend built into the app: ${args.label}`,
    versions,
    freeze_path: args.freeze, freeze_sha256: await sha256File(abs(args.freeze)),
    record_path: args.record, record_sha256: await sha256File(abs(args.record)),
    zip_path: args.zip, zip_sha256: await sha256File(abs(args.zip)),
    skill_files,
    platform_installation: 'not changed by the app'
  }
  const bytes = Buffer.from(JSON.stringify(lock, null, 2) + '\n', 'utf8')
  await writeFile(abs(args.out), bytes)
  console.log(`已写出 ${args.out}`)
  console.log(`  builder ${versions.builder} · parser ${versions.parser} · IR ${versions.ir} · ${versions.graph_schema} · ${files.length} 个文件`)
  console.log(`  ZIP ${lock.zip_sha256}`)
  console.log(`  锁定清单 SHA-256 ${sha256(bytes)}（写入 src/shared/pins.ts 的 backendLockSha256）`)
} finally { await rm(staging, { recursive: true, force: true }) }
