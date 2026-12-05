import type { AppInfo, IntegrityReport, PythonInfo, ToolProbe } from '../shared/types'
import type { AnswersPage, AnswersRequest, ApiError, CompareRequest, CompareResult, SideText } from '../shared/compare'
import type { CompareNotebook, ComparisonSummary, SavedComparison } from '../shared/compareNotebook'

type Reply<T> = Promise<T | ApiError>
export type PrepareInput = Pick<SideText, 'kind' | 'provider'> & { text: string }

export interface SuzhiApi {
  compare: {
    prepare(input: PrepareInput): Reply<SideText>
    answers(request: AnswersRequest): Reply<AnswersPage>
    run(request: CompareRequest): Reply<CompareResult>
    openAnswer(url: string): Reply<{ ok: true }>
    saved: {
      list(): Reply<ComparisonSummary[]>
      get(key: string): Reply<SavedComparison>
      delete(key: string): Reply<{ ok: true }>
    }
    notebook: {
      get(): Reply<CompareNotebook>
      set(book: CompareNotebook): Reply<{ ok: true }>
      export(name: string, text: string): Reply<{ canceled: true } | { path: string }>
    }
  }
  info(): Promise<AppInfo>
  integrity(): Promise<IntegrityReport>
  python(): Promise<PythonInfo>
  tools(): Promise<ToolProbe[]>
  setTheme(mode: 'system' | 'light' | 'dark'): Promise<void>
  openLogs(): Promise<void>
  selftestDone(summary: unknown): void
  projects: {
    list(): Promise<unknown>
    create(name: string): Promise<unknown>
    get(id: string): Promise<unknown>
    delete(id: string): Promise<unknown>
    openSample(): Promise<unknown>
    demoInfo(): Promise<unknown>
    demo(): Promise<unknown>
    revealSample(id: string): Promise<unknown>
    addFiles(id: string, paths?: string[]): Promise<unknown>
  }
  pipeline: {
    parse(id: string): Promise<unknown>
    importVision(id: string, parentRun: string, taskId: string): Promise<unknown>
    build(id: string, run: string): Promise<unknown>
    cancel(id: string): Promise<unknown>
  }
  readRun(id: string, run: string, rel: string): Promise<unknown>
  /** The file's bytes unparsed (null when it does not exist), for parsing off the page's thread. */
  readRunBytes(id: string, run: string, rel: string): Promise<Uint8Array | null | { error: string }>
  /** Size of the run's graph by section (shared/graphSize.ts). */
  graphSize(id: string, run: string): Promise<unknown>
  /** Pick another graph file and measure it, to compare with. */
  pickSizeBase(): Promise<unknown>
  notebook: {
    get(id: string): Promise<unknown>
    set(id: string, nb: unknown): Promise<unknown>
    /** Save Markdown where the user chooses; `name` is the suggested file name. */
    export(id: string, name: string, text: string): Promise<unknown>
  }
  revealRun(id: string, run: string, rel: string): Promise<unknown>
  openMaterial(id: string, name: string): Promise<unknown>
  exportPlan(id: string, run: string): Promise<unknown>
  exportRun(id: string, run: string, keys: string[]): Promise<unknown>
  revealExport(): Promise<unknown>
  on(channel: 'job:progress' | 'job:done', cb: (payload: unknown) => void): () => void
  pathForFile(file: File): string
  pickFiles(): Promise<string[]>
}

declare global {
  interface Window {
    suzhi: SuzhiApi
  }
}
