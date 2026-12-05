import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { SuzhiApi } from './api'

const api: SuzhiApi = {
  compare: {
    prepare: input => ipcRenderer.invoke('compare:prepare', input),
    answers: request => ipcRenderer.invoke('compare:answers', request),
    run: request => ipcRenderer.invoke('compare:run', request),
    openAnswer: url => ipcRenderer.invoke('compare:openAnswer', url),
    saved: {
      list: () => ipcRenderer.invoke('compare:saved:list'),
      get: key => ipcRenderer.invoke('compare:saved:get', key),
      delete: key => ipcRenderer.invoke('compare:saved:delete', key)
    },
    notebook: {
      get: () => ipcRenderer.invoke('compare:notebook:get'),
      set: book => ipcRenderer.invoke('compare:notebook:set', book),
      export: (name, text) => ipcRenderer.invoke('compare:notebook:export', name, text)
    }
  },
  info: () => ipcRenderer.invoke('app:info'),
  integrity: () => ipcRenderer.invoke('diag:integrity'),
  python: () => ipcRenderer.invoke('diag:python'),
  tools: () => ipcRenderer.invoke('diag:tools'),
  setTheme: mode => ipcRenderer.invoke('app:setTheme', mode),
  openLogs: () => ipcRenderer.invoke('app:openLogs'),
  selftestDone: summary => ipcRenderer.send('selftest:done', summary),
  projects: {
    list: () => ipcRenderer.invoke('projects:list'),
    create: name => ipcRenderer.invoke('projects:create', name),
    get: id => ipcRenderer.invoke('projects:get', id),
    delete: id => ipcRenderer.invoke('projects:delete', id),
    openSample: () => ipcRenderer.invoke('projects:openSample'),
    demoInfo: () => ipcRenderer.invoke('projects:demoInfo'),
    demo: () => ipcRenderer.invoke('projects:demo'),
    revealSample: id => ipcRenderer.invoke('project:revealSample', id),
    addFiles: (id, paths) => ipcRenderer.invoke('projects:addFiles', id, paths)
  },
  pipeline: {
    parse: id => ipcRenderer.invoke('pipeline:parse', id),
    importVision: (id, parentRun, taskId) => ipcRenderer.invoke('pipeline:importVision', id, parentRun, taskId),
    build: (id, run) => ipcRenderer.invoke('pipeline:build', id, run),
    cancel: id => ipcRenderer.invoke('pipeline:cancel', id)
  },
  readRun: (id, run, rel) => ipcRenderer.invoke('run:read', id, run, rel),
  readRunBytes: (id, run, rel) => ipcRenderer.invoke('run:readBytes', id, run, rel),
  graphSize: (id, run) => ipcRenderer.invoke('run:size', id, run),
  pickSizeBase: () => ipcRenderer.invoke('size:pickBase'),
  notebook: {
    get: id => ipcRenderer.invoke('notebook:get', id),
    set: (id, nb) => ipcRenderer.invoke('notebook:set', id, nb),
    export: (id, name, text) => ipcRenderer.invoke('notebook:export', id, name, text)
  },
  revealRun: (id, run, rel) => ipcRenderer.invoke('run:reveal', id, run, rel),
  openMaterial: (id, name) => ipcRenderer.invoke('project:openMaterial', id, name),
  exportPlan: (id, run) => ipcRenderer.invoke('export:plan', id, run),
  exportRun: (id, run, keys) => ipcRenderer.invoke('export:run', id, run, keys),
  revealExport: () => ipcRenderer.invoke('export:reveal'),
  on: (channel, cb) => {
    const f = (_e: Electron.IpcRendererEvent, payload: unknown) => cb(payload)
    ipcRenderer.on(channel, f)
    return () => ipcRenderer.removeListener(channel, f)
  },
  pathForFile: file => webUtils.getPathForFile(file),
  pickFiles: () => ipcRenderer.invoke('app:pickFiles')
}

contextBridge.exposeInMainWorld('suzhi', api)
