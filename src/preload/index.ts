import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { AppState } from '../core/state'
import type { ReqvaneApi, RunEvent, ImportFile } from '../core/run'
import type { SyncEvent } from '../core/file-sync'

const api: ReqvaneApi = {
  run: (runId, job) => ipcRenderer.invoke('run:start', runId, job),
  stop: (runId) => ipcRenderer.invoke('run:stop', runId),
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (state: AppState) => ipcRenderer.invoke('state:save', state),
  chooseImportFiles: () => ipcRenderer.invoke('import:choose'),
  importDroppedFiles: async (files) =>
    ipcRenderer.invoke(
      'import:dropped',
      await Promise.all(
        files.map(async (file) => ({
          name: file.name,
          content: await file.text(),
          path: webUtils.getPathForFile(file),
        })),
      ),
    ) as Promise<ImportFile[]>,
  linkImportedFiles: (registrations) => ipcRenderer.invoke('sync:link', registrations),
  fileSyncStatuses: () => ipcRenderer.invoke('sync:statuses'),
  refreshFileSync: () => ipcRenderer.invoke('sync:refresh'),
  resolveFileSync: (entityId, choice, state) =>
    ipcRenderer.invoke('sync:resolve', entityId, choice, state),
  relocateLinkedFile: (entityId) => ipcRenderer.invoke('sync:relocate', entityId),
  unlinkFile: (entityId) => ipcRenderer.invoke('sync:unlink', entityId),
  revealLinkedFile: (entityId) => ipcRenderer.invoke('sync:reveal', entityId),
  onSyncEvent: (listener) => {
    const handler = (_event: IpcRendererEvent, syncEvent: SyncEvent) => listener(syncEvent)
    ipcRenderer.on('sync:event', handler)
    return () => {
      ipcRenderer.removeListener('sync:event', handler)
    }
  },
  chooseUploadFile: () => ipcRenderer.invoke('upload:choose'),
  chooseCaFile: () => ipcRenderer.invoke('ca:choose'),
  exportPostman: (selection) => ipcRenderer.invoke('export:postman', selection),
  mcpLaunch: (request) => ipcRenderer.invoke('mcp:launch', request),
  mcpInstall: (request) => ipcRenderer.invoke('mcp:install', request),
  onRunEvent: (listener) => {
    const handler = (_event: IpcRendererEvent, runId: string, runEvent: RunEvent) =>
      listener(runId, runEvent)
    ipcRenderer.on('run:event', handler)
    return () => {
      ipcRenderer.removeListener('run:event', handler)
    }
  },
}

contextBridge.exposeInMainWorld('reqvane', api)
