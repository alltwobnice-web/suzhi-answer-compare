// Application log: one JSON object per line in <logs>/app-log.jsonl.
// This is the app's own local log. It is not, and does not replace, the TeleAgent native log.
import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'

const MAX_BYTES = 5 * 1024 * 1024

export class AppLog {
  readonly file: string
  private queue: Promise<void> = Promise.resolve()

  constructor(readonly dir: string) {
    this.file = join(dir, 'app-log.jsonl')
  }

  write(event: string, data: Record<string, unknown> = {}): Promise<void> {
    const line = JSON.stringify({ ts: new Date().toISOString(), event, ...data }) + '\n'
    this.queue = this.queue.then(async () => {
      await mkdir(this.dir, { recursive: true })
      try {
        if ((await stat(this.file)).size > MAX_BYTES) await rename(this.file, join(this.dir, 'app-log.1.jsonl'))
      } catch { /* first write */ }
      await appendFile(this.file, line, 'utf8')
    }).catch(() => undefined)
    return this.queue
  }
}

/** Keep log entries readable: long tool output is cut to its last lines. */
export function tail(text: string, lines = 20): string {
  const all = text.split('\n')
  return all.length <= lines ? text : ['…', ...all.slice(-lines)].join('\n')
}
