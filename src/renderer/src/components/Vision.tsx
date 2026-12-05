import { useEffect, useState } from 'react'
import { Icon } from './Icons'
import { useApp } from '../state/store'
import { api, runUrl } from '../lib/api'
import { Fb } from '../lib/ui'
import { IntegrityBanner } from './Chrome'
import type { TaskJson, VisionTask } from '../lib/model'

const MERGED_LABEL: Record<string, string> = { nodes: '节点', edges: '连线', legend: '图例', texts: '文字', regions: '区域', uncertain: '不确定项', unconfirmed_connections: '未确认连线', unconfirmed_attributes: '未确认属性' }

function TaskCard({ task }: { task: VisionTask }) {
  const { project, run, job, importVision, integrityOk } = useApp()
  const [tj, setTj] = useState<TaskJson | null>(null)
  const [size, setSize] = useState<[number, number] | null>(null)
  const [hot, setHot] = useState<number | null>(null)
  useEffect(() => { if (project && run) void api.visionTask(project.id, run.record.id, task.task_id).then(setTj) }, [project, run, task.task_id])
  if (!project || !run) return null
  const base = `stage1/${task.dir}`
  const rejected = !task.done && task.problems.length > 0
  const pill = task.done ? <span className="pill ok"><Icon id="i-check" />已合并</span> : rejected ? <span className="pill bad"><Icon id="i-x" />校验未通过</span> : <span className="pill wait"><Icon id="i-clock" />等待视觉结果</span>
  const merged = Object.entries(task.merged ?? {}).filter(([, v]) => v > 0)
  const max = Math.max(1, ...merged.map(([, v]) => v))
  const step = (cls: string, n: number, h: string, p: string, extra?: React.ReactNode) => (
    <li className={`step ${cls}`}><span className="sn">{cls === 'done' ? <Icon id="i-check" /> : cls === 'fail' ? <Icon id="i-x" /> : n}</span><div><h4>{h}</h4><p>{p}</p>{extra}</div></li>
  )
  return (
    <div className="vis">
      <div className="card">
        <div className="card-h"><Fb format="image" /><h3>{task.doc_id} · {task.source}</h3><span className="aside">{pill}</span></div>
        <div className="vimg">
          <div className="vsrc">
            <img src={runUrl(project.id, run.record.id, `${base}/source.png`)} alt={task.source} onLoad={e => setSize([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])} />
            {size && tj?.tiles.map((t, i) => (
              <span key={t.tile} className={'vbox' + (hot === i ? ' on' : '')} style={{ left: `${(t.box[0] / size[0]) * 100}%`, top: `${(t.box[1] / size[1]) * 100}%`, width: `${((t.box[2] - t.box[0]) / size[0]) * 100}%`, height: `${((t.box[3] - t.box[1]) / size[1]) * 100}%` }} />
            ))}
          </div>
        </div>
        {tj && (
          <div className="vtiles">
            {tj.tiles.map((t, i) => (
              <div key={t.tile} className="vt" onMouseEnter={() => setHot(i)} onMouseLeave={() => setHot(null)} title={`切片 ${t.tile}：整图 [${t.box.join(', ')}]，放大 ${t.scale} 倍`}>
                <img src={runUrl(project.id, run.record.id, `${base}/tiles/${t.file}`)} alt={`切片 ${t.tile}`} /><span>{t.tile}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="card">
        <div className="card-h"><h3>处理步骤</h3><span className="aside mono muted">{task.dir}/</span></div>
        <ol className="steps">
          {step('done', 1, '任务包已生成', `任务说明、${task.tiles} 张切片和结果模板在任务文件夹中。`, <button className="btn ghost sm" onClick={() => void window.suzhi.revealRun(project.id, run.record.id, base)}><Icon id="i-folder" />打开任务文件夹</button>)}
          {step(task.done ? 'done' : 'ext', 2, '在平台完成识别', `在 TeleAgent 中按 vision_task.md 看图，写出 ${task.task_id}.vision.json。这一步在应用之外完成，应用不会自动识别图片。`)}
          {step(task.done || rejected ? 'done' : 'cur', 3, '导入识别结果', task.done || rejected ? '已导入。应用原样复制结果文件，不做修改；导入写入新的运行目录，旧运行保持不变。' : '选择平台写出的结果文件。导入会生成新的运行，旧运行保持不变。',
            !task.done && <button className="btn primary sm" disabled={!!job || integrityOk === false || !!project.sample} title={project.sample ? '开发样例只读，不能导入视觉结果' : undefined} onClick={() => void importVision(task.task_id)}><Icon id="i-upload" />{rejected ? '修正后重新导入…' : `导入 ${task.task_id}.vision.json…`}</button>)}
          {task.done
            ? step('done', 4, '已通过校验并合并', '合并数量来自 manifest.json 的 vision_tasks[].merged。',
              <div className="mbars">{merged.map(([k, v]) => <div key={k} className="mbar"><span>{MERGED_LABEL[k] ?? k}</span><span className="b"><i style={{ width: `${(v / max) * 100}%` }} /></span><span className="v">{v}</span></div>)}</div>)
            : rejected
              ? step('fail', 4, '解析器校验未通过', '以下原因来自 manifest.json 的 vision_tasks[].problems，原样列出。', <ul className="probs">{task.problems.map((p, i) => <li key={i}><Icon id="i-x" /><span>{p}</span></li>)}</ul>)
              : step('', 4, '解析器校验并合并', '导入后自动重新解析：检查切片编号、bbox、连线依据和不确定项，通过后并入图谱。')}
        </ol>
      </div>
    </div>
  )
}

export function Vision() {
  const { project, run, job } = useApp()
  const tasks = run?.manifest?.vision_tasks ?? []
  return (
    <div className="pane scroll">
      <div className="pane-in">
        <div className="phead"><div>
          <div className="eyebrow">第 2 步 · 图片识别</div>
          <h1 className="h-display">视觉任务</h1>
          <p className="sub">图片里的文字、节点和连线由平台的视觉模型识别；应用负责提供任务、导入结果，并调用解析器校验合并。</p>
        </div></div>
        <IntegrityBanner />
        {project?.sample && <div className="vnote"><Icon id="i-layers" /><div>开发样例只读：下面是随解析目录复制来的视觉任务与结果，不能在这里导入或重新合并。</div></div>}
        <div className="vnote"><Icon id="i-info" /><div>应用不会自动识别图片，也不会用旧结果补全新材料。视觉任务完成之前，图谱把这张图记为缺口，检索页的“需要留意”中会列出。</div></div>
        {job?.kind === 'vision' && <div className="vnote"><Icon id="i-clock" /><div>正在导入并重新解析{job.progress?.total ? `（${job.progress.done}/${job.progress.total}）` : '…'}</div></div>}
        {!run?.manifest ? <p className="muted">尚未解析。先在“材料”页开始解析。</p>
          : tasks.length === 0 ? <div className="pj-empty">这些材料里没有图片，不需要视觉任务。</div>
            : <div style={{ display: 'grid', gap: 20 }}>{tasks.map(t => <TaskCard key={t.task_id} task={t} />)}</div>}
      </div>
    </div>
  )
}
