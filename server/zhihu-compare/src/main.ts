import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { loadLocalEnv, readConfig } from './config.ts'
import { addressHeaders, clientIp, createService } from './service.ts'

loadLocalEnv()
const config = readConfig(process.env)
if (config.cacheDir) await mkdir(config.cacheDir, { recursive: true })
const handle = createService(config, fetch, console.log)
createServer(async (req, res) => {
  const reply = await handle({
    method: req.method ?? '', path: req.url ?? '', body: req.iterator({ destroyOnReturn: false }),
    ip: clientIp(req.headers, config.proxyHeader, req.socket.remoteAddress ?? ''),
    socketIp: req.socket.remoteAddress ?? '', addresses: addressHeaders(req.headers),
  })
  res.writeHead(reply.status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(reply.body))
  req.resume()
}).listen(config.port, () => console.log(JSON.stringify({
  event: 'startup', service: config.version, promptVersion: config.promptVersion, port: config.port, caps: config.caps, dailyGlmCap: config.glmCap,
  configured: { zhida: Boolean(config.secret), glm: Boolean(config.glm) },
})))
