// The backend's JSON as the screens read it: hkg-graph/2.1 from the built-in backend (src/shared/pins.ts), and the
// older 1.1 (0.6.x) and 2.0 graphs of earlier runs and development samples. Parser 0.3.2 · IR 0.3.
// Screens use these types only; if a later backend changes a format, adjust here, in lib/data.ts and lib/browse.ts.
export type Format = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'image' | 'text' | 'csv'

export interface ManifestDoc {
  doc_id: string; file: string; format: Format; role: 'material' | 'questions' | string; status: string
  sha256: string; ir: string; view: string; stats: Record<string, number>; scale: string
  aigc_labels: number; warnings: number; review: string[]
}
export interface VisionTask {
  task_id: string; doc_id: string; source: string; dir: string; task_file: string; tiles: number
  done: boolean; problems: string[]; result_file: string; merged: Record<string, number> | null
}
export interface Manifest {
  parser_version: string; ir_version: string; generated_at: string
  documents: ManifestDoc[]; vision_tasks: VisionTask[]; skipped: { file: string; reason: string }[]
  summary: { documents: number; ok: number; failed: number; skipped: number; question_sets: number; formats: Record<string, number>; vision_tasks: number; vision_done: number; vision_pending: number; review_items: number; output_files: number }
}
export interface TaskJson { task_id: string; source: string; source_sha256: string; tiles: { tile: string; file: string; box: [number, number, number, number]; scale: number }[] }

export interface Alias { name: string; observed_in?: string[]; declared_for?: string[]; docs?: string[]; evidence?: string[] }
export interface Entity {
  id: string; type: string; type_label: string; name: string; aliases: Alias[]
  attributes?: { name: string; value: string; doc?: string; evidence?: string[] }[]
  codes?: { code: string; scheme?: string; doc?: string; evidence?: string[] }[]
  kind_labels?: string[]; docs: string[]; formats: string[]; mention_count: number
}
export interface Relation {
  id: string; type: string; label: string; source: string; target: string; directed: boolean
  status: 'confirmed' | 'derived' | 'proposed' | string; bases?: string[]; evidence: string[]; docs?: string[]
  direction_confirmed?: boolean; attributes?: Record<string, unknown>
}
export interface DateCandidate { value: string; role?: string; docs?: string[]; evidence?: string[] }
/** hkg-graph/2.1 assertion fields (field spec v1 §9). Absent in older graphs; omitted lists read as empty. */
export interface Speaker { text: string; entity?: string | null; evidence?: string[] }
export type Basis = string | { rule: string; evidence?: string[]; scope?: { text?: string }; value?: string }[]
export interface Assertion {
  realization?: string; qualifiers?: string[]; veracity?: string; record_status?: string
  reported_by?: Speaker[]; assessed_by?: Speaker[]; action?: { kind: string; label?: string; raw?: string }
  assertion_basis?: Record<string, Basis>
}
export interface GraphEvent extends Assertion {
  id: string; type: string; type_label: string; title: string; subjects: string[]; evidence: string[]
  date?: string | null; precision?: string; date_role?: string; status?: string; docs?: string[]
  date_end?: string; date_basis?: string; date_candidates?: DateCandidate[]; date_conflict?: boolean; modality?: string
  mentioned?: string[]; recorded_dates?: DateCandidate[]; planned_dates?: DateCandidate[]; identifiers?: string[]
  descriptions?: { text: string; source?: string; doc?: string; evidence?: string[] }[]
  planned_events?: string[]; actual_events?: string[]; cause_only?: boolean
}
/** As the file has it. hkg-graph/2.0 drops `file` and `format` (they follow from `doc`); evidenceMap fills them in. */
export interface EvidenceRaw { id: string; doc: string; file?: string; format?: Format; cite: string; quote: string; kind: string; loc?: Record<string, unknown>; flags?: string[] }
export interface Evidence extends EvidenceRaw { file: string; format: Format }
export interface Uncertain { id?: string; kind: string; text?: string; entities?: string[]; evidence?: string[] }
export interface Statement extends Assertion { id: string; kind: string; text: string; subjects?: string[]; evidence: string[]; doc?: string; types?: string[]; dates?: string[]; source_object?: string; [k: string]: unknown }
export interface Metric { id: string; subject?: string; metric: string; label: string; source_label?: string; value: number; unit?: string; raw?: string; period?: string; evidence: string[]; [k: string]: unknown }
export interface Identifier { value: string; status?: string; occurrences?: number; docs?: string[]; contexts: { kind: string; event?: string; date?: string | null; subjects?: string[]; title?: string; text?: string; label?: string; record_kind?: string; evidence?: string[] }[] }
export interface Conflict { id: string; kind: string; topic?: string; identifier?: string; claims?: { value: unknown; date?: string; docs?: string[]; evidence?: string[] }[]; [k: string]: unknown }
/** A table row as the builder read it; a field may carry unit conversions the builder made (with their basis). */
export interface TableRecord extends Assertion { id: string; table: string; row: number; kind?: string; cite?: string; evidence?: string[]; duplicate_of?: unknown; fields: { column: string; evidence?: string; text?: string; converted?: { value: number; unit: string; basis?: string }[] }[] }
/** A table remark (备注 column): a clue about its row, possibly linked to an event. */
export interface Note {
  id: string; text: string; evidence: string[]; doc?: string; table?: string; table_caption?: string; column?: string; row?: number
  row_subjects?: string[]; mentions?: string[]; status?: string; linked_event?: string; link_basis?: string; event_date?: string; caution?: string
}
export interface Graph {
  schema: string; generator: Record<string, unknown>; summary: Record<string, unknown>
  documents: { doc: string; file: string; format: Format; format_label?: string; role: string; fact_source: boolean }[]
  gaps: { doc?: string; file?: string; issue: string }[]
  entities: Entity[]; relations: Relation[]; events: GraphEvent[]; evidence: EvidenceRaw[]; uncertain: Uncertain[]
  statements?: Statement[]; metrics?: Metric[]; identifiers?: Identifier[]; conflicts?: Conflict[]; notes?: Note[]; records?: TableRecord[]
  /** hkg-graph/2.0: a reading guide and a question-oriented overview written by the backend */
  reading_guide?: unknown; overview?: Record<string, unknown>
  /** hkg-graph/2.1: rule name → one-sentence explanation, for every rule used in assertion_basis */
  assertion_rules?: Record<string, string>
}

/** A parsed block; `loc` is missing on some (docx header and footer, some image regions). */
export interface IrBlock { id: string; type: string; text?: string; cite: string; loc?: Record<string, any>; flags?: string[]; level?: number }
export interface IrTable {
  id: string; kind: string; title?: string; cite: string; loc?: Record<string, any>
  columns: { key: string; name: string }[]
  rows: { row: number; cite: string; cells: { col: string; text: string; cite: string }[]; flags?: string[] }[]
}
export interface IrDoc { ir_version: string; parser_version: string; doc: { doc_id: string; file: string; format: Format }; blocks: IrBlock[]; tables: IrTable[] }

/** Evidence by id. Graphs from hkg-graph/2.0 leave out `file`/`format`; they come from the document entry. */
export function evidenceMap(g: Graph): Map<string, Evidence> {
  const docs = new Map(g.documents.map(d => [d.doc, d]))
  return new Map(g.evidence.map(e => [e.id, { ...e, file: e.file ?? docs.get(e.doc)?.file ?? e.doc, format: e.format ?? docs.get(e.doc)?.format ?? 'text' }]))
}

/** Human text for any uncertain/notes entry (the backend emits strings or objects). */
export const textOf = (x: unknown): string => typeof x === 'string' ? x : (x && typeof x === 'object' && 'text' in x) ? String((x as { text: unknown }).text) : JSON.stringify(x)
