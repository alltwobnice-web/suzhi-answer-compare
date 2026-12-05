// suzhi://<project>/<run>/<path> serves files from inside a project's run directory only
// (vision tiles, source images, reading views). Anything that resolves outside is refused.
import { net, protocol } from 'electron'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: 'suzhi', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])
}

const ALLOWED = /\.(png|jpe?g|gif|bmp|webp|tiff?|svg|json|md|txt)$/i

export function handleScheme(projectsRoot: string): void {
  const root = resolve(projectsRoot) + sep
  protocol.handle('suzhi', async req => {
    try {
      const u = new URL(req.url)
      const parts = [u.hostname, ...u.pathname.split('/').filter(Boolean)].map(decodeURIComponent)
      if (parts.length < 3 || parts.some(p => p === '..' || p.includes('\\') || p.includes(':'))) return new Response('bad path', { status: 400 })
      const [project, run, ...rest] = parts
      const file = resolve(root, project, 'runs', run, ...rest)
      if (!file.startsWith(root) || !ALLOWED.test(file)) return new Response('forbidden', { status: 403 })
      return net.fetch(pathToFileURL(file).toString())
    } catch {
      return new Response('not found', { status: 404 })
    }
  })
}
