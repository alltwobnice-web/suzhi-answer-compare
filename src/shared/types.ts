// Types shared by the main process, the preload bridge and the renderer.
export type Tool = 'parse' | 'build'

export interface FileCheck {
  total: number
  ok: number
  missing: string[]
  mismatched: string[]
  /** files present on disk but not in the lock; reported, not fatal */
  extra: string[]
}

export interface IntegrityReport {
  ok: boolean
  checkedAt: string
  ms: number
  errors: string[]
  backend: FileCheck & { lockOk: boolean; lockSha256: string; version: string }
  python: FileCheck & { lockOk: boolean; lockSha256: string; version: string }
}

export interface PythonInfo {
  ok: boolean
  version?: string
  executable?: string
  isolated?: boolean
  error?: string
}

export interface RunResult {
  tool: Tool
  args: string[]
  cwd: string
  code: number | null
  ms: number
  stdout: string
  stderr: string
  cancelled: boolean
  timedOut: boolean
  error?: string
}

export interface ToolProbe {
  tool: Tool
  script: string
  ok: boolean
  output: string
  ms: number
}

export interface AppInfo {
  appVersion: string
  electron: string
  packaged: boolean
  selfTest: boolean
  paths: { resources: string; data: string; logs: string; runs: string }
  /** true once, right after the window was reloaded because its page process had died */
  recovered?: boolean
}
