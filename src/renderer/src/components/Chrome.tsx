import { Fragment, useLayoutEffect, useRef } from 'react'
import { Icon } from './Icons'
import { useApp, type View } from '../state/store'
import { PINS } from '../../../shared/pins'
import { fmtTime } from '../lib/ui'
import { api } from '../lib/api'
import { useGraphSize, CONTEXT } from './SizePanel'
import type { AppInfo, IntegrityReport } from '../../../shared/types'

type St = 'done' | 'wait' | 'warn' | 'idle' | 'run'
function Glyph({ st }: { st: St }) {
  if (st === 'done') return <span className="glyph done"><Icon id="i-check" /></span>
  if (st === 'warn') return <span className="glyph warn" style={{ font: '800 10px/1 var(--sans)' }}>!</span>
  return <span className={`glyph ${st}`} />
}

/** Stage status, count and tooltip for the process rail, derived from the current run. */
function useStations(): { v: View; label: string; st: St; count?: number; tip: string }[] {
  const { project, run, job } = useApp()
  const m = run?.manifest, g = run?.graph
  const tasks = m?.vision_tasks ?? []
  const pending = tasks.filter(t => !t.done), rejected = pending.filter(t => t.problems.length)
  return [
    { v: 'materials', label: '材料', count: project?.sample ? m?.summary.documents : project?.materials.length, st: job?.kind === 'parse' ? 'run' : m ? (m.summary.failed ? 'warn' : 'done') : 'idle', tip: m ? `${m.summary.ok}/${m.summary.documents} 份已解析 · 需复核 ${m.summary.review_items} 项` : '尚未解析' },
    { v: 'vision', label: '视觉', count: pending.length || undefined, st: job?.kind === 'vision' ? 'run' : !m ? 'idle' : rejected.length ? 'warn' : pending.length ? 'wait' : 'done', tip: !m ? '尚未解析' : tasks.length === 0 ? '没有图片，不需要视觉任务' : pending.length ? `${pending.length} 个视觉任务等待平台识别结果` : '视觉结果已全部合并' },
    { v: 'graph', label: '图谱', st: job?.kind === 'build' ? 'run' : !g ? 'idle' : g.gaps.length ? 'warn' : 'done', tip: !g ? '尚未建图' : g.gaps.length ? `已构建 · ${g.gaps.length} 个缺口` : '已构建' },
    { v: 'browse', label: '检索', st: 'idle', tip: g ? '按名称、别名、编号或事件检索图谱，查看每条内容的出处' : '建图后可检索' },
    { v: 'export', label: '导出', st: 'idle', tip: g ? '导出图谱与运行清单' : '建图后可导出' }
  ]
}

export function TitleBar({ dark, onToggleTheme }: { dark: boolean; onToggleTheme: () => void }) {
  const { project, view, go, closeProject } = useApp()
  const stations = useStations()
  // The compare page is not part of the graph workflow: it shows neither the project switcher nor the process rail.
  const compare = view === 'compare'
  const rail = useRef<HTMLElement>(null), ind = useRef<HTMLSpanElement>(null), first = useRef(true)
  useLayoutEffect(() => {
    const on = rail.current?.querySelector<HTMLElement>('.st.on'), el = ind.current
    // Without a rail (compare page) the next rail mounts fresh, so it should appear in place rather than slide in.
    if (!el) { first.current = true; return }
    if (!on) { el.style.opacity = '0'; return }
    if (first.current) { el.style.transition = 'none'; first.current = false }
    el.style.opacity = '1'; el.style.width = on.offsetWidth + 'px'; el.style.transform = `translateX(${on.offsetLeft}px)`
    requestAnimationFrame(() => { el.style.transition = '' })
  })
  return (
    <header className="tb">
      <div className="tb-l">
        <button className="brand" onClick={closeProject} title="所有项目"><Icon id="i-mark" className="mark" /><span className="brand-name">溯知</span></button>
        {!compare && <><span className="tb-sep" />
          <button className="proj-sw" onClick={closeProject} title="切换项目"><span>{project ? project.name : '选择或新建项目'}</span><Icon id="i-chev-down" /></button></>}
      </div>
      {compare ? <span /> : <nav className="rail" ref={rail} aria-label="处理流程">
        <span className="rail-ind" ref={ind} />
        {stations.map((s, i) => (
          <Fragment key={s.v}>
            {i > 0 && <span className="st-sep"><Icon id="i-chev-right" /></span>}
            <button className={'st' + (view === s.v ? ' on' : '')} disabled={!project} onClick={() => go(s.v)} title={project ? s.tip : '先打开一个项目'}>
              <Glyph st={project ? s.st : 'idle'} /><span className="st-label">{s.label}</span>{project && s.count != null && <span className="st-count num">{s.count}</span>}
            </button>
          </Fragment>
        ))}
      </nav>}
      <div className="tb-r">
        <button className={'icon-btn' + (view === 'compare' ? ' on' : '')} onClick={() => go('compare')} title="知乎回答对照" aria-label="知乎回答对照"><Icon id="i-layers" /></button>
        <button className={'icon-btn' + (view === 'system' ? ' on' : '')} onClick={() => go('system')} title="系统检查与后端核验"><Icon id="i-shield" /></button>
        <button className="icon-btn" onClick={onToggleTheme} title="切换浅色 / 深色" aria-label="切换浅色 / 深色"><Icon id={dark ? 'i-sun' : 'i-moon'} /></button>
      </div>
    </header>
  )
}

export function StatusBar({ info, integrity }: { info: AppInfo | null; integrity: IntegrityReport | null }) {
  const { project, run, job, go, cancel, openSize, notes, notesOpen, showNotes, view } = useApp()
  const { size } = useGraphSize()
  const s = run?.graph?.summary as Record<string, number> | undefined
  const p = job?.progress, sample = project?.sample
  return (
    <footer className="sb">
      {/* The locked graph backend is not used by the compare page, so its seal is not shown there. */}
      {view !== 'compare' && <button className={'sb-item ' + (integrity ? (integrity.ok ? 'sb-seal' : 'sb-bad') : '')} onClick={() => go('system')} title="后端文件按锁定清单核验">
        <Icon id={integrity && !integrity.ok ? 'i-alert' : 'i-shield'} />
        后端 {PINS.backendVersion} · {PINS.freeze} · {integrity ? (integrity.ok ? `${integrity.backend.ok}/${integrity.backend.total} 一致` : '核验未通过') : '核验中…'}
      </button>}
      {run && (sample
        ? <span className="sb-item sb-sample" title={sample.graph}><Icon id="i-layers" />外部图谱 · {sample.builder} · 只读</span>
        : <span className="sb-item hide-sm"><Icon id="i-clock" />运行 #{run.index} · {fmtTime(run.record.createdAt)}</span>)}
      {s && <span className="sb-item hide-sm num">实体 {s.entities} · 关系 {s.relations} · 事件 {s.events} · 证据 {s.evidence}</span>}
      {size && <button className="sb-item sb-size num" onClick={openSize} title="图谱 JSON 的体积：各部分占多少，粗估 token 与 1M 上下文"><Icon id="i-gauge" />≈ {(size.compact.tokens / 10000).toFixed(1)} 万 token · {Math.round(size.compact.tokens / CONTEXT * 100)}% / 1M</button>}
      {project && <button className={'sb-item' + (notesOpen ? ' on' : '')} onClick={() => showNotes(!notesOpen)} title="证据笔记"><Icon id="i-notebook" />笔记 {notes.length}</button>}
      {job && (
        <span className="sb-task">
          {job.label}{p?.total ? ` ${p.done}/${p.total}` : '…'}{p?.file ? ` · ${p.file}` : ''}
          <span className="sb-bar"><i style={{ width: p?.total ? `${(p.done / p.total) * 100}%` : '35%' }} /></span>
          {job.cancellable && <button className="sb-item" onClick={() => void cancel()}>取消</button>}
        </span>
      )}
      <span className="sb-grow" />
      <button className="sb-item" onClick={() => window.suzhi.openLogs()} title="应用本地日志，不是 TeleAgent 原生日志"><Icon id="i-log" />本地日志</button>
      <span className="sb-item hide-sm">溯知 {info?.appVersion ?? ''}{info && !info.packaged ? ' · 开发版' : ''}</span>
    </footer>
  )
}

/** Last folders of a long path, for display (the full path is in the tooltip). */
const tailPath = (p: string, n = 3) => { const parts = p.split(/[\\/]/); return parts.length > n + 1 ? '…\\' + parts.slice(-n - 1).join('\\') : p }

/** On every page of a development sample: its recorded version, import origin and read-only mode. */
export function SampleBanner() {
  const { project, toast } = useApp()
  const s = project?.sample
  if (!project || !s) return null
  return (
    <div className="sample-bar" role="note">
      <Icon id="i-layers" /><b>开发样例</b>
      <span className="sample-what">外部图谱 {s.builder} · {s.schema} · 从应用外导入 · 只读</span>
      <span className="sample-src mono" title={s.graph}>{tailPath(s.graph)}</span>
      <button className="link" onClick={() => void api.revealSample(project.id).catch(e => toast(String((e as Error).message), 'i-alert'))}>显示来源</button>
    </div>
  )
}

/** Shown on project pages when the startup integrity check failed: the pipeline stays locked. */
export function IntegrityBanner() {
  const { integrityOk, go } = useApp()
  if (integrityOk !== false) return null
  return <div className="vnote bad"><Icon id="i-alert" /><div><b>后端核验未通过，已停止解析和建图。</b> 已有的运行结果仍可查看和导出。请重新安装应用；开发环境运行 npm run setup。<button className="link" onClick={() => go('system')}>查看核验详情 <Icon id="i-arrow-right" /></button></div></div>
}

export function Toasts() {
  const toasts = useApp(s => s.toasts)
  return <div className="toasts" aria-live="polite">{toasts.map(t => <div key={t.id} className="toast"><Icon id={t.icon} /><span>{t.text}</span></div>)}</div>
}
