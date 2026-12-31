import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  session,
  shell,
  type IpcMainInvokeEvent,
} from 'electron'
import icon from '../../build/icon-window.png?asset'
import type { ExportSelection, RunRequestJob, UploadFile } from '../core/run'
import {
  mcpLaunch,
  vscodeInstallUrl,
  withCodexServer,
  withCopilotServer,
  type McpInstallRequest,
  type McpLaunch,
  type McpLaunchRequest,
} from '../core/mcp-config'
import { createSampleState } from '../core/sample'
import { startRun, stopRun } from './runner'
import { StateStore } from './state-store'
import { FileSyncService } from './file-sync'
import { exportFileName, prepareExport, writeExportFolder } from './postman-export'

let stateStore: StateStore
let fileSync: FileSyncService
let quitApproved = false

async function flushWorkspace(): Promise<void> {
  await fileSync.flush()
  await stateStore.flush()
}

function showSaveError(error: unknown): void {
  dialog.showErrorBox(
    'Unable to save Reqvane data',
    `Reqvane could not save your data. The window remains open so you can retry.\n\n${error instanceof Error ? error.message : String(error)}`,
  )
}

function createWindow(): void {
  const window = new BrowserWindow({
    title: 'Reqvane',
    icon,
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 560,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  let closing = false
  window.on('close', (event) => {
    if (quitApproved) return
    event.preventDefault()
    if (closing) return
    closing = true
    void flushWorkspace()
      .then(() => window.destroy())
      .catch((error: unknown) => {
        closing = false
        showSaveError(error)
      })
  })
  window.once('ready-to-show', () => window.show())
  // The UI never navigates or opens windows, and imported content must not be able to either.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  const devServer = process.env.ELECTRON_RENDERER_URL
  if (!app.isPackaged && devServer) void window.loadURL(devServer)
  else void window.loadFile(join(__dirname, '../renderer/index.html'))
}

const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) app.quit()

function assertTopFrame(event: IpcMainInvokeEvent): void {
  if (event.senderFrame !== event.sender.mainFrame) throw new Error('Untrusted IPC sender')
}

function launchFor(request: McpLaunchRequest): McpLaunch {
  if (
    !Array.isArray(request?.entityIds) ||
    !request.entityIds.every((id) => typeof id === 'string')
  ) {
    throw new Error('Invalid AI tool selection.')
  }
  const files = request.entityIds.map((entityId) => {
    const file = fileSync.linkedFile(entityId)
    if (!file) throw new Error('Only items linked to a file can be shared with AI tools.')
    return file
  })
  return mcpLaunch({
    execPath: process.execPath,
    script: join(__dirname, 'mcp.js'),
    appImage: app.isPackaged ? process.env.APPIMAGE : undefined,
    files,
    allowWrite: request.allowWrite === true,
    allowRun: request.allowRun === true,
    shareResponses: request.shareResponses === true,
  })
}

/** Rewrites an AI tool's configuration file without leaving it half written. */
async function writeConfig(path: string, update: (existing: string) => string): Promise<void> {
  let existing = ''
  try {
    existing = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const next = update(existing)
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${randomUUID()}.tmp`
  await writeFile(temporary, next)
  await rename(temporary, path)
}

void app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return
  stateStore = new StateStore(join(app.getPath('userData'), 'state.json'), 300, createSampleState())
  const initialState = await stateStore.load()
  fileSync = new FileSyncService(join(app.getPath('userData'), 'file-links.json'), (syncEvent) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed()) window.webContents.send('sync:event', syncEvent)
    }
  })
  await fileSync.load(initialState.state)
  if (initialState.firstRun) {
    const saved = stateStore.save(initialState.state)
    await Promise.all([saved, stateStore.flush()])
  }

  // Clipboard writes are the only permission the UI needs (the response's Copy button).
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(permission === 'clipboard-sanitized-write'),
  )

  ipcMain.handle('state:load', (event) => {
    assertTopFrame(event)
    return stateStore.load()
  })
  ipcMain.handle('state:save', (event, state) => {
    assertTopFrame(event)
    return fileSync.saveState(state).then(() => stateStore.save(state))
  })
  ipcMain.handle('import:choose', async (event) => {
    assertTopFrame(event)
    const selection = await dialog.showOpenDialog({
      title: 'Import Postman files',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'JSON files', extensions: ['json'] }],
    })
    if (selection.canceled) return undefined
    return Promise.all(
      selection.filePaths.map(async (path) => fileSync.choose(path, await readFile(path, 'utf8'))),
    )
  })
  ipcMain.handle(
    'import:dropped',
    async (event, files: { name: string; content: string; path: string }[]) => {
      assertTopFrame(event)
      if (!Array.isArray(files)) throw new Error('Invalid dropped file selection.')
      return Promise.all(
        files.map(async (file) => {
          if (typeof file?.content !== 'string') {
            throw new Error(`Could not read dropped file “${file?.name ?? ''}”.`)
          }
          if (typeof file.path !== 'string' || !file.path) {
            return { name: file.name, content: file.content }
          }
          return fileSync.choose(file.path, await readFile(file.path, 'utf8'))
        }),
      )
    },
  )
  ipcMain.handle('sync:link', (event, registrations) => {
    assertTopFrame(event)
    return fileSync.register(registrations)
  })
  ipcMain.handle('sync:statuses', (event) => {
    assertTopFrame(event)
    return fileSync.statuses()
  })
  ipcMain.handle('sync:refresh', (event) => {
    assertTopFrame(event)
    return fileSync.refresh()
  })
  ipcMain.handle('sync:resolve', (event, entityId, choice, state) => {
    assertTopFrame(event)
    if (typeof entityId !== 'string' || (choice !== 'mine' && choice !== 'disk')) {
      throw new Error('Invalid file-sync resolution.')
    }
    return fileSync.resolve(entityId, choice, state)
  })
  ipcMain.handle('sync:relocate', async (event, entityId: string) => {
    assertTopFrame(event)
    if (typeof entityId !== 'string') throw new Error('Invalid linked file.')
    const selection = await dialog.showOpenDialog({
      title: 'Locate linked Postman file',
      properties: ['openFile'],
      filters: [{ name: 'JSON files', extensions: ['json'] }],
    })
    const path = selection.filePaths[0]
    return selection.canceled || !path ? undefined : fileSync.relocate(entityId, path)
  })
  ipcMain.handle('sync:unlink', (event, entityId: string) => {
    assertTopFrame(event)
    if (typeof entityId !== 'string') throw new Error('Invalid linked file.')
    return fileSync.unlink(entityId)
  })
  ipcMain.handle('sync:reveal', (event, entityId: string) => {
    assertTopFrame(event)
    if (typeof entityId !== 'string') throw new Error('Invalid linked file.')
    const path = fileSync.pathFor(entityId)
    if (!path) throw new Error('This item is not linked to a file.')
    shell.showItemInFolder(path)
  })
  ipcMain.handle('upload:choose', async (event): Promise<UploadFile | undefined> => {
    assertTopFrame(event)
    const selection = await dialog.showOpenDialog({
      title: 'Choose a file to upload',
      properties: ['openFile'],
    })
    const path = selection.filePaths[0]
    if (selection.canceled || !path) return undefined
    // Newman only reads files inside its working directory, so keep a copy there.
    const upload = `uploads/${randomUUID()}/${basename(path)}`
    const destination = join(app.getPath('userData'), 'files', upload)
    await mkdir(dirname(destination), { recursive: true })
    await copyFile(path, destination)
    return { path, upload }
  })
  ipcMain.handle('ca:choose', async (event) => {
    assertTopFrame(event)
    const selection = await dialog.showOpenDialog({
      title: 'Choose a CA certificate',
      properties: ['openFile'],
      filters: [
        { name: 'Certificates', extensions: ['pem', 'crt', 'cer'] },
        { name: 'All files', extensions: ['*'] },
      ],
    })
    return selection.canceled ? undefined : selection.filePaths[0]
  })
  ipcMain.handle('run:start', (event, runId: string, job: RunRequestJob) => {
    assertTopFrame(event)
    return startRun(runId, job, (runEvent) => {
      if (!event.sender.isDestroyed()) event.sender.send('run:event', runId, runEvent)
    })
  })
  ipcMain.handle('export:postman', async (event, selection: ExportSelection) => {
    assertTopFrame(event)
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner) throw new Error('No window available for the export dialog.')
    const { groups, files } = prepareExport(selection)
    if (files.length === 1) {
      const destination = await dialog.showSaveDialog(owner, {
        title: 'Export Postman file',
        defaultPath: exportFileName(files[0]),
        filters: [{ name: 'JSON files', extensions: ['json'] }],
      })
      if (destination.canceled) return undefined
      if (!destination.filePath) throw new Error('No export file was chosen.')
      await writeFile(destination.filePath, files[0].content)
    } else {
      const destination = await dialog.showOpenDialog(owner, {
        title: 'Choose Postman export folder',
        properties: ['openDirectory', 'createDirectory'],
      })
      if (destination.canceled) return undefined
      if (!destination.filePaths[0]) throw new Error('No export folder was chosen.')
      await writeExportFolder(destination.filePaths[0], groups)
    }
    return files.length
  })
  ipcMain.handle('mcp:launch', (event, request: McpLaunchRequest) => {
    assertTopFrame(event)
    return launchFor(request)
  })
  ipcMain.handle('mcp:install', async (event, request: McpInstallRequest) => {
    assertTopFrame(event)
    const launch = launchFor(request)
    if (request.client === 'vscode') {
      await shell.openExternal(vscodeInstallUrl(launch))
      return undefined
    }
    if (request.client === 'codex') {
      const path = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml')
      await writeConfig(path, (existing) => withCodexServer(existing, launch))
      return path
    }
    if (request.client === 'copilot') {
      const path = join(process.env.COPILOT_HOME || join(homedir(), '.copilot'), 'mcp-config.json')
      await writeConfig(path, (existing) => withCopilotServer(existing, launch))
      return path
    }
    throw new Error('Unknown AI tool.')
  })
  ipcMain.handle('run:stop', (event, runId: string) => {
    assertTopFrame(event)
    stopRun(runId)
  })

  let quitting = false
  app.on('before-quit', (event) => {
    if (quitApproved) return
    event.preventDefault()
    if (quitting) return
    quitting = true
    void flushWorkspace()
      .then(() => {
        quitApproved = true
        app.quit()
      })
      .catch((error: unknown) => {
        quitting = false
        showSaveError(error)
      })
  })
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
