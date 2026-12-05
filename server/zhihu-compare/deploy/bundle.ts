import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

const service = resolve(import.meta.dirname, '..')
const root = resolve(service, '../..')
const output = join(service, 'dist-deploy')
const work = join(service, '.dist-deploy.tmp')
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')

export function checkFile(name: string, text: string) {
  // Path components and filename suffixes for development data, including nested src directories.
  if (/(?:^|[./_-])(?:tests?|spec|eval|fixtures?|logs?)(?=[./_-]|$)|(?:^|\/)(?:\.|cache\/)/i.test(name)) {
    throw new Error('部署清单含非运行时文件：' + name)
  }
  const assignment = /\b(?:ZHIHU_ACCESS_SECRET|LLM_API_KEY)\b["']?[ \t]*[:=][ \t]*(?:["'`][^"'`\r\n]+["'`]|[^\s"'`#,;}]+)/
  const keyFormat = /(?:sk-|AKI[AD]|AIza)[\w-]{16,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|-----BEGIN [^-]*PRIVATE KEY-----/
  // For slash-delimited strings, distinguish ordinary URL paths from mixed-case base64.
  const opaque = (text.match(/[\w+/=-]{32,}/g) ?? []).some(s => /\w[\w-]{31,}/.test(s) || /[A-Z]/.test(s) && /[a-z]/.test(s))
  if (assignment.test(text) || keyFormat.test(text) || opaque) throw new Error('部署文件疑含凭证：' + name)
}

function bundle() {
  const rev = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const files = new Map<string, string | Buffer>([
    ['Dockerfile', readFileSync(join(import.meta.dirname, 'Dockerfile'))],
    ['部署说明.md', readFileSync(join(import.meta.dirname, '部署说明.md'))],
    ['package.json', '{"private":true,"type":"module","engines":{"node":">=24"}}\n'],
    ['VERSION', `zhihu-compare/S4a+${rev} ${new Date().toISOString()}\n`],
    ['src/shared/compare.ts', readFileSync(join(root, 'src/shared/compare.ts'))],
  ])
  for (const entry of readdirSync(join(service, 'src'), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.ts')) continue
    const path = join(entry.parentPath, entry.name)
    files.set(relative(root, path).split(sep).join('/'), readFileSync(path))
  }

  // A fresh, exclusive staging directory keeps stale files out of repeated or concurrent builds.
  mkdirSync(work)
  const stage = join(work, 'dist-deploy')
  const archive = stage + '.zip'
  try {
    const manifest: string[] = []
    for (const name of [...files.keys()].sort()) {
      const bytes = files.get(name)!
      checkFile(name, bytes.toString())
      const path = join(stage, name)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, bytes)
      manifest.push(sha256(bytes) + '  ' + name)
    }
    // Windows' own bsdtar by absolute path: in Git Bash a bare tar.exe resolves to GNU tar, which cannot write zip
    const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    execFileSync(tar, ['-a', '-c', '-f', archive, '--options', 'zip:hdrcharset=UTF-8', '-C', stage, '.'])
    const zipHash = sha256(readFileSync(archive))
    rmSync(output + '.zip', { force: true })
    rmSync(output, { recursive: true, force: true })
    renameSync(stage, output)
    renameSync(archive, output + '.zip')
    console.log([...manifest, zipHash + '  dist-deploy.zip'].join('\n'))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.main) bundle()
