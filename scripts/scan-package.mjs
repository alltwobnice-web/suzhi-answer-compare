// Scan the packaged app for things it must not contain: answers to the public questions (or the
// question texts) inside the app code, answer/reference files in the samples, and secrets.
// The sample materials themselves legitimately contain facts that answers quote, so answer text is
// only searched in the app code (app.asar), the README and the lock files.
import { readFile, readdir } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { APP_ROOT, REPO_ROOT, fail } from './lib.mjs'

const pkg = JSON.parse(await readFile(join(APP_ROOT, 'package.json'), 'utf8'))
const TARGET = join(APP_ROOT, 'dist', `Suzhi-${pkg.version}-win-x64`)
const answers = JSON.parse(await readFile(join(REPO_ROOT, 'task2-skill', 'out', 'codex-core0615-01', 'dev02-replay', 'answers.json'), 'utf8'))
const questions = JSON.parse(await readFile(join(REPO_ROOT, 'task2-skill', 'evaluation', 'dev-02', 'questions.json'), 'utf8'))

// Distinctive fragments: the start of each conclusion and of each question (whitespace removed).
const needles = new Set()
for (const q of answers) for (const a of q.answers) { const c = a.conclusion.replace(/\s+/g, ''); if (c.length >= 16) { needles.add(c.slice(0, 16)); needles.add(c.slice(Math.floor(c.length / 2), Math.floor(c.length / 2) + 16)) } }
for (const q of questions) needles.add(q.question.replace(/\s+/g, '').slice(0, 14))
const escaped = s => [...s].map(ch => ch.charCodeAt(0) > 127 ? '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0') : ch).join('')

const files = []
const walk = async d => { for (const e of await readdir(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) await walk(p); else files.push(p) } }
await walk(TARGET)
const rel = p => relative(TARGET, p).split(sep).join('/')

const findings = []
const codeFiles = files.filter(p => /^(resources\/app\.asar|README\.md|resources\/[^/]+\.lock\.json)$/.test(rel(p)))
for (const p of codeFiles) {
  const text = (await readFile(p)).toString('utf8')
  for (const n of needles) if (text.includes(n) || text.toLowerCase().includes(escaped(n).toLowerCase())) findings.push({ file: rel(p), kind: 'answer-or-question-text', needle: n })
}
for (const p of files.filter(p => rel(p).startsWith('samples/'))) if (/answer|reference|评分|参考答案/i.test(rel(p))) findings.push({ file: rel(p), kind: 'answer-file-in-samples' })

const SECRETS = [/sk-[A-Za-z0-9]{20,}/, /sk-ant-[A-Za-z0-9-]{20,}/, /AKIA[0-9A-Z]{16}/, /AIza[0-9A-Za-z_-]{35}/, /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/, /(api[_-]?key|secret|access[_-]?token)\s*[:=]\s*['"][A-Za-z0-9_\-]{16,}['"]/i]
const textLike = p => /\.(asar|js|json|md|txt|py|html|css|jsonl)$/i.test(p)
let scanned = 0
for (const p of files.filter(textLike)) {
  const text = (await readFile(p)).toString('latin1'); scanned++
  for (const re of SECRETS) { const m = text.match(re); if (m) findings.push({ file: rel(p), kind: 'secret-pattern', match: m[0].slice(0, 12) + '…' }) }
}

console.log(`检查 ${codeFiles.length} 个程序与说明文件中的 ${needles.size} 个题目或答案片段；${scanned} 个文本文件的密钥模式`)
if (findings.length) { console.log(JSON.stringify(findings, null, 2)); fail(`发现 ${findings.length} 处不应出现的内容`) }
console.log('未发现题目答案、问题原文或密钥')
