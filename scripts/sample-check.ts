// Checks development samples at the store level (src/main/store/projects.ts, no Electron): reading candidate
// graphs, finding and checking their parse folders, refusing wrong pairs, and importing into a throwaway store
// without touching the sources. Graphs come from task2-skill/out (backend candidates and B0). Exit 1 on failure.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { ProjectStore } from '../src/main/store/projects'

const APP = join(__dirname, '..'), OUT = join(APP, '..', 'task2-skill', 'out')
const G = {
  ws3a: join(OUT, 'codex-ws3-core-01', 'graphs-release-candidate', 'set_a', 'knowledge_graph.json'),
  ws2dev02: join(OUT, 'codex-ws2-073-01', 'graphs-audit-01', 'dev02', 'knowledge_graph.json'),
  b0a: join(OUT, 'claude-review-0700-01', 'b0-main', 'set_a', 'knowledge_graph.json')
}
const DEV02_PARSED = join(OUT, 'teleagent-dev02-0612-fresh-prep-01', 'parsed')
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
let failed = 0
const check = (name: string, ok: boolean, detail?: unknown) => { if (!ok) failed++; console.log(`${ok ? '通过' : '失败'} ${name}${ok ? '' : '：' + JSON.stringify(detail)}`) }
const rejects = async (f: () => Promise<unknown>, has: string) => { try { await f(); return 'no error' } catch (e) { return String((e as Error).message).includes(has) ? true : String((e as Error).message) } }

async function main() {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const root = join(APP, 'verification', `sample-check-${stamp}`, 'projects')
  await mkdir(root, { recursive: true })
  const store = new ProjectStore(root)
  const before = Object.fromEntries(Object.entries(G).map(([k, p]) => [k, sha(p)]))

  const a = await store.inspectSample(G.ws3a)
  check('WS3 候选 set_a：schema 2.0、生成器 0.7.0-ws3.1、相对路径找到解析目录', a.schema === 'hkg-graph/2.0' && a.builder === '0.7.0-ws3.1' && !!a.stage1 && a.stage1.endsWith(join('codex-core0640-01', 'set-a-release', 'parsed')), a)
  const w2 = await store.inspectSample(G.ws2dev02)
  check('WS2 候选 dev02：schema 2.1 也能读，生成器 0.7.3', w2.schema === 'hkg-graph/2.1' && w2.builder === '0.7.3' && !!w2.stage1, w2)
  const b0 = await store.inspectSample(G.b0a)
  check('B0 set_a：旧图谱的绝对路径也能找到解析目录', b0.schema === 'hkg-graph/1.1' && !!b0.stage1, b0.stage1)

  check('不是图谱的 JSON：拒绝', (await rejects(() => store.inspectSample(join(APP, 'package.json')), '不是 hkg-graph')) === true)
  const wrong = await store.problemWithStage1(DEV02_PARSED, a.docs)
  check('A 集图谱配 dev-02 的解析目录：文档编号相同也拒绝（文件名不同）', !!wrong && wrong.includes('不对应'), wrong)
  check('没有清单的目录：拒绝', (await store.problemWithStage1(join(APP, 'src'), a.docs))?.includes('manifest.json') === true)

  const p = await store.createSample(G.ws3a, a, a.stage1!)
  const run = p.runs[0], dir = store.runDir(p.id, run.id)
  const copied = join(dir, 'graph', 'knowledge_graph.json')
  check('导入：项目带 sample 记录，运行记录写候选版本', p.sample?.sha256 === a.sha256 && p.sample.builder === '0.7.0-ws3.1' && run.reason === 'sample' && run.backend === '0.7.0-ws3.1', { sample: p.sample, run })
  check('导入：图谱副本与来源逐字节相同，解析目录整份复制', sha(copied) === a.sha256 && existsSync(join(dir, 'stage1', 'manifest.json')) && readdirSync(join(dir, 'stage1', 'ir')).length === readdirSync(join(a.stage1!, 'ir')).length)
  const runJson = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'))
  check('导入：run.json 不冒称冻结后端', !('freeze' in runJson) && String(runJson.builtBy).includes('development sample'), runJson)
  check('同一内容再打开：找到已有样例', (await store.findSample(a.sha256))?.id === p.id)
  check('来源文件全部未改动', Object.entries(G).every(([k, f]) => sha(f) === before[k]))
  console.log(failed ? `失败 ${failed} 项` : '全部通过')
  process.exit(failed ? 1 : 0)
}
main()
