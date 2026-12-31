import type { Collection, Environment, Project } from './model'
import type { AppState, StateLoadResult } from './state'
import type { FileSyncStatus, LinkedFileKind, SyncEvent } from './file-sync'
import type { McpInstallRequest, McpLaunch, McpLaunchRequest } from './mcp-config'

export interface ImportFile {
  name: string
  content: string
  token?: string
}

export interface UploadFile {
  /** Path of the file the user chose; this is what exports keep. */
  path: string
  /** The copy Newman reads, relative to the runner's working directory. */
  upload: string
}

export interface ExportSelection {
  projects: Project[]
  includeSecrets: boolean
}

export interface RunJob {
  collection: Collection
  environment?: Environment
  /** Run only this request or folder. Parent scripts, auth and variables still apply. */
  itemId?: string
  /** Maximum request duration in milliseconds. Defaults to 30 seconds. */
  timeoutRequestMs?: number
  /** Maximum script duration in milliseconds. Defaults to 10 seconds. */
  timeoutScriptMs?: number
  /** Pause between requests in milliseconds. */
  delayMs?: number
  /** Stop at the first failed request or check; also skips the rest of a batch. */
  bail?: boolean
}

export interface RunBatchJob {
  jobs: RunJob[]
}

export type RunRequestJob = RunJob | RunBatchJob

/** Progress of a run. `done` is always the last event. */
export type RunEvent =
  | {
      type: 'request'
      itemId: string
      name: string
      method: string
      url: string
      status?: number
      statusText?: string
      responseTime?: number
      responseSize?: number
      responseHeaders?: { key: string; value: string }[]
      responseBody?: string
      responseBodyTruncated?: boolean
      error?: string
      errorCode?: string
    }
  | {
      type: 'assertion'
      itemId: string
      name: string
      passed: boolean
      skipped: boolean
      error?: string
    }
  | { type: 'script-error'; itemId: string; message: string }
  | { type: 'done'; error?: string }

/** What the main process sends to the runner process. */
export interface RunnerRequest {
  job: RunRequestJob
  workingDir: string
}

/** The API the preload script exposes to the UI. */
export interface ReqvaneApi {
  run(runId: string, job: RunRequestJob): Promise<void>
  stop(runId: string): Promise<void>
  onRunEvent(listener: (runId: string, event: RunEvent) => void): () => void
  loadState(): Promise<StateLoadResult>
  saveState(state: AppState): Promise<void>
  chooseImportFiles(): Promise<ImportFile[] | undefined>
  importDroppedFiles(files: File[]): Promise<ImportFile[]>
  linkImportedFiles(
    registrations: { token: string; entityId: string; kind: LinkedFileKind }[],
  ): Promise<void>
  fileSyncStatuses(): Promise<Record<string, FileSyncStatus>>
  refreshFileSync(): Promise<Record<string, FileSyncStatus>>
  onSyncEvent(listener: (event: SyncEvent) => void): () => void
  resolveFileSync(entityId: string, choice: 'mine' | 'disk', state: AppState): Promise<SyncEvent>
  relocateLinkedFile(entityId: string): Promise<SyncEvent | undefined>
  unlinkFile(entityId: string): Promise<void>
  revealLinkedFile(entityId: string): Promise<void>
  chooseUploadFile(): Promise<UploadFile | undefined>
  chooseCaFile(): Promise<string | undefined>
  exportPostman(selection: ExportSelection): Promise<number | undefined>
  mcpLaunch(request: McpLaunchRequest): Promise<McpLaunch>
  /** Adds Reqvane to an AI tool. Resolves to the configuration file written, if any. */
  mcpInstall(request: McpInstallRequest): Promise<string | undefined>
}
