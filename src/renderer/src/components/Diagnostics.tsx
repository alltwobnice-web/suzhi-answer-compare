import type { ReactNode } from 'react'
import { Icon } from './Icons'
import { PINS } from '../../../shared/pins'
import type { AppInfo, IntegrityReport, PythonInfo, ToolProbe } from '../../../shared/types'

const short = (h: string) => (h ? `${h.slice(0, 12)}…${h.slice(-6)}` : '—')
// The app runs two of the backend's CLIs; query_graph.py stays in the package but is not run (see main/backend/core.ts).
const TOOL_LABEL = { parse: '解析', build: '建图' } as const

function Status({ state }: { state: 'ok' | 'bad' | 'wait' | 'off' }) {
  if (state === 'wait') return <span className="pill wait"><Icon id="i-clock" />检查中</span>
  if (state === 'off') return <span className="pill none"><Icon id="i-slash" />未启动</span>
  return state === 'ok' ? <span className="pill ok"><Icon id="i-check" />正常</span> : <span className="pill bad"><Icon id="i-x" />发现问题</span>
}

function Row({ k, v, ok, mono }: { k: string; v: ReactNode; ok?: boolean; mono?: boolean }) {
  return (
    <div className="kvrow">
      <span className="k">{k}</span>
      <span className={'v' + (mono ? ' mono' : '')}>{v}</span>
      <span className="s">{ok === undefined ? null : <Icon id={ok ? 'i-check' : 'i-x'} className={'i ' + (ok ? 'okc' : 'badc')} />}</span>
    </div>
  )
}

function Card({ title, icon, state, children }: { title: string; icon: string; state: 'ok' | 'bad' | 'wait' | 'off'; children: ReactNode }) {
  return (
    <section className="card dcard">
      <div className="card-h"><Icon id={icon} /><h3>{title}</h3><span className="aside"><Status state={state} /></span></div>
      <div className="dcard-b">{children}</div>
    </section>
  )
}

const Skeleton = () => <div className="dsk"><span className="sk" /><span className="sk" style={{ width: '70%' }} /><span className="sk" style={{ width: '85%' }} /></div>

export function Diagnostics(props: { info: AppInfo | null; integrity: IntegrityReport | null; python: PythonInfo | null; tools: ToolProbe[] | null; busy: boolean; onRerun: () => void }) {
  const { info, integrity: ig, python: py, tools, busy } = props
  const st = (v: boolean | undefined | null, loaded: boolean) => (!loaded ? 'wait' : v ? 'ok' : 'bad') as 'ok' | 'bad' | 'wait' | 'off'
  // Python and the CLIs are not started when the backend check fails: that is "not started", not a fault of theirs.
  const refused = !!ig && !ig.ok && !!py && !py.ok && !!py.error?.includes('已拒绝')
  return (
    <div className="pane scroll">
      <div className="pane-in">
        <div className="phead">
          <div>
            <div className="eyebrow">系统</div>
            <h1 className="h-display">系统检查</h1>
            <p className="sub">应用只调用固定的 {PINS.backendVersion} 后端和内置 Python。每次启动都会核验下列内容；核验不通过时，应用拒绝运行后端。</p>
          </div>
          <div className="acts">
            <button className="btn secondary" onClick={() => window.suzhi.openLogs()}><Icon id="i-folder" />打开日志文件夹</button>
            <button className="btn primary" onClick={props.onRerun} disabled={busy}><Icon id="i-refresh" />{busy ? '检查中…' : '重新检查'}</button>
          </div>
        </div>

        <div className="diag-grid">
          <Card title="后端完整性" icon="i-shield" state={st(ig?.ok, !!ig)}>
            {!ig ? <Skeleton /> : <>
              <Row k="版本" v={`builder ${PINS.backendVersion} · parser ${PINS.parserVersion} · ${PINS.graphSchema}`} />
              <Row k={`发布清单（${PINS.freeze}）`} v={short(PINS.freezeSha256)} mono />
              <Row k="锁定清单" v={short(ig.backend.lockSha256)} mono ok={ig.backend.lockOk} />
              <Row k="文件逐一比对" v={`${ig.backend.ok} / ${ig.backend.total}`} ok={ig.backend.lockOk && ig.backend.ok === ig.backend.total} />
              <Row k="核验耗时" v={`${ig.ms} ms`} />
              {ig.errors.length > 0 && <ul className="errs">{ig.errors.map(e => <li key={e}><Icon id="i-alert" />{e}</li>)}</ul>}
              {[...ig.backend.missing.map(f => `缺少 ${f}`), ...ig.backend.mismatched.map(f => `已修改 ${f}`)].slice(0, 6).map(t => <div className="mono badc small" key={t}>{t}</div>)}
              {ig.backend.extra.length > 0 && <div className="warnline"><Icon id="i-info" />目录中另有 {ig.backend.extra.length} 个清单外文件（不影响核验）</div>}
            </>}
          </Card>

          <Card title="内置 Python" icon="i-box" state={refused ? (ig!.python.lockOk && ig!.python.ok === ig!.python.total ? 'off' : 'bad') : st(py?.ok && ig?.python.lockOk && ig?.python.ok === ig?.python.total, !!py && !!ig)}>
            {!py || !ig ? <Skeleton /> : <>
              <Row k="文件逐一比对" v={`${ig.python.ok} / ${ig.python.total}`} ok={ig.python.lockOk && ig.python.ok === ig.python.total} />
              {refused ? <Row k="状态" v="未启动：后端核验未通过，按规则不运行任何后端程序" /> : <>
                <Row k="版本" v={py.version ?? '—'} ok={py.version === PINS.pythonVersion} />
                <Row k="隔离运行" v={py.isolated ? '不读取系统 PYTHONPATH 与 site-packages' : '否'} ok={!!py.isolated} />
                <Row k="程序位置" v={py.executable ?? py.error ?? '—'} mono />
              </>}
            </>}
          </Card>

          <Card title="命令行工具" icon="i-cmd" state={refused ? 'off' : st(tools?.every(t => t.ok), !!tools)}>
            {!tools ? <Skeleton /> : tools.map(t => (
              <div className="toolrow" key={t.tool}>
                <span className={'tglyph ' + (t.ok ? 'okc' : refused ? 'muted' : 'badc')}><Icon id={t.ok ? 'i-check' : refused ? 'i-slash' : 'i-x'} /></span>
                <span className="tmain"><b>{TOOL_LABEL[t.tool]}</b><span className="mono muted">{t.script || '—'}</span><span className="tout">{t.output}</span></span>
                <span className="mono muted">{t.ms ? `${t.ms} ms` : ''}</span>
              </div>
            ))}
          </Card>
        </div>

        <section className="card dpaths">
          <div className="card-h"><Icon id="i-folder" /><h3>位置</h3><span className="aside muted">运行数据保存在本机；原始材料只读，每次运行写入新目录</span></div>
          <div className="dcard-b">
            {info ? <>
              <Row k="内置资源" v={info.paths.resources} mono />
              <Row k="日志（本地，不是 TeleAgent 原生日志）" v={info.paths.logs} mono />
              <Row k="项目与运行目录" v={info.paths.runs} mono />
            </> : <Skeleton />}
          </div>
        </section>
        <p className="m0note"><Icon id="i-info" />这里的核验与启动时自动进行的核验相同；核验不通过时，解析与建图都会被拒绝。</p>
      </div>
    </div>
  )
}
