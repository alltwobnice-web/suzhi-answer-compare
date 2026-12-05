import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import demo from '../src/shared/compareDemo.json'
import { normalizeText, RELATION_LABEL } from '../src/shared/compare'
import { STATUS_LABEL } from '../src/shared/compareNotebook'
import { demoResult, fixtures, questionUrl } from './fixtures/compare-mock/make'

const root = join(__dirname, '..'), mock = join(__dirname, 'fixtures', 'compare-mock')
const button = (win: Page, name: string) => win.getByRole('button', { name, exact: true })
async function check() {
  for (const [name, expected] of Object.entries(fixtures())) {
    const file = JSON.parse(await readFile(join(mock, name + '.json'), 'utf8'))
    assert.deepEqual(file, JSON.parse(JSON.stringify(expected)), name)
  }
  console.log('通过 · 离线夹具与规范化文字、计算的指纹及引文偏移一致')
  const data = await mkdtemp(join(tmpdir(), 'suzhi-compare-'))
  const env = { ...process.env, SUZHI_DATA_DIR: data, SUZHI_COMPARE_MOCK: mock } as Record<string, string>
  let app: ElectronApplication | undefined
  const errors: string[] = []
  async function launch() {
    app = await electron.launch({ args: [root], cwd: root, env, timeout: 30000 })
    const win = await app.firstWindow({ timeout: 30000 })
    win.setDefaultTimeout(10000)
    win.on('pageerror', e => errors.push(e.message))
    await win.locator('.tb').waitFor()
    return win
  }
  try {
    let win = await launch()
    await win.locator('.cmp-home').click()
    const heading = win.getByRole('heading', { name: '知乎回答对照', exact: true })
    await heading.waitFor()
    // The compare page hides the graph workflow: no process rail, no project switcher, no backend seal.
    assert.deepEqual(await Promise.all(['.tb .rail', '.tb .proj-sw', '.sb .sb-seal'].map(s => win.locator(s).count())), [0, 0, 0])
    assert.equal((await win.locator('.sb').innerText()).includes('后端'), false)
    await win.locator('.brand').click()
    await win.locator('.cmp-home').waitFor()
    assert.deepEqual(await Promise.all(['.tb .rail', '.tb .proj-sw'].map(s => win.locator(s).count())), [1, 1])
    assert.ok((await win.locator('.sb').innerText()).includes('后端'))
    await button(win, '知乎回答对照').click()
    await heading.waitFor()
    console.log('通过 · 首页与标题栏入口，无项目可用')

    await button(win, '一键示例').click()
    const left = win.getByRole('textbox', { name: '甲的文字' }), right = win.getByRole('textbox', { name: '乙的文字' })
    assert.equal(await left.inputValue(), demo.a)
    const labels = { v1: '乙谈已有基础者', v2: '乙也谈零基础者', v3: '乙只讲经历' }
    for (const v of ['v1', 'v2', 'v3', 'v1'] as const) {
      await button(win, labels[v]).click()
      assert.equal(await right.inputValue(), demo.b[v])
      assert.equal(await left.inputValue(), demo.a)
    }
    assert.equal(await win.getByLabel('甲的来源类型').inputValue(), 'self_written')
    await button(win, '对照两篇回答').click()
    const cards = win.locator('.cmp-card')
    await cards.first().waitFor()
    // N1: a new result scrolls into the upper half of the page
    await win.waitForFunction(() => {
      const pane = document.querySelector('.pane.cmp')!, box = pane.getBoundingClientRect()
      const top = document.querySelector('.cmp-results')!.getBoundingClientRect().top
      return pane.scrollTop > 0 && top >= box.top - 2 && top < box.top + box.height / 2
    })
    assert.equal(await cards.count(), demoResult.cards.length)
    for (const [i, card] of demoResult.cards.entries()) {
      assert.equal(await cards.nth(i).locator('.cmp-status').innerText(), STATUS_LABEL[card.status])
      assert.equal(await cards.nth(i).locator('.cmp-relation').innerText(), RELATION_LABEL[card.relation])
      const dim = card.status === 'unverified' && card.relation !== 'insufficient'
      assert.equal(await cards.nth(i).evaluate(el => el.classList.contains('cmp-subdued')), dim)
      if (dim) assert.equal(await cards.nth(i).locator('.cmp-caution').innerText(), '两侧依据未能全部核对，请自行阅读原文')
    }
    const first = demoResult.cards[0]
    async function readFirst() {
      await button(win, '对照阅读：' + first.issue).click()
      const columns = win.locator('dialog .cmp-reader')
      for (const [i, slot] of (['a', 'b'] as const).entries()) {
        assert.deepEqual(await columns.nth(i).locator('.blk').allTextContents(), normalizeText(i ? demo.b.v1 : demo.a))
        assert.deepEqual(await columns.nth(i).locator('.hlx').allTextContents(), first[slot].quotes.map(q => q.text))
      }
      await win.keyboard.press('Escape')
      await win.locator('dialog').waitFor({ state: 'detached' })
    }
    await readFirst()
    console.log('通过 · 三步示例、关系与核对状态、弱化提示、双栏全文及逐字高亮')

    await cards.first().getByRole('button', { name: '记入对照笔记' }).click()
    await button(win, '对照笔记 · 1').click()
    await win.getByRole('textbox', { name: '用户笔记' }).fill('需要回读双方的条件。')
    const out = join(data, '已导出的笔记.md')
    await app!.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, out)
    await button(win, '导出 Markdown…').click()
    await win.getByText('已导出对照笔记至 ' + out, { exact: true }).waitFor()
    const md = await readFile(out, 'utf8')
    for (const side of ['a', 'b'] as const) {
      assert.ok(md.includes(side === 'a' ? '### 甲 · 自撰样例' : '### 乙 · 自撰样例'))
      for (const q of first[side].quotes) assert.ok(md.includes('> 第 ' + (q.para + 1) + ' 段 · ' + q.text))
    }
    assert.ok(md.includes('需要回读双方的条件。'))
    await button(win, '关闭').click()
    await button(win, '交换甲乙').click()
    await win.getByText('已过期', { exact: true }).waitFor()
    assert.equal(await left.inputValue(), demo.b.v1)
    assert.equal(await right.inputValue(), demo.a)
    await readFirst()
    console.log('通过 · 笔记文件、来源类型及交换后的旧结果')

    await button(win, '从知乎问题').click()
    const url = win.getByLabel('知乎问题链接')
    await url.fill(questionUrl)
    await button(win, '取回答').click()
    await button(win, '再取一页').waitFor()
    const answers = win.locator('.cmp-answer')
    assert.equal(await answers.count(), 2)
    assert.equal(await answers.getByText('作者信息未返回', { exact: true }).count(), 2)
    assert.equal(await answers.getByText('平台摘要（约 200 字，非全文）', { exact: true }).count(), 2)
    await answers.nth(0).getByRole('button', { name: '放入甲' }).click()
    await answers.nth(1).getByRole('button', { name: '放入乙' }).click()
    await button(win, '再取一页').click()
    await win.getByText('分页信息不完整，无法继续读取').waitFor()
    const picked = await win.locator('.cmp-picked').allTextContents()
    const failedUrl = 'https://www.zhihu.com/question/503'
    await url.fill(failedUrl)
    await button(win, '取回答').click()
    await win.getByRole('alert').filter({ hasText: '已保存结果和粘贴文字仍可阅读' }).waitFor()
    assert.equal(await url.inputValue(), failedUrl)
    assert.deepEqual(await win.locator('.cmp-picked').allTextContents(), picked)
    assert.equal(await answers.count(), 2)
    assert.equal(await cards.count(), demoResult.cards.length)
    await button(win, '粘贴文字').click()
    assert.equal(await left.inputValue(), demo.b.v1)
    assert.equal(await right.inputValue(), demo.a)
    await win.getByLabel('甲的来源类型').selectOption('excerpt')
    assert.ok(await button(win, '对照两篇回答').isDisabled())
    await win.getByLabel('甲的提供者').fill('小组')
    assert.ok(await button(win, '对照两篇回答').isEnabled())
    console.log('通过 · 摘要与分页、取回答失败保留输入及结果、授权节选提供者必填')

    await app!.close()
    app = undefined
    win = await launch()
    await button(win, '知乎回答对照').click()
    await button(win, '已保存对照').click()
    await win.locator('.cmp-history-open').filter({ hasText: first.issue }).click()
    await win.locator('.cmp-results').getByText(/已保存结果 · 创建于 .* · 模型 离线夹具/).waitFor()
    await readFirst()
    await button(win, '对照笔记 · 1').click()
    assert.equal(await win.getByLabel('用户笔记').inputValue(), '需要回读双方的条件。')
    assert.deepEqual(errors, [])
    console.log('通过 · 重启后打开已保存结果、引文和用户笔记')
  } finally {
    try { await app?.close() } finally { await rm(data, { recursive: true, force: true, maxRetries: 3 }) }
  }
}
check().catch(e => { console.error(e); process.exitCode = 1 })
