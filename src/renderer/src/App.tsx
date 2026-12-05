import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { IconSprite, Icon } from './components/Icons'
import { TitleBar, StatusBar, Toasts, SampleBanner } from './components/Chrome'
import { Diagnostics } from './components/Diagnostics'
import { Home } from './components/Home'
import { Compare } from './components/Compare'
import { Materials } from './components/Materials'
import { Vision } from './components/Vision'
import { GraphView } from './components/GraphView'
import { Browse } from './components/Browse'
import { Export } from './components/Export'
import { LegendPop } from './components/StateLegend'
import { SizePanel } from './components/SizePanel'
import { Notebook } from './components/Notebook'
import { useApp, type View } from './state/store'
import type { AppInfo, IntegrityReport, PythonInfo, ToolProbe } from '../../shared/types'

type ThemeMode = 'system' | 'light' | 'dark'
const readTheme = (): ThemeMode => { try { return (localStorage.getItem('suzhi.theme') as ThemeMode) || 'system' } catch { return 'system' } }

/** Keeps a rendering error inside one screen instead of blanking the app. */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  render() {
    if (!this.state.error) return this.props.children
    return <div className="pane"><div className="pane-in"><div className="reasonbox" style={{ marginTop: 40 }}><span className="big"><Icon id="i-alert" /></span><div><h4>这个页面显示时出错</h4><p>已保留你的项目和运行结果。错误信息：{this.state.error.message}</p><button className="btn secondary sm" style={{ marginTop: 10 }} onClick={() => this.setState({ error: null })}>重新显示</button></div></div></div></div>
  }
}

/** Re-mounts its child with a short fade when the view changes. */
function ViewFrame({ view, children }: { view: View; children: ReactNode }) {
  return <section key={view} className="view on enter"><Boundary>{children}</Boundary></section>
}


export function App() {
  const [theme, setTheme] = useState<ThemeMode>(readTheme)
  const [sysDark, setSysDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const dark = theme === 'system' ? sysDark : theme === 'dark'
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)'), f = () => setSysDark(m.matches)
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [])
  useEffect(() => {
    if (theme === 'system') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = theme
    try { localStorage.setItem('suzhi.theme', theme) } catch { /* storage unavailable */ }
    void window.suzhi.setTheme(theme)
  }, [theme])

  const view = useApp(s => s.view)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null)
  const [python, setPython] = useState<PythonInfo | null>(null)
  const [tools, setTools] = useState<ToolProbe[] | null>(null)
  const [busy, setBusy] = useState(false)
  const reported = useRef(false)

  const check = useCallback(async () => {
    setBusy(true); setIntegrity(null); setPython(null); setTools(null)
    const i = await window.suzhi.info(); setInfo(i)
    if (i.recovered) useApp.getState().toast('界面刚才意外退出，已自动重新载入；项目和运行结果都保存在磁盘上，没有受影响', 'i-alert')
    const ig = await window.suzhi.integrity(); setIntegrity(ig); useApp.setState({ integrityOk: ig.ok })
    const py = await window.suzhi.python(); setPython(py)
    const tl = await window.suzhi.tools(); setTools(tl)
    setBusy(false)
    if (i.selfTest && !reported.current) {
      reported.current = true
      useApp.getState().go('system')
      const ok = ig.ok && py.ok && tl.every(t => t.ok)
      setTimeout(() => window.suzhi.selftestDone({ ok, integrity: { ok: ig.ok, backend: `${ig.backend.ok}/${ig.backend.total}`, python: `${ig.python.ok}/${ig.python.total}`, errors: ig.errors }, python: py, tools: tl }), 400)
    }
  }, [])
  useEffect(() => { void check() }, [check])
  // A packaged app with a failed check opens on 系统检查. A source checkout usually has no graph backend installed
  // (it is not part of the public repo); it stays on the home page, where 知乎回答对照 works without it, and the
  // status bar still shows the failed check.
  useEffect(() => { if (integrity && !integrity.ok && info?.packaged) useApp.getState().go('system') }, [integrity, info])

  const screens: Record<View, ReactNode> = {
    home: <Home />,
    compare: <Compare />,
    materials: <Materials />,
    vision: <Vision />,
    graph: <GraphView />,
    browse: <Browse />,
    export: <Export />,
    system: <Diagnostics info={info} integrity={integrity} python={python} tools={tools} busy={busy} onRerun={check} />
  }

  return (
    <>
      <IconSprite />
      <div className="app">
        <TitleBar dark={dark} onToggleTheme={() => setTheme(dark ? 'light' : 'dark')} />
        <SampleBanner />
        <main className="stage"><ViewFrame view={view}>{screens[view]}</ViewFrame></main>
        <StatusBar info={info} integrity={integrity} />
      </div>
      <LegendPop />
      <Notebook />
      <SizePanel />
      <Toasts />
    </>
  )
}
