// 检索 page screenshots for design work: open a copy of an existing project (from a UI check run) in the
// development build and capture the page in its main states. Read-only on the source data.
// Usage: npm run build && npx tsx scripts/browse-shots.ts [source data dir]
import { _electron as electron } from 'playwright-core'
import { cp, mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const APP = join(__dirname, '..')
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const OUT = join(APP, 'verification', `browse-${stamp}`)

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
    const shot = async (name: string, wait = 700) => { await win.waitForTimeout(wait); await win.screenshot({ path: join(OUT, `${String(++n).padStart(2, '0')}-${name}.png`) }); console.log(name) }
    const find = async (q: string) => { await win.locator('#bq').fill(q); await win.locator('.hit').first().waitFor() }

    await win.locator('.pcard', { hasText: '公开 dev-02（开发验证）' }).first().click() // not a development sample
    await win.locator('.rail .st', { hasText: '检索' }).click()
    await win.locator('.bhead-t').waitFor(); await shot('overview', 900)
    await find('B2'); await shot('search')
    await win.locator('#bq').press('Enter'); await win.locator('.bhead-t').waitFor(); await shot('entity')
    await win.locator('.bsheet-scroll').evaluate(el => el.scrollTo({ top: 700 })); await shot('entity-scrolled')
    await win.locator('.bsheet .evchip').first().click(); await win.locator('#rdBody .hl-target').waitFor(); await shot('entity-evidence', 1400)
    await win.locator('.bsheet .tl .evchip', { has: win.locator('.fb.xlsx') }).first().click(); await win.locator('#rdBody .xl').waitFor(); await shot('entity-xlsx', 1400)
    await find('压缩机故障'); await win.locator('.hit', { hasText: '压缩机故障' }).first().click(); await win.locator('.cz').waitFor(); await shot('event', 900)
    await win.locator('.bsheet .src').first().click(); await win.locator('#rdBody .hl-target').waitFor(); await shot('event-source', 1400)
    await find('LS-18'); await win.locator('#bq').press('Enter'); await win.locator('.bhead-t.code').waitFor(); await shot('identifier')
    await win.getByRole('button', { name: '后退' }).click(); await win.locator('.cz').waitFor(); await shot('back')
    await win.getByRole('button', { name: '在图谱中查看因果链' }).click(); await win.locator('.gpath').waitFor(); await win.mouse.move(5, 300); await shot('graph-chain', 1600)
    await win.getByRole('button', { name: '回到检索' }).click(); await win.locator('.cz').waitFor(); await shot('returned')
    await win.getByRole('button', { name: '切换浅色 / 深色' }).click(); await shot('event-dark', 900)
    await win.locator('.trail button').first().click(); await shot('overview-dark', 900)
    await win.getByRole('button', { name: '切换浅色 / 深色' }).click()
    await win.locator('#bq').fill('不存在的名称'); await win.locator('.bnone').waitFor(); await shot('no-result')
  } finally {
    await app.close().catch(() => undefined)
  }
  console.log(`${OUT}${errors.length ? `\n界面错误：\n${errors.join('\n')}` : ''}`)
}
main()
