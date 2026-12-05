// Graph screenshots for design work: open a copy of an existing project (from a UI check run) in the
// development build and capture the graph page in its main states. Read-only on the source data.
// Usage: npm run build && npx tsx scripts/graph-shots.ts [source data dir]
import { _electron as electron, type Page } from 'playwright-core'
import { cp, mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const APP = join(__dirname, '..')
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const OUT = join(APP, 'verification', `graph-${stamp}`)

async function main() {
  const vdir = join(APP, 'verification')
  const src = process.argv[2] ?? join(vdir, (await readdir(vdir)).filter(d => d.startsWith('ui-pkg-')).sort().pop()!, 'data', "用户数据 含空格 $'’")
  const data = join(OUT, 'data')
  await mkdir(OUT, { recursive: true }); await cp(src, data, { recursive: true })
  const app = await electron.launch({ args: [APP], cwd: APP, env: { ...process.env, SUZHI_DATA_DIR: data } as Record<string, string> })
  const errors: string[] = []
  try {
    const win = await app.firstWindow()
    win.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    win.on('pageerror', e => errors.push(e.message))
    await win.waitForSelector('.tb')
    let n = 0
    const shot = async (name: string, wait = 900) => { await win.waitForTimeout(wait); await win.screenshot({ path: join(OUT, `${String(++n).padStart(2, '0')}-${name}.png`) }); console.log(name) }
    const node = (w: Page, label: string) => w.locator('.gn', { hasText: label }).first()

    await win.locator('.pcard', { hasText: '公开 dev-02（开发验证）' }).first().click() // not a development sample
    await shot('opened', 2000)
    await win.locator('.rail .st', { hasText: '图谱' }).click()
    await win.locator('.gn').first().waitFor({ state: 'attached' }).catch(async e => { await shot('failed', 0); throw e })
    await shot('net', 1400)
    await node(win, '北仓B2冷库').hover(); await shot('net-hover')
    await win.mouse.move(5, 300)
    await win.locator('.gchip', { hasText: '事件' }).click(); await shot('net-events', 1600)
    const hub = await node(win, '北仓B2冷库').boundingBox()
    if (hub) { await win.mouse.move(hub.x - 120, hub.y + hub.height / 2); for (let i = 0; i < 3; i++) { await win.mouse.wheel(0, -260); await win.waitForTimeout(120) } await shot('net-events-zoom', 1200); await win.keyboard.press('f') }
    await node(win, '北仓B2冷库').hover(); await shot('net-events-hover')
    await win.mouse.move(5, 300)
    await node(win, '东城线').click(); await shot('net-select')
    await win.locator('.insp-x').click()
    await win.getByRole('button', { name: '时间轴' }).click(); await shot('time', 1800)
    await node(win, '丹顶草莓').hover(); await shot('time-hover')
    await win.mouse.move(5, 300)
    await win.getByRole('button', { name: '切换浅色 / 深色' }).click(); await shot('time-dark')
    await win.getByRole('button', { name: '关系网' }).click(); await shot('net-events-dark', 1600)
    await win.getByRole('button', { name: '切换浅色 / 深色' }).click()

    // Cause chains sent from the 检索 page: a short one, then a fan-out.
    for (const [i, [q, name]] of [['主压缩机故障停机', 'path-chain1'], ['库温最高超过8', 'path-chain2']].entries()) {
      await win.locator('.rail .st', { hasText: '检索' }).click()
      await win.locator('#bq').fill(q); await win.locator('.hit', { hasText: q }).first().click()
      await win.getByRole('button', { name: '在图谱中查看因果链' }).click()
      await win.locator('.gpath').waitFor(); await win.mouse.move(5, 300)
      await shot(name, 1600)
      if (i === 0) { await win.getByTitle('下一跳').click(); await win.getByTitle('下一跳').click(); await shot(name + '-step') }
    }
    await win.keyboard.press('Escape'); await shot('after-path', 1400)
  } finally {
    await app.close().catch(() => undefined)
  }
  console.log(`${OUT}${errors.length ? `\n界面错误：\n${errors.join('\n')}` : ''}`)
}
main()
