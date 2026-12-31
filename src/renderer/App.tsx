import { useEffect, useState, type DragEvent, type PointerEvent } from 'react'
import { listenForRunEvents, send } from './actions/run'
import {
  chooseImportFiles,
  applySyncedFile,
  contextProject,
  openImport,
  openRequest,
  openTab,
} from './actions/workspace'
import { Dialogs } from './components/Dialogs'
import { EnvironmentView, SettingsView } from './components/EnvironmentView'
import { Icon } from './components/Icon'
import { Menu, Toasts } from './components/Overlays'
import { RequestView, Welcome } from './components/RequestView'
import { RunnerView } from './components/RunnerView'
import { openExportDialog, Sidebar } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { Tabs } from './components/Tabs'
import { TopBar } from './components/TopBar'
import { activeEnvironment, locateRequest, orderedProjects, requestsInProject } from './lib/tree'
import { get, set, startPersistence, toast, useStore } from './store'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function load(isCurrent: () => boolean): Promise<void> {
  try {
    const { state, recoveryWarning } = await window.reqvane.loadState()
    if (!isCurrent() || get().data) return
    // Only the project you were in starts expanded, so the sidebar stays scannable.
    set({
      data: state,
      collapsed: new Set(
        state.projects
          .filter((project) => project.id !== state.activeProjectId)
          .map((project) => project.id),
      ),
    })
    const projects = orderedProjects(state)
    const current = projects.find((project) => project.id === state.activeProjectId) ?? projects[0]
    const first =
      current && (requestsInProject(current)[0] ?? projects.flatMap(requestsInProject)[0])
    for (const draft of state.drafts ?? []) openTab({ type: 'request', id: draft.request.id })
    if (first) openRequest(first.id)
    try {
      const syncStatuses = await window.reqvane.refreshFileSync()
      if (isCurrent()) set({ syncStatuses })
    } catch (error) {
      if (isCurrent()) toast(`Could not check linked files: ${message(error)}`, 'bad')
    }
    if (recoveryWarning) toast(recoveryWarning, 'bad')
  } catch (error) {
    if (!isCurrent()) return
    set({ loadError: message(error) })
    toast(`Could not load saved data: ${message(error)}`, 'bad')
  }
}

function activeRequestId(): string | undefined {
  const { tabs, active } = get()
  const tab = tabs[active]
  return tab?.type === 'request' ? tab.id : undefined
}

function handleShortcut(event: KeyboardEvent): void {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return
  const key = event.key.toLowerCase()
  const { overlay, data } = get()
  const id = activeRequestId()
  let run: (() => void) | undefined
  if (!event.shiftKey && key === 'k') run = () => set({ overlay: { type: 'palette' } })
  else if (overlay || !data) return
  else if (!event.shiftKey && key === 'o') run = () => void chooseImportFiles()
  else if (event.shiftKey && key === 'e') run = openExportDialog
  else if (!event.shiftKey && key === 'enter' && id) run = () => send(id)
  else if (!event.shiftKey && key === 's') {
    run = () =>
      locateRequest(data, id)?.draft
        ? set({ overlay: { type: 'save', id: id! } })
        : toast('Already saved. Changes save automatically.')
  }
  if (!run) return
  event.preventDefault()
  event.stopPropagation()
  if (!event.repeat) run()
}

async function importDropped(files: File[]): Promise<void> {
  if (!get().data) {
    toast('Wait for Reqvane to finish loading before importing files.', 'bad')
    return
  }
  try {
    openImport(await window.reqvane.importDroppedFiles(files))
  } catch (error) {
    toast(`Could not read dropped files: ${message(error)}`, 'bad')
  }
}

function View() {
  const data = useStore((state) => state.data)
  const loadError = useStore((state) => state.loadError)
  const tab = useStore((state) => state.tabs[state.active])
  if (!data) {
    return (
      <div className="center" aria-busy={!loadError}>
        <h2>{loadError ? 'Could not load Reqvane' : 'Loading Reqvane…'}</h2>
        {loadError && <p>{loadError} Restart the app to retry.</p>}
      </div>
    )
  }
  if (!tab) return <Welcome />
  if (tab.type === 'runner') return <RunnerView />
  if (tab.type === 'settings') return <SettingsView />
  if (tab.type === 'env') return <EnvironmentView key={tab.id} id={tab.id} />
  const found = locateRequest(data, tab.id)
  return found ? <RequestView found={found} /> : <Welcome />
}

export function App() {
  const theme = useStore((state) => state.theme)
  useStore((state) => state.data)
  useStore((state) => state.tabs[state.active]?.id)
  const environment = activeEnvironment(contextProject())
  const [sidebarWidth, setSidebarWidth] = useState(296)
  const [dropActive, setDropActive] = useState(false)

  useEffect(() => {
    let active = true
    const stopSaving = startPersistence()
    const stopListening = listenForRunEvents()
    const stopSync = window.reqvane.onSyncEvent(applySyncedFile)
    window.addEventListener('keydown', handleShortcut, true)
    void load(() => active)
    return () => {
      active = false
      stopSaving()
      stopListening()
      stopSync()
      window.removeEventListener('keydown', handleShortcut, true)
    }
  }, [])

  useEffect(() => {
    // The frame is tinted with the environment's colour, so Production is hard to miss.
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.env = environment?.color ?? 'none'
  }, [theme, environment?.color])

  const resize = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    setSidebarWidth(Math.max(240, Math.min(520, event.clientX)))
  }

  return (
    <div
      className="reqvane-app"
      data-theme={theme}
      onDragOver={(event: DragEvent) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDropActive(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropActive(false)
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDropActive(false)
        const files = Array.from(event.dataTransfer.files)
        if (files.length) void importDropped(files)
      }}
    >
      <TopBar />
      <div id="shell">
        <Sidebar width={sidebarWidth} />
        <div
          className="resizer vertical"
          role="separator"
          aria-label="Resize sidebar"
          aria-orientation="vertical"
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
          onPointerMove={resize}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') setSidebarWidth((value) => Math.max(240, value - 16))
            if (event.key === 'ArrowRight') setSidebarWidth((value) => Math.min(520, value + 16))
          }}
        />
        <main id="main">
          <Tabs />
          <div id="view">
            <View />
          </div>
        </main>
      </div>
      <StatusBar />
      <Menu />
      <Toasts />
      <Dialogs />
      {dropActive && (
        <div className="drop-overlay" aria-hidden="true">
          <Icon name="import" />
          <strong>Drop Postman files to import</strong>
          <span>Collections v2.1 and environments</span>
        </div>
      )}
    </div>
  )
}
