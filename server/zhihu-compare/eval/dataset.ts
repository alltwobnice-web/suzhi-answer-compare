import { normalizeText, type Relation, type SideText } from '../../../src/shared/compare.ts'
import { fingerprint, isRecord } from '../src/common.ts'
import { isRelation } from '../src/parse.ts'

type InputSide = Pick<SideText, 'paragraphs'> & Partial<Pick<SideText, 'kind' | 'provider' | 'questionUrl' | 'answerId'>>
interface Group { id: string; a: InputSide; b: InputSide; intended_relation: Relation; gold_draft: unknown }
interface Dataset {
  groups: Group[]
  demo?: { jia: InputSide; jia_gold_draft: unknown; yi: Record<string, InputSide & Pick<Group, 'intended_relation' | 'gold_draft'>> }
}

function side(input: InputSide): SideText {
  if (!Array.isArray(input.paragraphs) || !input.paragraphs.every(p => typeof p === 'string')) throw new Error('样例段落格式错误。')
  const paragraphs = normalizeText(input.paragraphs.join('\n'))
  const { kind = 'self_written', provider, questionUrl, answerId } = input
  return { kind, provider, questionUrl, answerId, paragraphs, fingerprint: fingerprint(paragraphs) }
}

export function groups(set: Dataset, demo: boolean, only?: string[]) {
  const list = [...set.groups]
  if (demo && set.demo) {
    for (const version of ['v1', 'v2', 'v3']) {
      const b = set.demo.yi[version]
      list.push({ id: 'demo_' + version, a: set.demo.jia, b, intended_relation: b.intended_relation,
        gold_draft: { a: set.demo.jia_gold_draft, b: b.gold_draft } })
    }
  }
  const selected = list.filter(g => !only || only.includes(g.id))
  const ids = new Set(selected.map(g => g.id))
  if (!selected.length || ids.size !== selected.length || only?.some(id => !ids.has(id))) throw new Error('组号不存在或重复。')
  return selected.map(g => {
    if (!/^[\w-]+$/u.test(g.id)) throw new Error('组号必须能用作文件名。')
    return { ...g, a: side(g.a), b: side(g.b) }
  })
}

// Accept per-ID gold records or a groups array; a single selected group can use its gold_draft object directly.
export function goldFor(group: Group, external: unknown, single: boolean) {
  let entry: unknown = group.gold_draft
  if (external !== undefined) {
    const entries = isRecord(external) && external.groups !== undefined ? external.groups : external
    entry = Array.isArray(entries) ? entries.find(e => e?.id === group.id) : isRecord(entries) ? entries[group.id] : undefined
    if (!entry && single && isRecord(external) && ('a' in external || 'addressed' in external || 'relation' in external)) entry = external
    if (!isRecord(entry)) throw new Error(group.id + ' 缺少外部金标。')
  }
  const gold = isRecord(entry) && 'gold_draft' in entry ? entry.gold_draft : entry
  const explicit = (isRecord(entry) ? entry.relation ?? entry.intended_relation : undefined)
    ?? (isRecord(gold) ? gold.relation ?? gold.intended_relation : undefined)
  const relation = explicit ?? group.intended_relation
  if (!isRelation(relation)) throw new Error(group.id + ' 的金标关系无效。')
  return { gold, relation, relationSource: external !== undefined && explicit !== undefined ? '外部金标' : '样例草稿' }
}
