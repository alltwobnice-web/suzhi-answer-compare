// Project and run records as stored in <data>/projects/<id>/project.json (shared by main and renderer).
export interface Material { name: string; size: number; sha256: string; source: string; addedAt: string }
export type RunReason = 'parse' | 'vision' | 'rebuild' | 'sample'
export interface RunRecord { id: string; createdAt: string; reason: RunReason; parent?: string; backend: string; parser: string }
/** A graph built outside the app (e.g. a backend candidate), opened read-only for development. The project's
 *  single run holds copies of the graph and of its parse folder; the source files are only read. */
export interface SampleSource {
  graph: string
  sha256: string
  schema: string
  builder: string
  parser: string
  generatedAt?: string
  stage1: string
  importedAt: string
}
export interface Project {
  schema: 'suzhi-project/1'
  id: string
  name: string
  createdAt: string
  updatedAt: string
  materials: Material[]
  runs: RunRecord[]
  /** set for development samples: such a project cannot add materials, parse or build */
  sample?: SampleSource
}
export interface AddResult { added: Material[]; skipped: { path: string; reason: string }[] }
export interface AnswerEntry { id: string; question: string; at: string; file: string; ms: number }

/** Events the main process sends while a pipeline job runs. */
export interface JobProgress { project: string; run?: string; step: 'parse' | 'vision' | 'build'; done: number; total: number; doc?: string; format?: string; status?: string; file?: string; line?: string }
/** step 'demo' ends the 试用示例 job (parse, vision import and build in one); its run is the last one ('' if none) */
export interface JobDone { project: string; run: string; step: 'parse' | 'demo'; code: number | null; cancelled: boolean; error?: string }
