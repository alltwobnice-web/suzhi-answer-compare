import { create } from 'zustand'
import {
  COMPARE_CONTRACT, KIND_LABEL, canonicalQuestionUrl, type AnswersPage, type ApiError, type Card, type ErrorCode, type SideText, type SourceKind
} from '../../../shared/compare'
import demo from '../../../shared/compareDemo.json'
import type { ComparisonSummary, ComparePin, SavedComparison } from '../../../shared/compareNotebook'

export type Slot = 'a' | 'b'
export const slots = ['a', 'b'] as const
export const label = (slot: Slot) => slot === 'a' ? '甲' : '乙'
// The platform returns about 200 characters per answer (G0 probe), so the screen says it is not the full answer.
export const sourceLabel = (kind: SourceKind) => kind === 'zhihu_summary' ? KIND_LABEL[kind] + '（约 200 字，非全文）' : KIND_LABEL[kind]
export type Draft = { text: string; kind: 'self_written' | 'excerpt'; provider: string }
export type Version = keyof typeof demo.b
type Mode = 'question' | 'paste'
type Pair<T> = Record<Slot, T>
interface CompareState {
  mode: Mode
  drafts: Pair<Draft>
  picked: Pair<SideText | null>
  version: Version | null
  url: string
  page: AnswersPage | null
  fetching: boolean
  progress: string
  revision: number
  resultRevision: number
  current: SavedComparison | null
  archive: SavedComparison | null
  history: ComparisonSummary[] | null
  pins: ComparePin[] | null
  noteError: string
  error: string
  notice: string
  panel: 'history' | 'notes' | 'reader' | null
  reader: { saved: SavedComparison; card: Card } | null
}
const draft = (text = ''): Draft => ({ text, kind: 'self_written', provider: '' })
export const useCompare = create<CompareState>(() => ({
  mode: 'question', drafts: { a: draft(), b: draft() }, picked: { a: null, b: null }, version: null,
  url: '', page: null, fetching: false, progress: '', revision: 0, resultRevision: -1, current: null,
  archive: null, history: null, pins: null, noteError: '', error: '', notice: '', panel: null, reader: null
}))
const { getState: get, setState: set } = useCompare
const api = () => window.suzhi.compare
const offline = '已保存结果和粘贴文字仍可阅读。'
const hints: Record<ErrorCode, string> = {
  bad_request: '请检查链接、文字长度和来源后重试。',
  fingerprint_mismatch: '文字指纹不一致，请重新取回答或粘贴原文。',
  not_same_question: '两篇平台摘要来自不同问题，请从同一问题选择回答。',
  same_answer: '两侧是同一回答或文字相同，请换一篇回答。',
  auth: '服务凭证未通过验证，请联系服务维护者。',
  permission: '服务缺少所需权限，请联系服务维护者。',
  rate_limited: '请求已达平台限额，请稍后再试。',
  service_cap: '对照服务已达使用上限，请稍后再试。',
  upstream: '上游服务响应异常，请稍后重试。',
  network: '连接失败，请检查网络。' + offline,
  timeout: '请求超时，请稍后重试。' + offline,
  model_unavailable: '请检查对照服务配置或稍后重试。' + offline,
  model_output_invalid: '模型输出未通过核对，请重新对照。',
  internal: '操作失败，请检查本机数据目录或稍后重试。'
}
async function reply<T extends object>(pending: Promise<T | ApiError>): Promise<T> {
  const value = await pending
  if ('error' in value) throw new Error([value.error.message, hints[value.error.code]].join(' '))
  return value
}
const message = (e: unknown) => e instanceof Error ? e.message : String(e)
export function report(e: unknown) { set({ error: message(e), notice: '' }) }
export const notify = (notice: string) => set({ notice, error: '' })
export const panel = (value: 'history' | 'notes' | null) => set({ panel: value, reader: null, notice: '', error: '' })
export const openReader = (saved: SavedComparison, card: Card) => set({ panel: 'reader', reader: { saved, card }, error: '', notice: '' })
const change = (patch: Partial<CompareState>) => set(s => ({ ...patch, revision: s.revision + 1, error: '', notice: '' }))
export function switchMode(mode: Mode) { if (mode !== get().mode) change({ mode }) }
export function edit(slot: Slot, patch: Partial<Draft>) {
  const { drafts } = get()
  change({ drafts: { ...drafts, [slot]: { ...drafts[slot], ...patch } }, version: null })
}
export function loadDemo(version: Version = 'v1') {
  if (get().mode === 'paste' && get().version === version) return
  change({ mode: 'paste', drafts: { a: draft(demo.a), b: draft(demo.b[version]) }, version })
}
export function pick(slot: Slot, side: SideText) {
  change({ picked: { ...get().picked, [slot]: side } })
}
export function swap() {
  const { mode, picked, drafts } = get()
  change(mode === 'paste' ? { drafts: { a: drafts.b, b: drafts.a }, version: null } : { picked: { a: picked.b, b: picked.a } })
}
export function setUrl(url: string) { set({ url, error: '', notice: '' }) }
export async function fetchPage(more = false) {
  const { url, page, fetching } = get()
  if (fetching) return
  const questionUrl = canonicalQuestionUrl(url)
  if (!questionUrl) return report('请填写知乎问题链接，例如 https://www.zhihu.com/question/42。')
  if (more && (!page || page.questionUrl !== questionUrl || page.nextOffset === undefined || page.pagingIncomplete || page.isEnd)) return
  set({ fetching: true, error: '', notice: '' })
  try {
    const next = await reply(api().answers({ questionUrl, offset: more ? page!.nextOffset : 0 }))
    const items = new Map<string, SideText>()
    for (const side of [...(more ? page!.items : []), ...next.items]) items.set(side.answerId ?? side.fingerprint, side)
    set({ page: { ...next, items: [...items.values()] } })
  } catch (e) { report(e) } finally { set({ fetching: false }) }
}

export async function runCompare() {
  const { mode, drafts, picked, progress, revision } = get()
  if (progress) return
  set({ progress: '正在整理两侧文字…', error: '', notice: '' })
  async function prepare(slot: Slot) {
    const source = mode === 'question' ? picked[slot] : null
    if (mode === 'question' && !source) throw new Error('请为甲、乙各选一篇回答。')
    const input = drafts[slot]
    const side = await reply(api().prepare(source
      ? { text: source.paragraphs.join('\n'), kind: source.kind, provider: source.provider }
      : { text: input.text, kind: input.kind, provider: input.kind === 'excerpt' ? input.provider : undefined }))
    return { ...source, ...side }
  }
  let slow: ReturnType<typeof setTimeout> | undefined
  try {
    const [a, b] = await Promise.all([prepare('a'), prepare('b')])
    set({ progress: comparing })
    slow = setTimeout(() => { if (get().progress === comparing) set({ progress: waiting }) }, SLOW_MS)
    const result = await reply(api().run({ contract: COMPARE_CONTRACT, a, b }))
    set({ current: { a, b, result }, resultRevision: revision })
  } catch (e) { report(e) } finally { clearTimeout(slow); set({ progress: '' }) }
}
// The main process gives up after 150 s (src/main/compare.ts); when the primary model fails the service falls back to GLM.
const comparing = '正在对照并核对引文…', SLOW_MS = 20000
const waiting = '仍在对照。主模型繁忙时会改用备用模型，最长约两分半钟，请稍候…'
export async function openAnswer(url: string) {
  try { await reply(api().openAnswer(url)) } catch (e) { report(e) }
}
export async function showHistory() {
  set({ panel: 'history', history: null, notice: '', error: '' })
  try { set({ history: await reply(api().saved.list()) }) } catch (e) { report(e) }
}
export async function openSaved(key: string) {
  try {
    const archive = await reply(api().saved.get(key))
    if (get().panel === 'history') set({ archive, panel: null, error: '', notice: '' })
  } catch (e) { report(e) }
}
export const returnToInputs = () => set({ archive: null, error: '', notice: '' })
export async function deleteSaved(key: string) {
  try {
    await reply(api().saved.delete(key))
    set(s => ({ history: s.history?.filter(row => row.key !== key) ?? null, archive: s.archive?.result.key === key ? null : s.archive }))
  } catch (e) { report(e) }
}

let loadingNotes = false
export async function loadNotes() {
  if (get().pins || loadingNotes) return
  loadingNotes = true
  try { set({ pins: (await reply(api().notebook.get())).pins, noteError: '' }) }
  catch (e) { set({ noteError: message(e) }) } finally { loadingNotes = false }
}
// Only one snapshot writes at a time. While it is in flight, keep editing the latest one.
let savingNotes = false
export async function savePins(pins: ComparePin[]) {
  if (!get().pins) return
  set({ pins, noteError: '' })
  if (savingNotes) return
  savingNotes = true
  try {
    let snapshot
    do {
      snapshot = get().pins!
      await reply(api().notebook.set({ version: 1, pins: snapshot }))
    } while (snapshot !== get().pins)
  } catch (e) { set({ noteError: message(e) }) } finally { savingNotes = false }
}
export async function exportNotes(text: string) {
  try {
    const result = await reply(api().notebook.export('对照笔记.md', text))
    if ('path' in result) notify('已导出对照笔记至 ' + result.path)
  } catch (e) { report(e) }
}
