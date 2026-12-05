// Graph size panel: src/shared/graphSize.ts must give exactly the numbers of the backend's
// tools/validation/size_report.py (its measure(), run read-only with the system Python) on real graphs: file bytes
// and characters, compact characters, rough tokens, every section (characters and count), every evidence field and
// every overview part. Also checks the derived evidence split (quote text + metadata = entries) and edge cases.
//   SIZE_GRAPHS=<graph.json>[;<graph.json>…]   graphs to compare (default: frozen B1 set A, dev-02, dev-03, a WS1 2.0 graph)
//   SIZE_PY=<command>                            Python launcher (default: py -3.13)
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { measureGraph, roughTokens } from '../src/shared/graphSize'

const ROOT = join(__dirname, '..', '..'), OUTS = join(ROOT, 'task2-skill', 'out')
const TOOL = join(ROOT, 'task2-skill', 'branches', 'dev-0.7.0', 'tools', 'validation')
const GRAPHS = process.env.SIZE_GRAPHS?.split(';').filter(Boolean) ?? [
  ...['set_a', 'dev02', 'dev03'].map(s => join(OUTS, 'b1-freeze-20261009-01', 'graphs', s, 'knowledge_graph.json')),
  join(OUTS, 'claude-review-0700-02', 'ws1', 'set_a', 'knowledge_graph.json')
].filter(p => existsSync(p))
const [PY, ...PYARGS] = (process.env.SIZE_PY ?? 'py -3.13').split(' ')

let failed = 0
const check = (ok: boolean, what: string) => { if (!ok) failed++; console.log(`${ok ? '通过' : '未通过'} ${what}`) }

function python(graph: string) {
  const code = `import sys, json; sys.path.insert(0, sys.argv[1]); import size_report as s; m = s.measure(sys.argv[2]); m["evidence_fields"] = dict(m["evidence_fields"]); g = json.loads(open(sys.argv[2], encoding="utf-8").read()); m["quote_text"] = sum(len(e["quote"]) for e in g.get("evidence", []) if isinstance(e.get("quote"), str)); print(json.dumps(m, ensure_ascii=False))`
  return JSON.parse(execFileSync(PY, [...PYARGS, '-B', '-c', code, TOOL, graph], { encoding: 'utf8', maxBuffer: 1 << 26 }))
}

for (const g of GRAPHS) {
  console.log(`\n${g}`)
  const t0 = performance.now(), m = measureGraph(readFileSync(g, 'utf8'), statSync(g).size), ms = performance.now() - t0
  const p = python(g)
  const diffs: string[] = []
  const eq = (a: unknown, b: unknown, what: string) => { if (a !== b) diffs.push(`${what}: 应用 ${a} ≠ size_report ${b}`) }
  eq(m.fileBytes, p.file_bytes, '文件字节数'); eq(m.fileChars, p.file_chars, '文件字符数'); eq(m.compact.chars, p.compact_chars, '去掉排版后的字符数'); eq(m.compact.tokens, p.tokens, '粗估 token')
  eq(m.sections.map(s => s.key).join(), Object.keys(p.sections).join(), '各部分及顺序')
  for (const s of m.sections) { const [chars, count] = p.sections[s.key] ?? []; eq(s.chars, chars, `部分 ${s.key} 字符数`); eq(s.count, count, `部分 ${s.key} 条数`) }
  const pf = p.evidence_fields as Record<string, number>
  eq((m.evidence?.fields ?? []).map(f => `${f.key}=${f.chars}`).join(), Object.entries(pf).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(), '证据字段')
  eq((m.overview ?? []).map(o => `${o.key}=${o.chars}`).join(), Object.entries(p.overview as Record<string, number>).map(([k, v]) => `${k}=${v}`).join(), '概览层各部分')
  if (m.evidence) {
    eq(m.evidence.quoteText, p.quote_text, '引文正文字符数')
    const sec = m.sections.find(s => s.key === 'evidence')!
    eq(m.evidence.quoteText + m.evidence.metadata + m.evidence.entries + 1, sec.chars, '引文 + 元数据 + 分隔 = 证据部分')
  }
  check(diffs.length === 0, `与 size_report.py 一致（${m.compact.tokens.toLocaleString('en')} token，${m.sections.length} 个部分，用时 ${ms.toFixed(0)} ms）${diffs.length ? '\n  ' + diffs.slice(0, 12).join('\n  ') : ''}`)
  if (m.evidence) console.log(`  证据元数据 ${m.evidence.metadata.toLocaleString('en')} 字符，占全图 ${(m.evidence.metadata / m.compact.chars * 100).toFixed(1)}%；引文正文 ${m.evidence.quoteText.toLocaleString('en')}`)
}

// edge cases against Python's own serialisation of the same small documents
console.log('\n边界')
const cases: [string, string][] = [
  ['转义与代理对', '{"evidence":[{"id":"E1","quote":"引\\"文\\\\ \\n\\u0001 \\u4e00 \\/ \\ud83d\\ude00 😀","cite":"p.1"}],"overview":null}'],
  ['概览不是对象', '{"schema":"x","overview":["a","b"],"evidence":[]}'],
  ['CRLF 与缩进', '{\r\n "a": [\r\n  1.5,\r\n  -2e-05,\r\n  true\r\n ],\r\n "b": {}\r\n}'],
  ['没有证据', '{"entities":[]}']
]
for (const [name, text] of cases) {
  const code = `import sys, json; g = json.loads(sys.stdin.read()); c = json.dumps(g, ensure_ascii=False, separators=(",", ":")); cj = sum(1 for ch in c if "一" <= ch <= "鿿"); print(json.dumps([len(c), round(cj + (len(c) - cj) / 3.5), {k: len(json.dumps(v, ensure_ascii=False, separators=(",", ":"))) for k, v in g.items()}]))`
  const [chars, tokens, secs] = JSON.parse(execFileSync(PY, [...PYARGS, '-B', '-c', code], { input: text, encoding: 'utf8' }))
  const m = measureGraph(text, Buffer.byteLength(text))
  check(m.compact.chars === chars && m.compact.tokens === tokens && m.sections.every(s => s.chars === secs[s.key]), `${name}：${m.compact.chars}/${chars} 字符，${m.compact.tokens}/${tokens} token`)
}
check(roughTokens(7, 0) === 2 && roughTokens(14, 0) === 4 && roughTokens(1, 1) === 1, '粗估 token 的取整与 Python round 相同（半数取偶）')
let bad = ''
try { measureGraph('{"a":[1,2}', 10) } catch (e) { bad = (e as Error).message }
check(bad.startsWith('图谱 JSON 无法读取'), `损坏的文件给出原因：${bad}`)

console.log(failed ? `\n${failed} 项未通过` : '\n全部通过')
process.exitCode = failed ? 1 : 0
