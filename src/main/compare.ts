import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { basename, dirname, join } from 'node:path'
import {
  canonicalQuestionUrl, cardStatus, COMPARE_CONTRACT, compareKeyInput, fingerprintInput, KIND_LABEL,
  MAX_SIDE_CHARS, normalizeText, RELATION_LABEL, type AnswersRequest, type AnswersPage, type ApiError,
  type Card, type CompareRequest, type CompareResult, type ErrorCode, type GapCode, type ModelInfo,
  type Position, type Quote, type Side, type SideStamp, type SideText
} from '../shared/compare'
import { STATUS_LABEL, type CompareNotebook, type SavedComparison, type ComparisonSummary } from '../shared/compareNotebook'
import type { PrepareInput } from '../preload/api'

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const string = (v: unknown): v is string => typeof v === 'string'
const optionalString = (v: unknown) => v === undefined || string(v)
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(string)
const natural = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const timestamp = (v: unknown) => string(v) && Number.isFinite(Date.parse(v))
const hash = (v: unknown): v is string => string(v) && /^[0-9a-f]{64}$/.test(v)
const member = (o: object, v: unknown) => string(v) && Object.hasOwn(o, v)
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT'
const fault = (code: ErrorCode, message: string, retryable = false): ApiError => ({ error: { code, message, retryable } })
const errorCodes: ErrorCode[] = ['bad_request', 'fingerprint_mismatch', 'not_same_question', 'same_answer', 'auth', 'permission',
  'rate_limited', 'service_cap', 'upstream', 'network', 'timeout', 'model_unavailable', 'model_output_invalid', 'internal']
function apiError(v: unknown): v is ApiError {
  return record(v) && record(v.error) && errorCodes.includes(v.error.code as ErrorCode)
    && string(v.error.message) && typeof v.error.retryable === 'boolean'
}

function stamp(v: unknown): v is SideStamp {
  return record(v) && member(KIND_LABEL, v.kind) && hash(v.fingerprint) && [v.answerId, v.url, v.questionUrl].every(optionalString)
}
function sideContent(v: unknown): v is SideText {
  if (!record(v) || !stamp(v) || !strings(v.paragraphs) || !v.paragraphs.length
    || ![v.provider, v.contentType, v.fetchedAt, v.author].every(optionalString)) return false
  const raw = fingerprintInput(v.paragraphs), normalized = normalizeText(raw)
  return normalized.length === v.paragraphs.length && v.paragraphs.every((p, i) => p === normalized[i])
    && (v.kind !== 'excerpt' || (string(v.provider) && !!v.provider.trim()))
}
function fingerprintMatches(side: SideText) {
  return digest(fingerprintInput(side.paragraphs)) === side.fingerprint
}
function sideText(v: unknown): v is SideText {
  return sideContent(v) && fingerprintMatches(v)
}
function prepare(input: PrepareInput): SideText {
  if (!record(input) || !string(input.text) || !member(KIND_LABEL, input.kind) || !optionalString(input.provider))
    throw fault('bad_request', '请检查文字与来源类型')
  const paragraphs = normalizeText(input.text)
  if (!paragraphs.length || fingerprintInput(paragraphs).length > MAX_SIDE_CHARS)
    throw fault('bad_request', `每侧请填写 1 至 ${MAX_SIDE_CHARS} 字`)
  if (input.kind === 'excerpt' && !input.provider?.trim()) throw fault('bad_request', '请填写授权节选的提供者')
  return { kind: input.kind, provider: input.provider?.trim(), paragraphs, fingerprint: digest(fingerprintInput(paragraphs)) }
}
function model(v: unknown): v is ModelInfo {
  return record(v) && (v.provider === 'zhida' || v.provider === 'glm') && string(v.id) && optionalString(v.version)
}
function position(v: unknown, side: Side): v is Position {
  const quote = (q: unknown): q is Quote => record(q) && q.side === side && natural(q.para) && natural(q.start)
    && natural(q.end) && string(q.text) && q.end > q.start && q.end - q.start === q.text.length
  return record(v) && typeof v.addressed === 'boolean' && string(v.claim) && strings(v.scope) && strings(v.conditions)
    && Array.isArray(v.quotes) && v.quotes.every(quote) && (v.addressed || (!v.claim && !v.quotes.length))
}
const gapCodes: GapCode[] = ['side_silent', 'no_quote', 'quote_not_found', 'quote_wrong_side', 'quote_ambiguous', 'quote_too_short', 'outside_source']
function card(v: unknown): v is Card {
  return record(v) && string(v.id) && string(v.issue) && string(v.why) && member(RELATION_LABEL, v.relation)
    && position(v.a, 'A') && position(v.b, 'B') && member(STATUS_LABEL, v.status) && Array.isArray(v.gaps)
    && v.gaps.every(g => record(g) && (g.side === 'A' || g.side === 'B') && gapCodes.includes(g.code as GapCode) && string(g.detail))
    && cardStatus({ a: v.a, b: v.b, gaps: v.gaps }) === v.status
}
function resultFor(v: unknown, a: SideText, b: SideText): v is CompareResult {
  if (!record(v) || v.contract !== COMPARE_CONTRACT || !timestamp(v.createdAt) || typeof v.cached !== 'boolean'
    || !stamp(v.a) || !stamp(v.b) || !model(v.model) || !string(v.configVersion) || !Array.isArray(v.cards)
    || !v.cards.every(card) || new Set(v.cards.map(c => c.id)).size !== v.cards.length) return false
  return v.a.fingerprint === a.fingerprint && v.b.fingerprint === b.fingerprint
    // contract v1.1 §9.1: the key leaves out the model version (unknown before the call); the version stays in v.model
    && v.key === digest(compareKeyInput(a, b, v.configVersion, { provider: v.model.provider, id: v.model.id }))
    && v.cards.every(c => (['a', 'b'] as const).every(s => c[s].quotes.every(q =>
      (s === 'a' ? a : b).paragraphs[q.para]?.slice(q.start, q.end) === q.text)))
}
function notebook(v: unknown): v is CompareNotebook {
  const source = (s: unknown) => record(s) && stamp(s) && optionalString(s.provider)
  return record(v) && v.version === 1 && Array.isArray(v.pins)
    && v.pins.every(p => record(p) && card(p.card) && string(p.key) && hash(p.key.slice(0, 64))
      && p.key.slice(64) === '/' + p.card.id && model(p.model) && string(p.configVersion)
      && timestamp(p.createdAt) && timestamp(p.at) && string(p.note) && record(p.sources) && source(p.sources.a) && source(p.sources.b))
    && new Set(v.pins.map(p => p.key)).size === v.pins.length
}
function pageFor(v: unknown, question: string, offset: number): v is AnswersPage {
  return record(v) && v.questionUrl === question && typeof v.isEnd === 'boolean' && Array.isArray(v.items)
    && v.items.every(s => sideText(s) && s.kind === 'zhihu_summary' && s.questionUrl === question)
    && (v.pagingIncomplete === undefined || typeof v.pagingIncomplete === 'boolean')
    && (v.nextOffset === undefined || natural(v.nextOffset)) && (v.totals === undefined || natural(v.totals))
    && (v.isEnd || !!v.pagingIncomplete || (natural(v.nextOffset) && v.nextOffset > offset))
}

const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'))
async function writeJson(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true })
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, JSON.stringify(value), 'utf8')
    await rename(temp, path)
  } finally { await rm(temp, { force: true }) }
}
// The competition service on CloudBase (checked 12-04: /v1/health with cmp-3, and the demo's three steps live).
// Order of precedence: SUZHI_COMPARE_URL (development), then serviceUrl in <data>/zhihu/config.json, then this address.
export const DEFAULT_SERVICE_URL = 'https://zhihu-compare-359575-14-1548624021.sh.run.tcloudbase.com'
async function endpoint(dir: string, route: string) {
  let address: unknown = process.env.SUZHI_COMPARE_URL?.trim()
  if (!address) {
    try {
      const config = await readJson(join(dir, 'config.json'))
      if (!record(config)) throw fault('bad_request', '请检查对照服务配置文件')
      address = string(config.serviceUrl) ? config.serviceUrl.trim() : config.serviceUrl
    } catch (e) { if (!missing(e)) throw e }
  }
  address ||= DEFAULT_SERVICE_URL
  if (!address) throw fault('model_unavailable', '未配置对照服务')
  let url: URL
  try { url = new URL(String(address)) } catch { throw fault('bad_request', '对照服务地址无效') }
  const local = !app.isPackaged && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash)
    throw fault('bad_request', '请检查对照服务地址的协议和路径')
  url.pathname = url.pathname.replace(/\/$/, '') + route
  return url
}
async function post(dir: string, route: string, payload: unknown, fixture: string, ms: number): Promise<unknown> {
  const body = JSON.stringify(payload)
  if (Buffer.byteLength(body) > 65536) throw fault('bad_request', '请求超过 64 KB，请缩短文字')
  if (process.env.SUZHI_COMPARE_MOCK) {
    try { return await readJson(join(process.env.SUZHI_COMPARE_MOCK, fixture + '.json')) }
    catch (e) { if (missing(e)) throw fault('bad_request', '模拟目录没有这次请求的夹具'); throw e }
  }
  const url = await endpoint(dir, route)
  const signal = AbortSignal.timeout(ms)
  return new Promise((resolve, reject) => {
    const failed = () => reject(signal.aborted ? fault('timeout', '对照服务超时', true) : fault('network', '无法连接对照服务', true))
    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, signal
    }, async res => {
      try {
        const chunks: Buffer[] = []
        for await (const part of res) chunks.push(part)
        let value: unknown
        try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
        catch { reject(fault('upstream', '服务响应不是有效 JSON', true)); return }
        if (res.statusCode !== 200 && !apiError(value)) reject(fault('upstream', '对照服务返回异常状态', true))
        else resolve(value)
      } catch { failed() }
    })
    request.on('error', failed)
    request.end(body)
  })
}

export function registerCompareIpc(data: string, ours: (e: Electron.IpcMainInvokeEvent) => boolean) {
  const dir = join(data, 'zhihu'), results = join(dir, 'results'), notes = join(dir, 'notebook.json')
  function handle<A extends unknown[]>(name: string, fn: (event: Electron.IpcMainInvokeEvent, ...args: A) => unknown) {
    ipcMain.handle('compare:' + name, async (event, ...args: A) => {
      if (!ours(event)) return fault('permission', '只接受来自应用窗口的请求')
      try { return await fn(event, ...args) }
      catch (e) { return apiError(e) ? e : fault('internal', '操作没有完成，请检查本机文件与目录权限') }
    })
  }
  function file(key: string) {
    if (!hash(key)) throw fault('bad_request', '对照编号无效')
    return join(results, key + '.json')
  }
  async function getSaved(key: string): Promise<SavedComparison> {
    const v = await readJson(file(key))
    if (!record(v) || !sideText(v.a) || !sideText(v.b) || !resultFor(v.result, v.a, v.b) || v.result.key !== key)
      throw fault('internal', '已保存的对照文件无效')
    return { result: v.result, a: v.a, b: v.b }
  }
  handle('prepare', (_, input: PrepareInput) => prepare(input))
  handle('answers', async (_, request: AnswersRequest) => {
    const question = record(request) && string(request.questionUrl) && canonicalQuestionUrl(request.questionUrl)
    if (!question || (request.offset !== undefined && !natural(request.offset)) ||
      (request.limit !== undefined && (!natural(request.limit) || request.limit < 1 || request.limit > 20)))
      throw fault('bad_request', '请填写有效的知乎问题链接和分页参数')
    const offset = request.offset ?? 0
    const v = await post(dir, '/v1/question/answers', request, `answers-${question.split('/').pop()}-${offset}`, 20000)
    if (!apiError(v) && !pageFor(v, question, offset)) throw fault('upstream', '问题摘要的格式或指纹无效')
    return v
  })
  handle('run', async (_, request: CompareRequest) => {
    if (!record(request) || request.contract !== COMPARE_CONTRACT || !sideContent(request.a) || !sideContent(request.b))
      throw fault('bad_request', '对照输入格式无效')
    const { a, b } = request
    // contract v1.1 §9.5: UTF-16 length of the paragraphs joined by newlines, as the service counts it
    if ([a, b].some(s => fingerprintInput(s.paragraphs).length > MAX_SIDE_CHARS)) throw fault('bad_request', `每侧最多 ${MAX_SIDE_CHARS} 字`)
    if (!fingerprintMatches(a) || !fingerprintMatches(b)) throw fault('fingerprint_mismatch', '输入文字与指纹不符')
    if (process.env.SUZHI_COMPARE_MOCK) {
      if (a.fingerprint === b.fingerprint || (a.answerId && a.answerId === b.answerId)) throw fault('same_answer', '两侧选中了同一回答或相同的文字')
      if (a.kind === 'zhihu_summary' && b.kind === 'zhihu_summary') {
        const question = canonicalQuestionUrl(a.questionUrl ?? '')
        if (!question || question !== canonicalQuestionUrl(b.questionUrl ?? '')) throw fault('not_same_question', '两篇摘要没有共同的问题链接')
      }
    }
    // 150 s: the service may spend up to 90 s on the primary model before it falls back to GLM
    const v = await post(dir, '/v1/compare', request, 'run-' + a.fingerprint + '-' + b.fingerprint, 150000)
    if (apiError(v)) return v
    if (!resultFor(v, a, b)) throw fault('model_output_invalid', '卡片内容或引文位置与所读文本不符')
    await writeJson(file(v.key), { result: v, a, b })
    return v
  })
  handle('openAnswer', async (_, input: string) => {
    let url: URL
    try { url = new URL(input) } catch { throw fault('bad_request', '原回答链接无效') }
    if (url.protocol !== 'https:' || url.username || url.password || !['www.zhihu.com', 'zhihu.com', 'zhuanlan.zhihu.com'].includes(url.hostname))
      throw fault('bad_request', '只能打开知乎的 HTTPS 链接')
    await shell.openExternal(url.href)
    return { ok: true }
  })
  handle('saved:get', (_, key: string) => getSaved(key))
  handle('saved:delete', async (_, key: string) => { await rm(file(key), { force: true }); return { ok: true } })
  handle('saved:list', async () => {
    let files: string[]
    try { files = await readdir(results) } catch (e) { if (missing(e)) return []; throw e }
    const rows: ComparisonSummary[] = []
    for (const name of files) {
      if (!name.endsWith('.json') || !hash(name.slice(0, -5))) continue
      try {
        const { result: r } = await getSaved(name.slice(0, -5))
        rows.push({ key: r.key, createdAt: r.createdAt, model: r.model, issue: r.cards[0]?.issue ?? '无议题', count: r.cards.length })
      } catch (e) { if (!missing(e) && !(e instanceof SyntaxError) && !apiError(e)) throw e }
    }
    return rows.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  })
  handle('notebook:get', async () => {
    let v: unknown
    try { v = await readJson(notes) } catch (e) { if (missing(e)) return { version: 1, pins: [] }; throw e }
    if (!notebook(v)) throw fault('internal', '对照笔记文件无效，请检查原文件')
    return v
  })
  handle('notebook:set', async (_, value: CompareNotebook) => {
    if (!notebook(value)) throw fault('bad_request', '对照笔记格式无效')
    await writeJson(notes, value)
    return { ok: true }
  })
  handle('notebook:export', async (e, name: string, text: string) => {
    if (!string(text) || !string(name) || !name.endsWith('.md') || basename(name) !== name)
      throw fault('bad_request', '请使用 Markdown 文件名')
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender)!, {
      title: '导出对照笔记', defaultPath: join(app.getPath('documents'), name), filters: [{ name: 'Markdown', extensions: ['md'] }]
    })
    if (r.canceled || !r.filePath) return { canceled: true }
    await writeFile(r.filePath, text, 'utf8')
    return { path: r.filePath }
  })
}
