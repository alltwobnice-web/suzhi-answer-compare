// Render the 溯知 mark with Electron at several sizes and pack the PNGs into build/icon.ico.
// Run with: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const svg = s => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#16203a"/><path d="M6.5 16.5 11.5 8.5" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" opacity=".55" fill="none"/><path d="M11.5 8.5 17.5 14" stroke="#ffd84d" stroke-width="2.2" stroke-linecap="round" fill="none"/><circle cx="6.5" cy="16.5" r="2.3" fill="#ffffff"/><circle cx="11.5" cy="8.5" r="2.3" fill="#ffffff"/><circle cx="17.5" cy="14" r="2.7" fill="#ffd84d"/></svg>`

app.whenReady().then(async () => { try {
  const out = path.join(__dirname, '..', 'build')
  fs.mkdirSync(out, { recursive: true })
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
  const pngs = []
  const w = new BrowserWindow({ width: 256, height: 256, show: false, frame: false, transparent: true, useContentSize: true })
  await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<html><body style="margin:0;background:transparent;overflow:hidden">${svg(256)}</body></html>`))
  await new Promise(r => setTimeout(r, 400))
  const big = await w.webContents.capturePage({ x: 0, y: 0, width: 256, height: 256 })
  w.destroy()
  if (big.isEmpty()) throw new Error('capturePage returned an empty image')
  for (const s of sizes) pngs.push({ s, buf: (s === 256 ? big.resize({ width: 256, height: 256 }) : big.resize({ width: s, height: s, quality: 'best' })).toPNG() })
  // ICO container with PNG-compressed entries (supported since Windows Vista).
  const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4)
  const entries = [], datas = []
  let offset = 6 + 16 * pngs.length
  for (const { s, buf } of pngs) {
    const e = Buffer.alloc(16)
    e.writeUInt8(s >= 256 ? 0 : s, 0); e.writeUInt8(s >= 256 ? 0 : s, 1); e.writeUInt8(0, 2); e.writeUInt8(0, 3)
    e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(buf.length, 8); e.writeUInt32LE(offset, 12)
    entries.push(e); datas.push(buf); offset += buf.length
  }
  fs.writeFileSync(path.join(out, 'icon.ico'), Buffer.concat([head, ...entries, ...datas]))
  fs.writeFileSync(path.join(out, 'icon.png'), pngs[pngs.length - 1].buf)
  console.log(`icon.ico: ${pngs.length} sizes (${sizes.join(', ')})`)
  app.quit()
  } catch (e) { console.error('icon failed:', e); app.exit(1) }
})
