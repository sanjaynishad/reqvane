import { create } from 'zustand'
import type { ReactNode } from 'react'
import { emptyRunResults, type RunResults } from '../core/results'
import type { AppState } from '../core/state'
import type { FileSyncStatus } from '../core/file-sync'

export type Section = 'collections' | 'environments' | 'runs'
export type Theme = 'light' | 'dark'
export type Layout = 'bottom' | 'right'
export interface Tab {
  type: 'request' | 'env' | 'runner' | 'settings'
  id: string
}
export type RequestTab = 'params' | 'auth' | 'headers' | 'body' | 'checks' | 'scripts'
export type ResponseTab = 'body' | 'headers' | 'cookies' | 'tests'

export interface Send {
  runId: string
  kind: 'loading' | 'cancelled' | 'finished'
  startedAt: number
  environmentId?: string
  results: RunResults
}

export interface RunnerRow {
  id: string
  name: string
  method: string
  path: string
}

export interface RunEnvironment {
  projectId: string
  project?: string
  name: string
  color?: string
}

export type RunFilter = 'all' | 'fail' | 'pass' | 'none'

export interface Runner {
  selected: Set<string>
  expanded: Set<string>
  delay: string
  stopOnFail: boolean
  status: 'setup' | 'running' | 'done' | 'stopped'
  runId?: string
  queue: RunnerRow[]
  results: RunResults
  environments: RunEnvironment[]
  error?: string
  filter: RunFilter
  open: Set<string>
}

export interface HistoryEntry {
  id: string
  label: string
  failed: number
  runner: Runner
}

export interface ParsedImport {
  file: string
  token?: string
  kind: 'collection' | 'environment'
  content: string
  name: string
  summary: string
  flags: { scripts: number; auth: number; uploads: number }
}

export type Overlay =
  | {
      type: 'import'
      files: ParsedImport[]
      error?: string
      project: string
      newName: string
      keepInSync: boolean
    }
  | { type: 'export'; selected: Set<string> }
  | { type: 'ai-tools' }
  | { type: 'move'; ids: string[] }
  | { type: 'delete-selection'; ids: string[] }
  | { type: 'new-project' }
  | { type: 'save'; id: string }
  | { type: 'rename'; id: string }
  | { type: 'prod'; ids: string[]; projects: string[] }
  | { type: 'peek' }
  | { type: 'palette' }

export interface MenuItem {
  label?: string
  header?: string
  lead?: ReactNode
  checked?: boolean
  danger?: boolean
  separator?: boolean
  run?: () => void
}

export interface MenuState {
  anchor: DOMRect
  items: MenuItem[]
}

export interface Toast {
  id: number
  message: string
  kind: 'ok' | 'bad'
  action?: { label: string; run: () => void }
}

export interface Store {
  data?: AppState
  loadError?: string
  section: Section
  tabs: Tab[]
  active: number
  requestTabs: Record<string, RequestTab>
  responseTab: ResponseTab
  responseView: 'pretty' | 'raw'
  layout: Layout
  theme: Theme
  timeoutMs: number
  filter: string
  collapsed: Set<string>
  responses: Record<string, Send>
  health: Record<string, 'ok' | 'bad'>
  runner?: Runner
  history: HistoryEntry[]
  log: string[]
  consoleOpen: boolean
  overlay?: Overlay
  menu?: MenuState
  toasts: Toast[]
  saving: boolean
  saveError?: string
  syncStatuses: Record<string, FileSyncStatus>
}

function stored<T extends string>(key: string, allowed: T[], fallback: T): T {
  const value = localStorage.getItem(key) as T | null
  return value && allowed.includes(value) ? value : fallback
}

const systemTheme = (): Theme =>
  matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

export const useStore = create<Store>(() => ({
  section: 'collections',
  tabs: [],
  active: 0,
  requestTabs: {},
  responseTab: 'body',
  responseView: 'pretty',
  layout: stored('reqvane-layout', ['bottom', 'right'], 'bottom'),
  theme: stored('reqvane-theme', ['light', 'dark'], systemTheme()),
  timeoutMs: Number(localStorage.getItem('reqvane-timeout')) || 30_000,
  filter: '',
  collapsed: new Set(),
  responses: {},
  health: {},
  history: [],
  log: [],
  consoleOpen: false,
  toasts: [],
  saving: false,
  syncStatuses: {},
}))

export const set = useStore.setState
export const get = useStore.getState

export const emptySend = (runId: string): Omit<Send, 'kind'> => ({
  runId,
  startedAt: Date.now(),
  results: emptyRunResults(),
})

/** Keeps references between projects and environments valid, as the saved-state schema requires. */
function normalize(data: AppState): AppState {
  const projects = data.projects.map((project) =>
    project.activeEnvironmentId &&
    !project.environments.some((item) => item.id === project.activeEnvironmentId)
      ? { ...project, activeEnvironmentId: undefined }
      : project,
  )
  const activeProjectId = projects.some((project) => project.id === data.activeProjectId)
    ? data.activeProjectId
    : projects[0]?.id
  return { ...data, projects, activeProjectId }
}

/** Changes saved data; the change is written to disk automatically. */
export function commit(change: (data: AppState) => AppState): void {
  const current = get().data
  if (current) set({ data: normalize(change(current)) })
}

let toastId = 0
export function toast(message: string, kind: Toast['kind'] = 'ok', action?: Toast['action']): void {
  const id = ++toastId
  set({ toasts: [...get().toasts, { id, message, kind, action }] })
  setTimeout(() => dismissToast(id), action ? 6000 : kind === 'bad' ? 8000 : 3500)
}

export function dismissToast(id: number): void {
  set({ toasts: get().toasts.filter((item) => item.id !== id) })
}

export const closeOverlay = () => set({ overlay: undefined })

export function log(line: string): void {
  set({ log: [...get().log, `${new Date().toLocaleTimeString()}  ${line}`].slice(-500) })
}

/** Loads saved data, then saves every later change. */
export function startPersistence(): () => void {
  let latestSave = 0
  const unsubscribe = useStore.subscribe((state, previous) => {
    if (!state.data || !previous.data || state.data === previous.data) return
    const save = ++latestSave
    const data = state.data
    set({ saving: true, saveError: undefined })
    void window.reqvane.saveState(data).then(
      () => {
        if (save === latestSave) set({ saving: false, saveError: undefined })
      },
      (error: unknown) => {
        if (save !== latestSave) return
        const message = error instanceof Error ? error.message : String(error)
        set({ saving: false, saveError: message })
        toast(`Could not save data: ${message}`, 'bad')
      },
    )
  })
  const stored = useStore.subscribe((state, previous) => {
    if (state.theme !== previous.theme) localStorage.setItem('reqvane-theme', state.theme)
    if (state.layout !== previous.layout) localStorage.setItem('reqvane-layout', state.layout)
    if (state.timeoutMs !== previous.timeoutMs) {
      localStorage.setItem('reqvane-timeout', String(state.timeoutMs))
    }
  })
  const syncEvents = window.reqvane.onSyncEvent((event) => {
    const previous = get().syncStatuses[event.entityId]
    set({ syncStatuses: { ...get().syncStatuses, [event.entityId]: event.status } })
    if ((event.status === 'invalid' || event.status === 'missing') && previous !== event.status) {
      toast(
        event.message ??
          (event.status === 'missing'
            ? 'A linked file is missing.'
            : 'A linked file could not be read or written.'),
        'bad',
      )
    }
  })
  void window.reqvane
    .fileSyncStatuses()
    .then((syncStatuses) => set({ syncStatuses }))
    .catch((error: unknown) =>
      toast(
        `Could not load file sync status: ${error instanceof Error ? error.message : String(error)}`,
        'bad',
      ),
    )
  return () => {
    unsubscribe()
    stored()
    syncEvents()
  }
}
