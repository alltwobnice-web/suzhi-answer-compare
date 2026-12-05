// hkg-graph/2.1 assertion fields as the screens show them (field spec v1 §9): short labels for the states
// that are not the default, and the basis behind each field (the rule in words, the original words, the
// evidence ids). Pure, no React. Older graphs have none of these fields; callers fall back to the old ones.
import type { Assertion, GraphEvent, Speaker } from './model'

export type Tone = 'plan' | 'warn' | 'bad' | 'muted' | 'neutral' | 'ok'
export interface Pill { field: string; value: string; label: string; tone: Tone; tip: string }
/** A basis line, shaped like a card line (lib/browse.ts Line). */
export interface BasisLine { text: string; ev: string[]; sub?: string }

type Table = Record<string, [label: string, tone: Tone, tip: string]>
const REALIZATION: Table = {
  actual: ['已发生', 'neutral', '原文陈述该动作已发生；不代表外部核实'],
  planned: ['计划', 'plan', '计划、安排或义务，没有确认已执行'],
  forecast: ['预测', 'plan', '对未来结果的预测'],
  requested: ['请求', 'plan', '申请、请求或要求实施，没有确认已执行'],
  proposed: ['提议', 'plan', '建议或讨论中的方案，没有确认已执行'],
  // the wording often already carries the negation (“插件无法发布更新”), so the label names the form, not “未发生”
  negated: ['否定句', 'muted', '原文用否定句说该动作没有发生（如“并未到货”）；这是作者的断言，不是“被否认”'],
  hypothetical: ['假设', 'muted', '假设、条件或反事实中的动作'],
  question: ['问句', 'muted', '原文是在询问该动作是否发生'],
  unknown: ['未标明', 'neutral', '原文没有可判断的标记，请读证据原文；不表示可疑']
}
const QUALIFIER: Table = {
  cancelled: ['已取消', 'warn', '该动作或计划已取消'],
  pending: ['待条件', 'plan', '还在等前置条件或办理'],
  not_realized: ['尚未实现', 'warn', '原文明确写着尚未实现'],
  recurring: ['例行', 'neutral', '周期性安排；不表示每一次都已执行'],
  partial: ['部分', 'warn', '只执行了一部分']
}
const VERACITY: Table = {
  asserted: ['原文明述', 'neutral', '原文直接陈述，没有核实或转述标记；不代表外部证实'],
  confirmed: ['已核实', 'ok', '原文中对这条说法有明确的核实结论；不是本应用核实的'],
  denied: ['被否认', 'bad', '原文中对这条说法有明确的否定结论'],
  unverified: ['未证实', 'warn', '原文明示尚未证实、没有定论或结论冲突'],
  pending: ['待核实', 'warn', '原文明示在等待核实结论'],
  reported: ['转述', 'neutral', '这只是某一方的说法或传播内容']
}
const RECORD: Table = {
  actual: ['已执行', 'neutral', '本行明确记录该业务已执行'],
  planned: ['计划', 'plan', '本行属于待办或计划中的业务'],
  cancelled: ['已取消', 'warn', '本行对应的业务已取消'],
  invalid: ['作废', 'bad', '本行作废、无效或已冲销'],
  unknown: ['未标明', 'neutral', '本行没有足够的状态语境；不默认已执行']
}
const TABLE: Record<string, Table> = { realization: REALIZATION, qualifiers: QUALIFIER, veracity: VERACITY, record_status: RECORD }
export const FIELD_LABEL: Record<string, string> = { record_status: '记录状态', realization: '实现状态', qualifiers: '限定', veracity: '真伪状态', reported_by: '说话人', assessed_by: '评价者', action: '业务动作' }
const ORDER = Object.keys(FIELD_LABEL)

const who = (xs?: Speaker[]) => (xs ?? []).map(x => x.text).filter(Boolean).join('、')
const clip = (s: string, n = 60) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const label = (field: string, v: string) => TABLE[field]?.[v]?.[0] ?? v

/** True when the item carries any 2.1 assertion field. */
export const hasAssertions = (x: Assertion) => !!(x.realization || x.veracity || x.record_status)

/** Labels for an item, defaults left out: actual, asserted and an executed record carry none. A reported
 *  or evaluated claim names who said or judged it, as the text has it. */
export function pills(x: Assertion): Pill[] {
  const out: Pill[] = []
  const add = (field: string, v: string, suffix = '') => { const [l, tone, tip] = TABLE[field]?.[v] ?? [v, 'neutral' as Tone, v]; out.push({ field, value: v, label: l + suffix, tone, tip }) }
  if (x.record_status && x.record_status !== 'actual') add('record_status', x.record_status)
  if (x.realization && x.realization !== 'actual') add('realization', x.realization)
  for (const q of new Set(x.qualifiers ?? [])) add('qualifiers', q)
  if (x.veracity && x.veracity !== 'asserted') { const by = who(x.veracity === 'reported' ? x.reported_by : x.assessed_by); add('veracity', x.veracity, by ? ` · ${by}` : '') }
  return out
}

/** How a line should look: struck through only when the source refutes the claim (denied); a line the source
 *  says did not happen, or was cancelled or voided, keeps its words readable (they often say so themselves, and a
 *  strike would read as the opposite) and gets a grey dot; a hollow dot for not yet executed. */
export function lineState(ps: Pill[]): 'denied' | 'negated' | 'planned' | undefined {
  if (ps.some(p => p.field === 'veracity' && p.value === 'denied')) return 'denied'
  if (ps.some(p => (p.field === 'realization' && p.value === 'negated') || (p.field === 'qualifiers' && p.value === 'cancelled') || (p.field === 'record_status' && (p.value === 'cancelled' || p.value === 'invalid')))) return 'negated'
  if (ps.some(p => p.tone === 'plan')) return 'planned'
  return undefined
}

/** Graph-node state of an event: from the 2.1 fields when present, otherwise from the old status fields. */
export function eventState(v: GraphEvent): 'plan' | 'neg' | undefined {
  if (hasAssertions(v)) { const s = lineState(pills(v)); return s === 'negated' || s === 'denied' ? 'neg' : s === 'planned' ? 'plan' : undefined }
  return v.status === 'planned' || v.date_role === 'planned' || v.modality === 'forecast' ? 'plan' : undefined
}

/** The basis of every field the item carries, in a fixed order: what was decided, the rule in words (from the
 *  graph's assertion_rules, with the rule name), the original words when given, and the evidence. A basis
 *  written as a bare rule name uses the item's own evidence (spec §9.6). */
export function basisLines(x: Assertion & { evidence?: string[] }, rules: Record<string, string> = {}): BasisLine[] {
  const b = x.assertion_basis ?? {}, out: BasisLine[] = []
  const value = (field: string, item?: string): string => {
    if (field === 'qualifiers') return item ? label(field, item) : (x.qualifiers ?? []).map(q => label(field, q)).join('、')
    if (field === 'reported_by') return who(x.reported_by) || '未识别出明示的说话人'
    if (field === 'assessed_by') return who(x.assessed_by) || '未识别出明示的评价者'
    if (field === 'action') return x.action ? [x.action.label, x.action.raw && x.action.raw !== x.action.label ? `原文「${x.action.raw}」` : ''].filter(Boolean).join(' · ') || x.action.kind : ''
    const v = (x as Record<string, unknown>)[field]
    return typeof v === 'string' ? label(field, v) : ''
  }
  for (const field of [...ORDER, ...Object.keys(b).filter(k => !ORDER.includes(k))]) {
    const raw = b[field]; if (!raw) continue
    const items = typeof raw === 'string' ? [{ rule: raw, evidence: x.evidence ?? [] }] : raw
    for (const it of items) out.push({
      text: `${FIELD_LABEL[field] ?? field}：${value(field, 'value' in it ? it.value : undefined)}`,
      ev: it.evidence ?? x.evidence ?? [],
      sub: [rules[it.rule] ? `${rules[it.rule]}（${it.rule}）` : it.rule, 'scope' in it && it.scope?.text ? `原文「${clip(it.scope.text)}」` : ''].filter(Boolean).join(' · ')
    })
  }
  return out
}

/* ------------------------------------------------------------------ legend */

/** The four labels a reader most often has to ask about, and the field values each one stands for. */
export const KEY_LABELS: { key: string; label: string; tone: Tone; values: string[] }[] = [
  { key: 'planned', label: '计划', tone: 'plan', values: ['realization:planned', 'record_status:planned'] },
  { key: 'negated', label: '否定句', tone: 'muted', values: ['realization:negated'] },
  { key: 'unknown', label: '未标明', tone: 'neutral', values: ['realization:unknown', 'record_status:unknown'] },
  { key: 'denied', label: '被否认', tone: 'bad', values: ['veracity:denied'] }
]
export interface LegendRow { key: string; label: string; tone: Tone; tip: string; n: number }
export interface Legend { key: (LegendRow & { values: string[] })[]; other: { field: string; rows: LegendRow[] }[]; items: number }

/** How often each label occurs in the graph's events, statements and table records (as `field:value`), for the
 *  legend: the four key labels always, any other label only when this graph uses it. */
export function legend(items: Assertion[]): Legend {
  const n = new Map<string, number>(), add = (k: string) => n.set(k, (n.get(k) ?? 0) + 1)
  let with21 = 0
  for (const x of items) {
    if (!hasAssertions(x)) continue
    with21++
    if (x.realization) add('realization:' + x.realization)
    if (x.record_status) add('record_status:' + x.record_status)
    if (x.veracity) add('veracity:' + x.veracity)
    for (const q of new Set(x.qualifiers ?? [])) add('qualifiers:' + q)
  }
  const keyed = new Set(KEY_LABELS.flatMap(k => k.values)), defaults = new Set(['realization:actual', 'veracity:asserted', 'record_status:actual'])
  return {
    key: KEY_LABELS.map(k => ({ ...k, tip: '', n: k.values.reduce((s, v) => s + (n.get(v) ?? 0), 0) })),
    other: Object.entries(TABLE).map(([field, t]) => ({
      field: FIELD_LABEL[field] ?? field,
      rows: Object.entries(t).map(([v, [label, tone, tip]]) => ({ key: `${field}:${v}`, label, tone, tip, n: n.get(`${field}:${v}`) ?? 0 }))
        .filter(r => r.n > 0 && !keyed.has(r.key) && !defaults.has(r.key))
    })).filter(g => g.rows.length),
    items: with21
  }
}
