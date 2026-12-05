// Shared helpers for the setup scripts (plain Node, no dependencies).
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join, dirname, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

export const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const REPO_ROOT = join(APP_ROOT, '..')
export const RESOURCES = join(APP_ROOT, 'resources')

export const sha256 = buf => createHash('sha256').update(buf).digest('hex')
export const sha256File = async p => sha256(await readFile(p))

/** Every file under dir, as forward-slash paths relative to dir, sorted. */
export async function listFiles(dir) {
  const out = []
  const walk = async d => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.isFile()) out.push(relative(dir, p).split(sep).join('/'))
    }
  }
  await walk(dir)
  return out.sort()
}

/** Extract a zip with Windows' bundled bsdtar (C:\Windows\System32\tar.exe, Windows 10 1803+). */
export function unzip(zipPath, destDir) {
  const tar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  execFileSync(tar, ['-xf', zipPath, '-C', destDir], { stdio: 'inherit' })
}

export function fail(msg) {
  console.error('\n失败：' + msg)
  process.exit(1)
}
