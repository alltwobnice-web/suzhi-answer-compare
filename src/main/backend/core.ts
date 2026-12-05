// Backend runner and integrity checks. No Electron imports, so scripts/m0-check.ts can use it too.
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { spawn, execFile } from 'node:child_process'
import { join, relative, sep } from 'node:path'
import { PINS } from '../../shared/pins'
import type { FileCheck, IntegrityReport, PythonInfo, RunResult, Tool, ToolProbe } from '../../shared/types'

export interface Layout {
  resources: string
  backendDir: string
  pythonDir: string
  pythonExe: string
  backendLock: string
  pythonLock: string
}

export function layout(resources: string): Layout {
  const pythonDir = join(resources, 'python')
  return {
    resources,
    backendDir: join(resources, 'backend', PINS.backendVersion),
    pythonDir,
    pythonExe: join(pythonDir, 'python.exe'),
    backendLock: join(resources, 'backend.lock.json'),
    pythonLock: join(resources, 'python.lock.json')
  }
}

// query_graph.py stays in the backend package (the lock checks every file) but the app never runs it: 0.2.0 replaced
// asking with the 检索 page, and its probe went with the backend switch (6f).
export const SCRIPTS: Record<Tool, string> = { parse: 'parse_materials.py', build: 'build_graph.py' }

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.isFile()) out.push(relative(dir, p).split(sep).join('/'))
    }
  }
  try { await walk(dir) } catch { /* missing directory: every expected file is reported missing */ }
  return out
}

async function checkFiles(dir: string, expected: Record<string, string>): Promise<FileCheck> {
  const names = Object.keys(expected).sort()
  const res: FileCheck = { total: names.length, ok: 0, missing: [], mismatched: [], extra: [] }
  await Promise.all(names.map(async f => {
    try {
      if (sha(await readFile(join(dir, ...f.split('/')))) === expected[f]) res.ok++
      else res.mismatched.push(f)
    } catch { res.missing.push(f) }
  }))
  const present = await listFiles(dir)
  res.extra = present.filter(f => !(f in expected) && !f.includes('__pycache__/'))
  res.missing.sort(); res.mismatched.sort()
  return res
}

async function readLock(path: string, pinned: string): Promise<{ ok: boolean; sha: string; data: any }> {
  try {
    const bytes = await readFile(path)
    const h = sha(bytes)
    return { ok: h === pinned, sha: h, data: h === pinned ? JSON.parse(bytes.toString('utf8')) : null }
  } catch { return { ok: false, sha: '', data: null } }
}

/** Layered check: pinned lock hash -> every file listed in the lock. Extra files are reported, not fatal. */
export async function verify(l: Layout): Promise<IntegrityReport> {
  const t0 = performance.now(), errors: string[] = []
  const bl = await readLock(l.backendLock, PINS.backendLockSha256)
  const pl = await readLock(l.pythonLock, PINS.pythonLockSha256)
  if (!bl.sha) errors.push('缺少后端锁定清单 backend.lock.json')
  else if (!bl.ok) errors.push('后端锁定清单与应用内置的哈希不一致，可能被修改')
  if (!pl.sha) errors.push('缺少 Python 清单 python.lock.json')
  else if (!pl.ok) errors.push('Python 清单与应用内置的哈希不一致，可能被修改')
  const empty: FileCheck = { total: 0, ok: 0, missing: [], mismatched: [], extra: [] }
  const backend = bl.ok ? await checkFiles(l.backendDir, bl.data.skill_files) : empty
  const python = pl.ok ? await checkFiles(l.pythonDir, pl.data.files) : empty
  if (backend.missing.length) errors.push(`后端缺少 ${backend.missing.length} 个文件`)
  if (backend.mismatched.length) errors.push(`后端有 ${backend.mismatched.length} 个文件被修改`)
  if (python.missing.length) errors.push(`内置 Python 缺少 ${python.missing.length} 个文件`)
  if (python.mismatched.length) errors.push(`内置 Python 有 ${python.mismatched.length} 个文件被修改`)
  return {
    ok: errors.length === 0,
    checkedAt: new Date().toISOString(),
    ms: Math.round(performance.now() - t0),
    errors,
    backend: { ...backend, lockOk: bl.ok, lockSha256: bl.sha, version: bl.ok ? bl.data.versions.builder : '' },
    python: { ...python, lockOk: pl.ok, lockSha256: pl.sha, version: pl.ok ? pl.data.version : '' }
  }
}

/** Environment for the backend: UTF-8 everywhere, no bytecode written into resources. */
export function pythonEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^PYTHON/i.test(k)) env[k] = v
  // PYTHONUNBUFFERED: stdout is a pipe here, so Python would hold the parser's per-file lines until it exits and the
  // progress would jump from 0 to all at the end (seen on set A, 10-06)
  return { ...env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONUNBUFFERED: '1' }
}

function killTree(pid: number | undefined): void {
  if (!pid) return
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => undefined)
  else { try { process.kill(pid, 'SIGKILL') } catch { /* already gone */ } }
}

export interface RunOptions {
  cwd: string
  onLine?: (stream: 'stdout' | 'stderr', line: string) => void
  signal?: AbortSignal
  timeoutMs?: number
  onSpawn?: (pid: number | undefined) => void
}

/** Run one backend CLI with the embedded interpreter. Arguments go straight to the process (no shell). */
export function runTool(l: Layout, tool: Tool, args: string[], opt: RunOptions): Promise<RunResult> {
  const t0 = performance.now()
  const script = join(l.backendDir, 'scripts', SCRIPTS[tool])
  return new Promise(resolve => {
    const out = { stdout: '', stderr: '' }
    let cancelled = false, timedOut = false, done = false, timer: NodeJS.Timeout | undefined
    const child = spawn(l.pythonExe, ['-B', '-X', 'utf8', script, ...args], { cwd: opt.cwd, env: pythonEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    opt.onSpawn?.(child.pid)
    for (const stream of ['stdout', 'stderr'] as const) {
      const dec = new TextDecoder('utf-8')
      let buf = ''
      child[stream].on('data', (chunk: Buffer) => {
        const text = dec.decode(chunk, { stream: true })
        out[stream] += text
        buf += text
        let i: number
        while ((i = buf.indexOf('\n')) >= 0) { opt.onLine?.(stream, buf.slice(0, i).replace(/\r$/, '')); buf = buf.slice(i + 1) }
      })
      child[stream].on('end', () => { if (buf) opt.onLine?.(stream, buf) })
    }
    const finish = (code: number | null, error?: string) => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      opt.signal?.removeEventListener('abort', onAbort)
      resolve({ tool, args, cwd: opt.cwd, code, ms: Math.round(performance.now() - t0), stdout: out.stdout, stderr: out.stderr, cancelled, timedOut, error })
    }
    const onAbort = () => { cancelled = true; killTree(child.pid) }
    if (opt.signal) { if (opt.signal.aborted) onAbort(); else opt.signal.addEventListener('abort', onAbort) }
    if (opt.timeoutMs) timer = setTimeout(() => { timedOut = true; killTree(child.pid) }, opt.timeoutMs)
    child.on('error', e => finish(null, e.message))
    child.on('close', code => finish(code))
  })
}

export async function pythonInfo(l: Layout): Promise<PythonInfo> {
  return new Promise(resolve => {
    const code = 'import sys,json;print(json.dumps({"version":sys.version.split()[0],"executable":sys.executable,"isolated":bool(sys.flags.isolated or not any("site-packages" in p for p in sys.path))}))'
    execFile(l.pythonExe, ['-B', '-c', code], { env: pythonEnv(), windowsHide: true, timeout: 20000 }, (err, stdout) => {
      if (err) return resolve({ ok: false, error: err.message })
      try { const j = JSON.parse(stdout); resolve({ ok: j.version === PINS.pythonVersion, ...j }) } catch { resolve({ ok: false, error: '无法读取 Python 版本输出' }) }
    })
  })
}

/** Start each CLI once with a harmless flag to prove the interpreter and scripts load. */
export async function probeTools(l: Layout, cwd: string): Promise<ToolProbe[]> {
  const expect: Record<Tool, [string[], (s: string) => boolean]> = {
    parse: [['--version'], s => s.includes('hkg parser ' + PINS.parserVersion)],
    build: [['--version'], s => s.includes('hkg-graph ' + PINS.backendVersion)]
  }
  const res: ToolProbe[] = []
  for (const tool of ['parse', 'build'] as Tool[]) {
    const r = await runTool(l, tool, expect[tool][0], { cwd, timeoutMs: 30000 })
    const output = (r.stdout + r.stderr).trim()
    res.push({ tool, script: SCRIPTS[tool], ok: r.code === 0 && expect[tool][1](output), output: output.split('\n')[0], ms: r.ms })
  }
  return res
}
