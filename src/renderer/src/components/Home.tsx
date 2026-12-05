import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icons'
import { useApp } from '../state/store'
import { api } from '../lib/api'
import { Fb, fmtTime } from '../lib/ui'
import { PINS } from '../../../shared/pins'

const FAN = ['pdf', 'docx', 'xlsx', 'pptx', 'image'] as const
const EXT_FMT: Record<string, string> = { pdf: 'pdf', docx: 'docx', docm: 'docx', xlsx: 'xlsx', xlsm: 'xlsx', pptx: 'pptx', pptm: 'pptx', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', bmp: 'image', webp: 'image', tif: 'image', tiff: 'image', csv: 'csv', txt: 'text', md: 'text' }
const fmtOf = (name: string) => EXT_FMT[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'text'
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p
const guessName = (paths: string[]) => { const parts = paths[0]?.split(/[\\/]/) ?? []; const dir = parts[parts.length - 2]; return dir && !/^(input|资料|材料|新建文件夹)$/i.test(dir) ? dir : `新项目 ${fmtTime(new Date().toISOString())}` }

/** Slow drifting points with an occasional highlighter pulse; still when reduced motion is on. */
function Ambient() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current!, ctx = cv.getContext('2d')!
    let W = 0, H = 0, raf = 0, seed = 7
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const size = () => { const d = devicePixelRatio || 1; W = cv.clientWidth; H = cv.clientHeight; cv.width = W * d; cv.height = H * d; ctx.setTransform(d, 0, 0, d, 0, 0) }
    size(); addEventListener('resize', size)
    const pts = Array.from({ length: 46 }, () => ({ x: rnd(), y: rnd(), vx: (rnd() - .5) * .00012, vy: (rnd() - .5) * .00012, r: 1.2 + rnd() * 1.8 }))
    const pulses: { a: typeof pts[0]; b: typeof pts[0]; t: number }[] = []
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const frame = () => {
      const css = getComputedStyle(document.documentElement), ink = css.getPropertyValue('--ink-4').trim(), hl = css.getPropertyValue('--hl-line').trim()
      ctx.clearRect(0, 0, W, H)
      if (!still) pts.forEach(p => { p.x += p.vx; p.y += p.vy; if (p.x < 0 || p.x > 1) p.vx *= -1; if (p.y < 0 || p.y > 1) p.vy *= -1 })
      ctx.lineWidth = 1
      for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i], b = pts[j], d = Math.hypot((a.x - b.x) * W, (a.y - b.y) * H)
        if (d < 150) { ctx.globalAlpha = (1 - d / 150) * .22; ctx.strokeStyle = ink; ctx.beginPath(); ctx.moveTo(a.x * W, a.y * H); ctx.lineTo(b.x * W, b.y * H); ctx.stroke(); if (!still && rnd() < .0004 && pulses.length < 4) pulses.push({ a, b, t: 0 }) }
      }
      ctx.globalAlpha = .5; ctx.fillStyle = ink
      pts.forEach(p => { ctx.beginPath(); ctx.arc(p.x * W, p.y * H, p.r, 0, 7); ctx.fill() })
      for (let k = pulses.length - 1; k >= 0; k--) {
        const p = pulses[k]; p.t += .012; if (p.t >= 1) { pulses.splice(k, 1); continue }
        const x = p.a.x * W + (p.b.x - p.a.x) * W * p.t, y = p.a.y * H + (p.b.y - p.a.y) * H * p.t
        ctx.globalAlpha = Math.sin(p.t * Math.PI) * .9; ctx.strokeStyle = hl; ctx.lineWidth = 2
        ctx.beginPath(); ctx.moveTo(p.a.x * W, p.a.y * H); ctx.lineTo(x, y); ctx.stroke(); ctx.fillStyle = hl; ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill()
      }
      ctx.globalAlpha = 1
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => { cancelAnimationFrame(raf); removeEventListener('resize', size) }
  }, [])
  return <canvas ref={ref} className="home-cv" aria-hidden="true" />
}

export function Home() {
  const { projects, loadProjects, openProject, createProject, deleteProject, openSample, startDemo, integrityOk } = useApp()
  const [draft, setDraft] = useState<{ name: string; paths: string[] } | null>(null)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<string | null>(null) // project whose delete confirmation is open
  const [deleting, setDeleting] = useState<string | null>(null)
  const [demo, setDemo] = useState<{ files: number } | null>(null) // the bundled public sample, if this package has one
  useEffect(() => { void loadProjects(); api.demoInfo().then(setDemo, () => setDemo(null)) }, [loadProjects])
  useEffect(() => {
    if (!asking) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !deleting) setAsking(null) }
    addEventListener('keydown', onKey); return () => removeEventListener('keydown', onKey)
  }, [asking, deleting])

  /** Move to the Recycle Bin; on success fold the card away, then reread the list. */
  const remove = async (id: string) => {
    setDeleting(id)
    const ok = await deleteProject(id)
    setDeleting(null); setAsking(null)
    if (!ok) return
    const el = document.querySelector<HTMLElement>(`.pcard-w[data-pid="${id}"]`)
    if (el && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.style.overflow = 'hidden'
      await el.animate([{ height: `${el.offsetHeight}px`, opacity: 1 }, { height: '0px', opacity: 0, marginTop: '-10px' }], { duration: 300, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'forwards' }).finished.catch(() => undefined)
    }
    await loadProjects()
  }

  const stage = (paths: string[]) => { if (paths.length) setDraft(d => ({ name: d?.name ?? guessName(paths), paths: [...new Set([...(d?.paths ?? []), ...paths])] })) }
  const pick = async () => stage(await window.suzhi.pickFiles())
  const onDrop = (e: React.DragEvent) => { e.preventDefault(); setOver(false); stage([...e.dataTransfer.files].map(f => api.pathForFile(f)).filter(Boolean)) }
  const create = async () => { if (!draft) return; setBusy(true); try { await createProject(draft.name, draft.paths) } finally { setBusy(false) } }
  const tryDemo = async () => { setBusy(true); try { await startDemo() } finally { setBusy(false) } }

  return (
    <div className="projects-page">
      <Ambient />
      <div className="pj">
        <section className="pj-hero">
          <div className="eyebrow">知乎回答对照</div>
          <h1>同一问题，两篇回答<br />主张与<span className="mk">原文</span>并排看</h1>
          <p>从同一知乎问题取两篇回答，或粘贴两段文字。逐条列出双方各自的主张、适用条件和彼此的关系，每条判断都附有能逐字回查的原文。</p>
          <button className="cmp-home" onClick={() => useApp.getState().go('compare')}>
            <Icon id="i-layers" /><span><strong>知乎回答对照</strong><small>并排阅读两篇回答，逐条查看主张与引文。</small></span><Icon id="i-chev-right" />
          </button>
          <h2 className="pj-bench">可追溯知识图谱工作台 · 让每一步推理都有出处</h2>
          <p className="pj-bench-d">导入 PDF、Word、Excel、PPT 和图片，构建知识图谱。按名称、别名或编号检索，每条事实都能打开它的出处：文件、页码、表格和单元格。</p>
          {!draft ? (
            <button className={'pj-drop' + (over ? ' over' : '')} onClick={() => void pick()} onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
              <span className="fan">{FAN.map((f, i) => <span key={f} className="fan-i" style={{ transform: `rotate(${(i - 2) * 11}deg) translate(${(i - 2) * 9}px,${Math.abs(i - 2) * 4}px)` }}><Fb format={f} /></span>)}</span>
              <span><span className="t">拖入资料文件，新建项目</span><span className="d">材料会复制到项目目录，原文件保持只读</span></span>
              <span className="btn primary">选择文件</span>
            </button>
          ) : (
            <div className="pj-draft card" onDragOver={e => e.preventDefault()} onDrop={onDrop}>
              <label className="fieldlbl" htmlFor="pjName">项目名称</label>
              <input id="pjName" className="txt" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} autoFocus />
              <div className="fieldlbl">材料（{draft.paths.length} 份）</div>
              <ul className="pj-files scroll">{draft.paths.map(p => <li key={p}><Fb format={fmtOf(p)} /><span>{baseName(p)}</span><button className="icon-btn" title="移除" onClick={() => setDraft({ ...draft, paths: draft.paths.filter(x => x !== p) })}><Icon id="i-x" /></button></li>)}</ul>
              <div className="pj-draft-acts"><button className="btn ghost" onClick={() => setDraft(null)}>取消</button><button className="btn secondary" onClick={() => void pick()}><Icon id="i-plus" />继续添加</button><button className="btn primary" disabled={busy || !draft.paths.length || !draft.name.trim()} onClick={() => void create()}><Icon id="i-check" />{busy ? '创建中…' : '创建项目'}</button></div>
            </div>
          )}
          {!draft && demo && (
            <div className="pj-demo">
              <button className="btn secondary sm" disabled={busy || integrityOk === false} title={integrityOk === false ? '后端核验未通过，不能解析和建图' : undefined} onClick={() => void tryDemo()}><Icon id="i-graph" />{busy ? '准备中…' : '试用示例'}</button>
              <span>用随附的公开示例 dev-02（{demo.files} 份材料）新建项目：自动解析、合并平台此前的看图结果并建图，几秒后直接看到完整图谱。</span>
            </div>
          )}
          <div className="pj-meta"><span><Icon id="i-shield" />后端 {PINS.backendVersion} · {PINS.freeze}</span><span><Icon id="i-folder" />运行数据保存在本机</span>
            <button className="pj-sample" title="只读打开在应用之外建好的图谱，用于开发验证；不会改动来源文件" onClick={() => void openSample()}><Icon id="i-layers" />打开开发样例图谱…</button></div>
        </section>
        <section className="pj-list">
          <h3><Icon id="i-clock" />最近项目</h3>
          <div className="pj-cards">
            {projects.length === 0 && <div className="pj-empty">还没有项目。拖入材料即可开始。</div>}
            {projects.map((p, i) => {
              const fmts = [...new Set(p.materials.map(m => fmtOf(m.name)))]
              const ask = asking === p.id, busyDel = deleting === p.id
              return (
                <div key={p.id} className={'pcard-w' + (ask ? ' asking' : '')} data-pid={p.id} style={{ animationDelay: `${0.1 + i * 0.06}s` }}>
                  <button className="pcard" tabIndex={ask ? -1 : undefined} onClick={() => { if (!ask) void openProject(p.id) }}>
                    {p.sample
                      ? <span className="pthumb psample"><Icon id="i-layers" /></span>
                      : <span className="pthumb pfmt">{fmts.slice(0, 5).map(f => <Fb key={f} format={f} />)}{fmts.length === 0 && <span className="muted">空</span>}</span>}
                    <span>
                      <span className="n">{p.name}</span>
                      <span className="m">{p.sample
                        ? <><span className="tag sample">外部图谱 · 只读</span><span>{p.sample.schema}</span></>
                        : <><span>{p.materials.length} 份材料</span><span>·</span><span>{p.runs.length} 次运行</span></>}</span>
                      <span className="when">更新于 {fmtTime(p.updatedAt)}</span>
                    </span>
                  </button>
                  {!ask && <button className="icon-btn pcard-del" title="删除项目" aria-label={`删除项目「${p.name}」`} onClick={() => setAsking(p.id)}><Icon id="i-trash" /></button>}
                  {ask && (
                    <div className="pcard-ask" role="alertdialog" aria-labelledby={`del-${p.id}`} aria-describedby={`del-${p.id}-d`}>
                      <span className="pcard-ask-t">
                        <b id={`del-${p.id}`}>删除项目「{p.name}」？</b>
                        <span id={`del-${p.id}-d`}>{p.sample
                          ? '这份开发样例的图谱和解析结果副本会移到回收站，可以从回收站还原；来源目录中的原文件不受影响。'
                          : `${p.materials.length} 份材料副本和 ${p.runs.length} 次运行结果会移到回收站，可以从回收站还原；你的原文件不受影响。`}</span>
                      </span>
                      <button className="btn ghost sm" autoFocus disabled={busyDel} onClick={() => setAsking(null)}>取消</button>
                      <button className="btn danger sm" disabled={busyDel} onClick={() => void remove(p.id)}><Icon id="i-trash" />{busyDel ? '正在移到回收站…' : '移到回收站'}</button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}
