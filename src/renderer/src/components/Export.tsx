import { useEffect, useState } from 'react'
import { Icon } from './Icons'
import { useApp } from '../state/store'
import { fmtBytes } from '../lib/ui'

type Key = 'graph' | 'answers' | 'manifest' | 'log' | 'stage1' | 'materials'
interface PlanItem { key: Key; files: { rel: string; bytes: number }[]; bytes: number }
const OPTS: { key: Key; t: string; d: string; on: boolean }[] = [
  { key: 'graph', t: '知识图谱', d: 'knowledge_graph.json（后端原文件）、建图说明与审阅任务', on: true },
  // Runs made by 0.1.x may hold answers from the old query engine; 0.2 no longer asks, so this shows only when they exist.
  { key: 'answers', t: '早期问答记录', d: '0.1 版应用用 query_graph 生成的原始 JSON 与 answers.md；0.2 起应用不再提问', on: true },
  { key: 'manifest', t: '运行清单', d: '运行记录 run.json，以及列出每个导出文件 SHA-256 与后端版本的 export_manifest.json', on: true },
  { key: 'log', t: '应用本地日志', d: 'app-log.jsonl 与本次运行的命令记录；这是本应用的日志，不是 TeleAgent 原生日志', on: true },
  { key: 'stage1', t: '阶段 1 输出', d: 'manifest、IR、阅读视图、视觉任务与结果', on: false },
  { key: 'materials', t: '材料副本', d: '项目中的材料副本，体积可能较大', on: false }
]

export function Export() {
  const { project, run, toast } = useApp()
  const [plan, setPlan] = useState<PlanItem[] | null>(null)
  const [on, setOn] = useState<Record<Key, boolean>>(() => Object.fromEntries(OPTS.map(o => [o.key, o.on])) as Record<Key, boolean>)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ dir: string; files: number; bytes: number } | null>(null)
  useEffect(() => { if (project && run) void window.suzhi.exportPlan(project.id, run.record.id).then(p => setPlan(p as PlanItem[])) }, [project, run])
  if (!project || !run?.manifest) return <div className="pane"><div className="pane-in"><div className="phead"><div><h1 className="h-display">导出</h1><p className="sub">解析并建图后可以导出。</p></div></div></div></div>
  if (project.sample) return (
    <div className="pane"><div className="pane-in"><div className="phead"><div>
      <div className="eyebrow">开发样例 · 只读</div><h1 className="h-display">导出</h1>
      <p className="sub">开发样例不导出：这里显示的是从应用外导入的图谱副本（只读），需要时请直接使用来源文件（{project.sample.graph}，SHA-256 {project.sample.sha256.slice(0, 12)}…）。导出只用于本应用内置后端生成的运行。</p>
    </div></div></div></div>)
  const item = (k: Key) => plan?.find(p => p.key === k)
  const opts = OPTS.filter(o => o.key !== 'answers' || (item('answers')?.files.length ?? 0) > 0).map(o => o.key === 'graph' && run.graph?.schema ? { ...o, d: `knowledge_graph.json（${run.graph.schema} 后端原文件）、建图说明与审阅任务` } : o)
  const total = opts.filter(o => on[o.key]).reduce((n, o) => n + (item(o.key)?.bytes ?? 0), 0)
  const keys = opts.filter(o => on[o.key] && (item(o.key)?.files.length ?? 0) > 0).map(o => o.key)
  const run_ = async () => {
    setBusy(true); setDone(null)
    try {
      const r = await window.suzhi.exportRun(project.id, run.record.id, keys) as { canceled?: boolean; dir?: string; files?: number; bytes?: number; error?: string }
      if (r.error) toast(`导出失败：${r.error}`, 'i-alert')
      else if (!r.canceled) { setDone({ dir: r.dir!, files: r.files!, bytes: r.bytes! }); toast(`已导出 ${r.files} 个文件`, 'i-check') }
    } finally { setBusy(false) }
  }
  const dirs = (files: { rel: string; bytes: number }[]) => {
    const groups = new Map<string, { rel: string; bytes: number }[]>()
    files.forEach(f => { const d = f.rel.includes('/') ? f.rel.slice(0, f.rel.indexOf('/') + 1) : ''; groups.set(d, [...(groups.get(d) ?? []), f]) })
    return groups
  }
  return (
    <div className="pane scroll">
      <div className="pane-in">
        <div className="phead"><div>
          <div className="eyebrow">第 5 步 · 交付</div>
          <h1 className="h-display">导出</h1>
          <p className="sub">把运行 #{run.index} 的结果导出到你选择的文件夹。会新建一个导出目录，不会改动项目里已有的运行目录。</p>
        </div></div>
        <div className="exp">
          <div className="card">{opts.map(o => {
            const it = item(o.key), empty = plan != null && !(it?.files.length)
            return (
              <button key={o.key} className={'xo' + (on[o.key] && !empty ? ' on' : '')} role="checkbox" aria-checked={on[o.key] && !empty} disabled={empty} onClick={() => setOn({ ...on, [o.key]: !on[o.key] })} style={empty ? { opacity: .5 } : undefined}>
                <span className="cb"><Icon id="i-check" /></span>
                <span><span className="t" style={{ display: 'block' }}>{o.t}</span><span className="d" style={{ display: 'block' }}>{empty ? '本次运行没有这部分内容' : o.d}</span></span>
                <span className="sz">{it ? `${it.files.length} 个 · ${fmtBytes(it.bytes)}` : '…'}</span>
              </button>)
          })}</div>
          <div className="card">
            <div className="card-h"><Icon id="i-folder" /><h3>导出预览</h3><span className="aside muted">实时</span></div>
            <div className="tree scroll" style={{ maxHeight: 420 }}>
              <div className="row"><Icon id="i-folder" /><span className="d">溯知导出_{project.name}_运行{run.index}_…/</span></div>
              {opts.filter(o => on[o.key]).flatMap(o => [...dirs(item(o.key)?.files ?? []).entries()].map(([d, fs]) => d
                ? <div key={o.key + d}><div className="row l2"><Icon id="i-folder" /><span className="d">{d}</span><span className="sz">{fs.length} 个文件</span></div>{fs.slice(0, 4).map(f => <div key={f.rel} className="row l3"><Icon id="i-file" /><span>{f.rel.slice(d.length)}</span><span className="sz">{f.bytes ? fmtBytes(f.bytes) : '生成'}</span></div>)}{fs.length > 4 && <div className="row l3 muted">… 另有 {fs.length - 4} 个</div>}</div>
                : fs.map(f => <div key={f.rel} className="row l2"><Icon id="i-file" /><span>{f.rel}</span><span className="sz">{f.bytes ? fmtBytes(f.bytes) : '生成'}</span></div>)))}
            </div>
            <div className="exp-foot"><span className="tot">共 <b className="num">{fmtBytes(total)}</b></span><button className="btn primary" disabled={busy || !keys.length} onClick={() => void run_()}><Icon id="i-download" />{busy ? '导出中…' : '导出到…'}</button></div>
            {done && <div className="expdone"><Icon id="i-check" /><div><b>已导出 {done.files} 个文件 · {fmtBytes(done.bytes)}</b><span style={{ wordBreak: 'break-all' }}>{done.dir}</span></div><button className="btn secondary sm" onClick={() => void window.suzhi.revealExport()}>在资源管理器中显示</button></div>}
          </div>
        </div>
      </div>
    </div>
  )
}
