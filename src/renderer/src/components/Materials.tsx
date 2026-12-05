import { useEffect, useState } from 'react'
import { IntegrityBanner } from './Chrome'
import { Icon } from './Icons'
import { useApp } from '../state/store'
import { api } from '../lib/api'
import { FileGlyph, fmtBytes, fmtTime, statText } from '../lib/ui'
import type { ManifestDoc } from '../lib/model'

const EXT_FMT: Record<string, string> = { pdf: 'pdf', docx: 'docx', docm: 'docx', xlsx: 'xlsx', xlsm: 'xlsx', pptx: 'pptx', pptm: 'pptx', csv: 'csv', txt: 'text', md: 'text' }
const fmtOf = (n: string) => EXT_FMT[n.split('.').pop()?.toLowerCase() ?? ''] ?? 'image'

function CountUp({ n }: { n: number }) {
  const [v, setV] = useState(n)
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setV(n); return }
    const t0 = performance.now(); let raf = 0
    const f = (t: number) => { const p = Math.min(1, (t - t0) / 700); setV(Math.round(n * (1 - Math.pow(1 - p, 3)))); if (p < 1) raf = requestAnimationFrame(f) }
    raf = requestAnimationFrame(f)
    return () => cancelAnimationFrame(raf)
  }, [n])
  return <>{v}</>
}

/** A development sample's materials page: where the graph came from and the documents it was parsed from.
 *  Nothing here adds materials, parses or builds. */
function SampleMaterials() {
  const { project, run, toast } = useApp()
  const s = project!.sample!, m = run?.manifest
  const row = (k: string, v: string, mono = false) => <div className="kvrow"><span className="k">{k}</span><span className={'v' + (mono ? ' mono' : '')}>{v}</span><span /></div>
  return (
    <div className="pane scroll">
      <div className="pane-in">
        <div className="phead">
          <div>
            <div className="eyebrow">开发样例 · 只读</div>
            <h1 className="h-display">材料</h1>
            <p className="sub">图谱和解析结果从应用外导入，可在界面中只读查看。这里不能添加材料、解析或建图；来源目录中的原文件只被读取。</p>
          </div>
          <div className="acts"><button className="btn secondary" onClick={() => void api.revealSample(project!.id).catch(e => toast(String((e as Error).message), 'i-alert'))}><Icon id="i-folder" />显示来源</button></div>
        </div>
        <div className="mat">
          <div>
            <div className="card">
              <div className="card-h"><Icon id="i-layers" /><h3>来源</h3><span className="aside muted">打开于 {fmtTime(s.importedAt)}</span></div>
              <div className="dcard-b sample-src-card">
                {row('来源图谱', s.graph, true)}
                {row('SHA-256', s.sha256, true)}
                {row('生成器', [s.builder, s.schema, s.generatedAt && `生成于 ${s.generatedAt}`].filter(Boolean).join(' · '))}
                {row('解析目录', s.stage1, true)}
                {row('解析器', s.parser || '—')}
              </div>
            </div>
            <div className="card" style={{ marginTop: 14 }}>
              <div className="card-h"><h3>文档</h3><span className="aside muted">{m?.documents.length ?? 0} 份 · 来自复制的解析清单</span></div>
              {(m?.documents ?? []).map(d => (
                <div key={d.doc_id} className="frow"><div className="frow-h">
                  <FileGlyph format={d.format} />
                  <span style={{ minWidth: 0 }}><span className="fname">{d.file}</span><span className="fmeta"><span className="mono">{d.doc_id}</span>{d.role === 'questions' && <span className="tag">问题集 · 不作为事实来源</span>}</span></span>
                  <span className="fscale">{statText(d.stats)}</span>
                  <span className="fstat">{d.status === 'ok' ? <span className="pill ok"><Icon id="i-check" />已解析</span> : <span className="pill bad"><Icon id="i-x" />{d.status}</span>}</span>
                  <span />
                </div></div>))}
            </div>
          </div>
          <aside>
            <div className="card">
              <div className="card-h"><h3>解析摘要</h3><span className="aside mono muted">manifest.json</span></div>
              {m ? <div className="sumgrid">
                <div className="sum"><b className="num">{m.summary.documents}</b><span>文件</span></div>
                <div className={'sum' + (m.summary.failed ? ' warn' : '')}><b className="num">{m.summary.ok}</b><span>解析成功</span></div>
                <div className={'sum' + (m.summary.vision_pending ? ' wait' : '')}><b className="num">{m.summary.vision_done}/{m.summary.vision_tasks}</b><span>视觉任务已合并</span></div>
                <div className={'sum' + (m.summary.review_items ? ' warn' : '')}><b className="num">{m.summary.review_items}</b><span>需复核项</span></div>
              </div> : <p className="muted" style={{ padding: '14px 16px', margin: 0, fontSize: 13 }}>没有解析清单。</p>}
            </div>
          </aside>
        </div>
      </div>
    </div>
  )
}

export function Materials() {
  const { project, run, job, parse, cancel, addFiles, go, incomplete, integrityOk } = useApp()
  const [warns, setWarns] = useState<Record<string, { code: string; message: string }[]>>({})
  const [open, setOpen] = useState<string | null>(null)
  const [openRv, setOpenRv] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  if (!project) return null
  if (project.sample) return <SampleMaterials />
  const m = run?.manifest
  const parsing = job?.kind === 'parse' || job?.kind === 'vision'
  const docOf = (name: string): ManifestDoc | undefined => m?.documents.find(d => d.file === name || d.file.split(/[\\/]/).pop() === name)
  const finished = new Map((job?.finished ?? []).map(f => [f.file.split(/[\\/]/).pop(), f.status]))
  const unparsed = project.materials.filter(x => !docOf(x.name) && !m?.skipped.some(s => s.file === x.name)).length
  const toggle = (name: string, d?: ManifestDoc) => {
    const next = open === name ? null : name; setOpen(next)
    if (next && d && project && run && !warns[d.doc_id] && (d.status !== 'ok' || d.warnings > 0)) void api.read<{ warnings: { code: string; message: string }[] }>(project.id, run.record.id, `stage1/${d.ir}`).then(ir => setWarns(w => ({ ...w, [d.doc_id]: ir?.warnings ?? [] })))
  }
  const onDrop = (e: React.DragEvent) => { e.preventDefault(); setOver(false); void addFiles([...e.dataTransfer.files].map(f => api.pathForFile(f)).filter(Boolean)) }

  const status = (name: string, d?: ManifestDoc) => {
    if (parsing) {
      const st = finished.get(name)
      if (!st) return <><span className="pill none">排队中</span><span className="fprog indet"><i /></span></>
      return st === 'ok' ? <span className="pill ok"><Icon id="i-check" />已解析</span> : <span className="pill bad"><Icon id="i-x" />{st === 'timeout' ? '超时' : '失败'}</span>
    }
    if (!d) { const sk = m?.skipped.find(s => s.file === name); return sk ? <span className="pill none" title={sk.reason}><Icon id="i-slash" />已跳过</span> : <span className="pill none">未解析</span> }
    if (d.status !== 'ok') return <span className="pill bad" title="展开查看原因"><Icon id="i-x" />{d.status === 'timeout' ? '超时' : '解析失败'}</span>
    const task = m?.vision_tasks.find(t => t.doc_id === d.doc_id)
    if (task && !task.done) return <span className="pill wait"><Icon id="i-clock" />{task.problems.length ? '视觉结果未通过' : '等待视觉结果'}</span>
    if (task?.done) return <span className="pill ok"><Icon id="i-check" />视觉已合并</span>
    return <span className="pill ok"><Icon id="i-check" />已解析</span>
  }

  return (
    <div className="pane scroll">
      <div className="pane-in">
        <div className="phead">
          <div>
            <div className="eyebrow">第 1 步 · 导入与解析</div>
            <h1 className="h-display">材料</h1>
            <p className="sub">{project.materials.length} 份文件{run ? ` · 运行 #${run.index} · ${fmtTime(run.record.createdAt)}` : ' · 尚未解析'} · 原文件只读，每次解析写入新的运行目录</p>
          </div>
          <div className="acts">
            <button className="btn secondary" onClick={() => void addFiles()} disabled={parsing}><Icon id="i-plus" />添加材料</button>
            {parsing
              ? <button className="btn secondary" onClick={() => void cancel()} disabled={!job?.cancellable}><Icon id="i-x" />取消</button>
              : <button className="btn primary" onClick={() => void parse()} disabled={!project.materials.length || !!job || integrityOk === false}><Icon id="i-refresh" />{m ? '重新解析' : '开始解析'}</button>}
          </div>
        </div>

        <IntegrityBanner />
        {incomplete && !job && <div className="vnote warn"><Icon id="i-alert" /><div>运行目录 {incomplete.id} 没有完成（解析被取消、失败，或应用在解析时被关闭）。{run?.manifest ? `当前显示的是最近一次完整的运行 #${run.index}。` : ''}点击“重新解析”会生成新的运行，未完成的目录保留不动。</div></div>}
        {project.materials.length === 0 ? (
          <button className={'drop big' + (over ? ' over' : '')} onClick={() => void addFiles()} onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
            <Icon id="i-upload" /><b>拖入材料，或点击选择文件</b><span>PDF · DOCX · XLSX · PPTX · 图片 · CSV / TXT；材料会复制到项目目录，原文件保持只读</span>
          </button>
        ) : (
          <div className="mat">
            <div>
              {unparsed > 0 && m && !parsing && <div className="vnote"><Icon id="i-info" /><div>有 {unparsed} 份材料是在上次解析之后添加的。点击“重新解析”生成新的运行，旧运行保持不变。</div></div>}
              <div className="card" id="flist">
                {project.materials.map(x => {
                  const d = docOf(x.name), isOpen = open === x.name
                  return (
                    <div key={x.name} className={'frow' + (isOpen ? ' open' : '')}>
                      <button className="frow-h" aria-expanded={isOpen} onClick={() => toggle(x.name, d)}>
                        <FileGlyph format={d?.format ?? fmtOf(x.name)} />
                        <span style={{ minWidth: 0 }}>
                          <span className="fname">{x.name}</span>
                          <span className="fmeta">{d && <span className="mono">{d.doc_id}</span>}{d && <span>·</span>}<span>{fmtBytes(x.size)}</span>{d?.role === 'questions' && <span className="tag">问题集 · 不作为事实来源</span>}</span>
                        </span>
                        <span className="fscale">{d?.scale ?? ''}</span>
                        <span className="fstat">{status(x.name, d)}</span>
                        <Icon id="i-chev-right" className="i chev" />
                      </button>
                      <div className="fdetail"><div><div className="fd-in">
                        <div className="kv">SHA-256<b className="mono">{x.sha256}</b></div>
                        <div className="kv">解析结果<b>{d ? statText(d.stats) || '—' : '未解析'}</b></div>
                        <div className="kv">来源<b className="mono">{x.source}</b></div>
                        {d && d.review.length > 0 && <div className="fd-rv">{d.review.map((r, i) => <div key={i}><Icon id="i-alert" />{r}</div>)}</div>}
                        {d && (warns[d.doc_id]?.length ?? 0) > 0 && <div className="fd-rv">{warns[d.doc_id].slice(0, 6).map((w, i) => <div key={i} className={d.status !== 'ok' ? 'bad' : ''}><Icon id="i-alert" /><span><span className="mono muted">{w.code}</span> {w.message}</span></div>)}</div>}
                      </div></div></div>
                    </div>
                  )
                })}
              </div>
              <button className={'drop' + (over ? ' over' : '')} onClick={() => void addFiles()} onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={onDrop} disabled={parsing}>
                <Icon id="i-upload" /><b>拖入更多文件</b><span>添加后需要重新解析，旧运行保持不变</span>
              </button>
            </div>
            <aside>
              <div className="card">
                <div className="card-h"><h3>解析摘要</h3><span className="aside mono muted">manifest.json</span></div>
                {m ? <>
                  <div className="sumgrid">
                    <div className="sum"><b className="num"><CountUp n={m.summary.documents} /></b><span>文件</span></div>
                    <div className={'sum' + (m.summary.failed ? ' warn' : '')}><b className="num"><CountUp n={m.summary.ok} /></b><span>解析成功</span></div>
                    <div className={'sum' + (m.summary.vision_pending ? ' wait' : '')}><b className="num"><CountUp n={m.summary.vision_pending} /></b><span>视觉任务待完成</span></div>
                    <div className={'sum' + (m.summary.review_items ? ' warn' : '')}><b className="num"><CountUp n={m.summary.review_items} /></b><span>需复核项</span></div>
                  </div>
                  <div style={{ padding: '0 16px 14px', fontSize: 12, color: 'var(--ink-3)' }}>失败 {m.summary.failed} · 跳过 {m.summary.skipped} · 问题集 {m.summary.question_sets} · 输出文件 {m.summary.output_files}</div>
                  {m.summary.vision_pending > 0 && <div style={{ padding: '0 16px 16px' }}><button className="btn secondary sm" onClick={() => go('vision')}><Icon id="i-image" />前往视觉任务</button></div>}
                </> : <p className="muted" style={{ padding: '14px 16px', margin: 0, fontSize: 13 }}>{parsing ? '解析进行中…' : '尚未解析。点击“开始解析”。'}</p>}
              </div>
              {m && (
                <div className="card" style={{ marginTop: 14 }}>
                  <div className="card-h"><h3>需复核项</h3><span className="aside muted">来自 INDEX.md</span></div>
                  {m.documents.filter(d => d.review.length).map(d => (
                    <div key={d.doc_id} className={'rvg' + (openRv === d.doc_id ? ' open' : '')}>
                      <button className="rvg-h" onClick={() => setOpenRv(openRv === d.doc_id ? null : d.doc_id)}><Icon id="i-alert" /><span className="mono muted">{d.doc_id}</span><span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.file}</span><span className="n">{d.review.length}</span><Icon id="i-chev-right" className="i chev" /></button>
                      <div className="fdetail"><div><div className="items-in">{d.review.map((r, i) => <div key={i}>{r}</div>)}</div></div></div>
                    </div>
                  ))}
                  {m.documents.every(d => !d.review.length) && <p className="muted" style={{ padding: '12px 16px', margin: 0, fontSize: 13 }}>没有需复核项</p>}
                  {m.skipped.map(s => <div key={s.file} className="rvg"><div className="rvg-h"><Icon id="i-slash" /><span>{s.file}</span><span className="n">跳过</span></div><div className="items-in" style={{ padding: '0 16px 10px 42px', fontSize: 12, color: 'var(--ink-2)' }}>{s.reason}</div></div>)}
                </div>
              )}
            </aside>
          </div>
        )}
      </div>
    </div>
  )
}
