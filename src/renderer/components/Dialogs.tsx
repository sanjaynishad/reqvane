import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { CollectionItem, Folder, Project } from '../../core/model'
import { mcpClientConfig, type McpClient, type McpLaunch } from '../../core/mcp-config'
import { openRunner, startRun } from '../actions/run'
import {
  chooseImportFiles,
  confirmImport,
  contextProject,
  createProject,
  deleteNodes,
  moveCollections,
  newRequest,
  openEnvironment,
  openImport,
  openRequest,
  openTab,
  rename,
  saveDraft,
  setEnvironment,
} from '../actions/workspace'
import {
  activeEnvironment,
  explorerRoots,
  locate,
  orderedProjects,
  projectName,
  requestsIn,
  requestsInProject,
  visibleProjects,
} from '../lib/tree'
import { closeOverlay, get, set, toast, useStore, type Overlay } from '../store'
import { EnvDot, MethodTag, ProjectBadge } from './bits'
import { Icon, type IconName } from './Icon'
import { openExportDialog } from './Sidebar'

function Modal({
  label,
  className = 'dialog',
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className={className}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault()
        closeOverlay()
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeOverlay()
      }}
    >
      {children}
    </dialog>
  )
}

function Dialog({
  title,
  footer,
  onSubmit,
  children,
}: {
  title: string
  footer?: ReactNode
  onSubmit?: () => void
  children: ReactNode
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit?.()
  }
  return (
    <Modal label={title}>
      <form onSubmit={submit}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={closeOverlay}>
            <Icon name="x" />
          </button>
        </header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </form>
    </Modal>
  )
}

const Cancel = () => (
  <button type="button" className="btn" onClick={closeOverlay}>
    Cancel
  </button>
)

/** Choose a project, or name a new one. */
function ProjectPicker({
  project,
  newName,
  choose = false,
  onChange,
}: {
  project: string
  newName: string
  choose?: boolean
  onChange: (project: string, newName: string) => void
}) {
  const data = useStore((state) => state.data)!
  return (
    <>
      <label className="form-row">
        <span>Project</span>
        <select
          className="select"
          aria-label="Project"
          value={project}
          onChange={(event) => onChange(event.target.value, newName)}
        >
          {choose && (
            <option value="__choose" disabled>
              Choose a destination…
            </option>
          )}
          <option value="">No project</option>
          {visibleProjects(data).map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
          <option value="__new">New project…</option>
        </select>
      </label>
      {project === '__new' && (
        <label className="form-row">
          <span>Project name</span>
          <input
            className="input"
            aria-label="Project name"
            autoFocus
            placeholder="e.g. Project Gamma"
            value={newName}
            onChange={(event) => onChange(project, event.target.value)}
          />
        </label>
      )}
    </>
  )
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

function ImportDialog({ overlay }: { overlay: Extract<Overlay, { type: 'import' }> }) {
  const [over, setOver] = useState(false)
  const { files, error } = overlay
  const collections = files.filter((file) => file.kind === 'collection').length
  const unlinkedFiles = files.filter((file) => !file.token).length
  const total = (key: 'scripts' | 'auth' | 'uploads') =>
    files.reduce((sum, file) => sum + file.flags[key], 0)
  // One line per kind of problem, however many files are picked.
  const warnings = [
    total('scripts') &&
      `${plural(total('scripts'), 'collection')} with scripts. Run only collections you trust.`,
    total('auth') &&
      `${plural(total('auth'), 'request')} with a sign-in type you can’t edit here. It is kept unchanged.`,
    total('uploads') &&
      `${plural(total('uploads'), 'request')} that upload files. Choose those files again before sending.`,
  ].filter((warning): warning is string => !!warning)
  return (
    <Dialog
      title="Import"
      onSubmit={confirmImport}
      footer={
        <>
          <Cancel />
          <button type="submit" className="btn primary" disabled={!files.length}>
            Import{files.length ? ` ${files.length}` : ''}
          </button>
        </>
      }
    >
      {error && (
        <div className="banner warn" role="alert">
          <Icon name="error" />
          <span>{error}</span>
        </div>
      )}
      {files.length > 0 && (
        <>
          <p className="hint">
            <b>{plural(collections, 'collection')}</b> and{' '}
            <b>{plural(files.length - collections, 'environment')}</b> found.
          </p>
          <ProjectPicker
            project={overlay.project}
            newName={overlay.newName}
            onChange={(project, newName) => set({ overlay: { ...overlay, project, newName } })}
          />
          <label className="check-row">
            <input
              type="checkbox"
              checked={overlay.keepInSync}
              onChange={(event) =>
                set({ overlay: { ...overlay, keepInSync: event.target.checked } })
              }
            />
            <span>Keep imported files in sync on disk</span>
          </label>
          {!!unlinkedFiles && (
            <p className="hint">
              {plural(unlinkedFiles, 'file')} have no filesystem path and will be saved only in
              Reqvane.
            </p>
          )}
          {warnings.map((warning) => (
            <div className="banner warn" key={warning}>
              <Icon name="alert" />
              <span>{warning}</span>
            </div>
          ))}
          <div className="file-list scroll">
            {files.map((file, index) => (
              <div className="file-card" key={index}>
                <Icon name={file.kind === 'collection' ? 'library' : 'layers'} />
                <div className="grow">
                  <b>{file.name}</b>
                  <small>{file.summary}</small>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      <div
        className={`dropzone ${over ? 'over' : ''}`}
        onDragOver={(event) => {
          event.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={() => setOver(false)}
      >
        <Icon name="import" />
        <div>
          <b>Drop Postman files here</b>
          <br />
          Collections (v2.1) and environments
        </div>
        <button type="button" className="btn" onClick={() => void chooseImportFiles()}>
          Choose files
        </button>
      </div>
    </Dialog>
  )
}

interface Exportable {
  id: string
  kind: 'collection' | 'environment'
  name: string
  summary: string
  secrets: boolean
  project: Project
}

const safeName = (name: string) => name.replace(/[\\/:*?"<>|]/g, '_')
const fileName = (item: Exportable) => `${safeName(item.name)}.postman_${item.kind}.json`

function ExportDialog({ overlay }: { overlay: Extract<Overlay, { type: 'export' }> }) {
  const data = useStore((state) => state.data)!
  const [filter, setFilter] = useState('')
  const [secrets, setSecrets] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const { selected } = overlay
  const items: Exportable[] = orderedProjects(data).flatMap((project) => [
    ...project.collections.map((collection): Exportable => ({
      id: collection.id,
      kind: 'collection',
      name: collection.name,
      summary: plural(requestsIn(collection.items).length, 'request'),
      secrets: !!collection.variables?.some((item) => item.source?.fields.type === 'secret'),
      project,
    })),
    ...project.environments.map((environment): Exportable => ({
      id: environment.id,
      kind: 'environment',
      name: environment.name,
      summary: plural(environment.variables.length, 'variable'),
      secrets: environment.variables.some((item) => item.source?.fields.type === 'secret'),
      project,
    })),
  ])
  const query = filter.trim().toLowerCase()
  const shown = items.filter((item) =>
    `${item.project.ungrouped ? '' : item.project.name} ${item.name}`.toLowerCase().includes(query),
  )
  const chosen = items.filter((item) => selected.has(item.id))
  const select = (ids: string[], on: boolean) => {
    const next = new Set(selected)
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)))
    set({ overlay: { type: 'export', selected: next } })
  }

  async function exportFiles() {
    if (!chosen.length || busy) return
    setBusy(true)
    setError(undefined)
    try {
      const count = await window.reqvane.exportPostman({
        projects: orderedProjects(data)
          .map((project) => ({
            ...project,
            activeEnvironmentId: undefined,
            collections: project.collections.filter((item) => selected.has(item.id)),
            environments: project.environments.filter((item) => selected.has(item.id)),
          }))
          .filter((project) => project.collections.length || project.environments.length),
        includeSecrets: secrets,
      })
      if (count !== undefined) {
        closeOverlay()
        toast(count === 1 ? `Exported ${fileName(chosen[0])}` : `Exported ${count} files`)
      }
    } catch (failure) {
      setError(`Export failed: ${failure instanceof Error ? failure.message : String(failure)}`)
    } finally {
      setBusy(false)
    }
  }

  const row = (item: Exportable) => {
    const path = item.project.ungrouped
      ? fileName(item)
      : `${safeName(item.project.name)}/${fileName(item)}`
    return (
      <label className={`file-card ${item.project.ungrouped ? '' : 'nested'}`} key={item.id}>
        <input
          type="checkbox"
          aria-label={`${item.kind === 'collection' ? 'Collection' : 'Environment'}: ${item.name}`}
          checked={selected.has(item.id)}
          disabled={busy}
          onChange={(event) => select([item.id], event.target.checked)}
        />
        <Icon name={item.kind === 'collection' ? 'library' : 'layers'} />
        <div className="grow">
          <b>{item.name}</b>
          <small>
            {item.summary} · {path}
          </small>
        </div>
      </label>
    )
  }
  const loose = shown.filter((item) => item.project.ungrouped)
  const note = !chosen.length
    ? 'Choose at least one item.'
    : chosen.length === 1
      ? `You’ll choose where to save ${fileName(chosen[0])}.`
      : `You’ll choose a folder for ${chosen.length} files.${chosen.some((item) => !item.project.ungrouped) ? ' Each project gets its own subfolder.' : ''}`
  return (
    <Dialog
      title="Export"
      onSubmit={() => void exportFiles()}
      footer={
        <>
          <Cancel />
          <button type="submit" className="btn primary" disabled={!chosen.length || busy}>
            <Icon name="export" />{' '}
            {busy ? 'Exporting…' : `Export${chosen.length ? ` ${chosen.length}` : ''}`}
          </button>
        </>
      }
    >
      <p className="hint">
        Saved in Postman’s format (Collection v2.1), so you can import the files back into Reqvane
        or Postman.
      </p>
      <div className="toolbar">
        <input
          className="input"
          placeholder="Filter by name"
          aria-label="Filter by name"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
        <span className="spacer" />
        <button
          type="button"
          className="btn small ghost"
          onClick={() =>
            select(
              items.map((item) => item.id),
              true,
            )
          }
        >
          Select all
        </button>
        <button
          type="button"
          className="btn small ghost"
          onClick={() => set({ overlay: { type: 'export', selected: new Set() } })}
        >
          Clear
        </button>
      </div>
      <div className="file-list scroll export-list">
        {visibleProjects(data).map((project) => {
          const rows = shown.filter((item) => item.project === project)
          if (!rows.length) return null
          const picked = rows.filter((item) => selected.has(item.id)).length
          return (
            <div className="export-group" key={project.id}>
              <label className="group-head">
                <input
                  type="checkbox"
                  aria-label={`Everything in ${project.name}`}
                  checked={picked === rows.length}
                  ref={(box) => {
                    if (box) box.indeterminate = picked > 0 && picked < rows.length
                  }}
                  onChange={(event) =>
                    select(
                      rows.map((item) => item.id),
                      event.target.checked,
                    )
                  }
                />
                <ProjectBadge project={project} />
                <b>{project.name}</b>
              </label>
              {rows.map(row)}
            </div>
          )
        })}
        {loose.length > 0 && <div className="section-title">Not in a project</div>}
        {loose.map(row)}
        {!shown.length && <p className="hint">Nothing matches.</p>}
      </div>
      {chosen.some((item) => item.secrets) && (
        <>
          <label className="switch">
            <input
              type="checkbox"
              checked={secrets}
              disabled={busy}
              onChange={(event) => setSecrets(event.target.checked)}
            />
            Include secret values
          </label>
          {secrets ? (
            <div className="banner warn spaced">
              <Icon name="alert" />
              <span>
                Secret values will be saved as plain text. Don’t share or commit these files.
              </span>
            </div>
          ) : (
            <p className="hint">Secret variables are exported with empty values.</p>
          )}
        </>
      )}
      <p className="hint">{note} Files you imported are not changed.</p>
      {error && (
        <div className="banner warn" role="alert">
          <Icon name="error" />
          <span>{error}</span>
        </div>
      )}
    </Dialog>
  )
}

interface Shareable {
  id: string
  kind: 'collection' | 'environment'
  name: string
  summary: string
  project: Project
}

const aiClients: {
  id: McpClient
  label: string
  add?: string
  where: ReactNode
}[] = [
  {
    id: 'vscode',
    label: 'VS Code',
    add: 'Add to VS Code',
    where: (
      <>
        <b>Add to VS Code</b> opens VS Code, which asks you to install the server. Then use GitHub
        Copilot in agent mode. To add it by hand, paste the configuration into{' '}
        <code>.vscode/mcp.json</code>.
      </>
    ),
  },
  {
    id: 'codex',
    label: 'Codex',
    add: 'Add to Codex',
    where: (
      <>
        <b>Add to Codex</b> saves it in <code>~/.codex/config.toml</code> (on Windows,{' '}
        <code>%USERPROFILE%\.codex\config.toml</code>). Then restart Codex.
      </>
    ),
  },
  {
    id: 'copilot',
    label: 'Copilot CLI',
    add: 'Add to Copilot CLI',
    where: (
      <>
        <b>Add to Copilot CLI</b> saves it in <code>~/.copilot/mcp-config.json</code>, which GitHub
        Copilot CLI reads. Then start a new Copilot session.
      </>
    ),
  },
  {
    id: 'other',
    label: 'Other',
    where: <>Most MCP clients accept this format, for example in an mcp.json file.</>,
  },
]

function AiToolsDialog() {
  const data = useStore((state) => state.data)!
  const statuses = useStore((state) => state.syncStatuses)
  const items: Shareable[] = orderedProjects(data).flatMap((project) => [
    ...project.collections.map((collection): Shareable => ({
      id: collection.id,
      kind: 'collection',
      name: collection.name,
      summary: plural(requestsIn(collection.items).length, 'request'),
      project,
    })),
    ...project.environments.map((environment): Shareable => ({
      id: environment.id,
      kind: 'environment',
      name: environment.name,
      summary: plural(environment.variables.length, 'variable'),
      project,
    })),
  ])
  const linked = items.filter((item) => statuses[item.id] && statuses[item.id] !== 'missing')
  const [selected, setSelected] = useState(() => new Set(linked.map((item) => item.id)))
  const [allowWrite, setAllowWrite] = useState(false)
  const [allowRun, setAllowRun] = useState(false)
  const [shareResponses, setShareResponses] = useState(false)
  const [client, setClient] = useState<McpClient>('vscode')
  const [launch, setLaunch] = useState<{ key: string; launch?: McpLaunch; error?: string }>()
  const chosen = linked.filter((item) => selected.has(item.id))
  const entityIds = chosen.map((item) => item.id).join('\n')
  const shared = chosen.some((item) => item.kind === 'collection')
  const key = JSON.stringify([entityIds, allowWrite, allowRun, shareResponses])

  useEffect(() => {
    if (!shared) return
    let current = true
    window.reqvane
      .mcpLaunch({
        entityIds: entityIds.split('\n'),
        allowWrite,
        allowRun,
        shareResponses: allowRun && shareResponses,
      })
      .then(
        (result) => current && setLaunch({ key, launch: result }),
        (failure: unknown) =>
          current &&
          setLaunch({ key, error: failure instanceof Error ? failure.message : String(failure) }),
      )
    return () => {
      current = false
    }
  }, [key, entityIds, shared, allowWrite, allowRun, shareResponses])

  const current = shared && launch?.key === key ? launch : undefined
  const error = current?.error
  const config = current?.launch && mcpClientConfig(current.launch, client)
  const copy = () => {
    if (!config) return
    void navigator.clipboard.writeText(config).then(
      () => toast('Copied the AI tool configuration'),
      () => toast('Could not copy to the clipboard', 'bad'),
    )
  }
  const option = aiClients.find((item) => item.id === client)!
  const [adding, setAdding] = useState(false)
  const add = () => {
    if (!config || client === 'other') return
    setAdding(true)
    window.reqvane
      .mcpInstall({
        client,
        entityIds: entityIds.split('\n'),
        allowWrite,
        allowRun,
        shareResponses: allowRun && shareResponses,
      })
      .then(
        (path) =>
          toast(path ? `Added Reqvane to ${option.label} in ${path}` : `Opened ${option.label}`),
        (failure: unknown) =>
          toast(failure instanceof Error ? failure.message : String(failure), 'bad'),
      )
      .finally(() => setAdding(false))
  }
  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected)
    if (on) next.add(id)
    else next.delete(id)
    setSelected(next)
  }
  const row = (item: Shareable) => (
    <label className={`file-card ${item.project.ungrouped ? '' : 'nested'}`} key={item.id}>
      <input
        type="checkbox"
        aria-label={`${item.kind === 'collection' ? 'Collection' : 'Environment'}: ${item.name}`}
        checked={selected.has(item.id)}
        onChange={(event) => toggle(item.id, event.target.checked)}
      />
      <Icon name={item.kind === 'collection' ? 'library' : 'layers'} />
      <div className="grow">
        <b>{item.name}</b>
        <small>{item.summary}</small>
      </div>
    </label>
  )
  const permission = (
    label: string,
    value: boolean,
    change: (on: boolean) => void,
    off = false,
  ) => (
    <label className="switch">
      <input
        type="checkbox"
        checked={value && !off}
        disabled={off}
        onChange={(event) => change(event.target.checked)}
      />
      {label}
    </label>
  )
  return (
    <Dialog
      title="Connect AI tools"
      footer={
        <>
          <button type="button" className="btn" onClick={closeOverlay}>
            Close
          </button>
          <button
            type="button"
            className={`btn ${option.add ? '' : 'primary'}`}
            disabled={!config}
            onClick={copy}
          >
            <Icon name="copy" /> Copy configuration
          </button>
          {option.add && (
            <button
              type="button"
              className="btn primary"
              disabled={!config || adding}
              onClick={add}
            >
              <Icon name="plus" /> {option.add}
            </button>
          )}
        </>
      }
    >
      <p className="hint">
        Let AI tools such as GitHub Copilot or Codex read your requests, run them and update their
        tests. They use the files you choose here through MCP, and Reqvane shows their changes as
        soon as they save.
      </p>
      {!linked.length ? (
        <div className="banner info">
          <Icon name="info" />
          <span>
            Only collections kept in sync with a file can be shared. Import a Postman file with
            “Keep imported files in sync on disk” turned on, then come back here.
          </span>
        </div>
      ) : (
        <>
          <div className="file-list scroll export-list">
            {visibleProjects(data).map((project) => {
              const rows = linked.filter((item) => item.project === project)
              if (!rows.length) return null
              return (
                <div className="export-group" key={project.id}>
                  <div className="group-head">
                    <ProjectBadge project={project} />
                    <b>{project.name}</b>
                  </div>
                  {rows.map(row)}
                </div>
              )
            })}
            {linked.some((item) => item.project.ungrouped) && (
              <div className="section-title">Not in a project</div>
            )}
            {linked.filter((item) => item.project.ungrouped).map(row)}
          </div>
          <div className="ai-permissions">
            {permission('Edit tests', allowWrite, setAllowWrite)}
            {permission('Send requests', allowRun, setAllowRun)}
            {permission('Share response bodies', shareResponses, setShareResponses, !allowRun)}
          </div>
          <p className="hint">
            Request definitions (including URLs, headers, bodies and scripts) are shared. Remove
            literal secrets before sharing. Environment values are not returned directly.
            {allowRun && ' Check and error messages can contain values.'}
          </p>
          {allowRun && shareResponses && (
            <div className="banner warn spaced">
              <Icon name="alert" />
              <span>
                Response bodies go to your AI tool and its provider. Turn this off for responses
                with personal or secret data.
              </span>
            </div>
          )}
          <div className="segmented" role="group" aria-label="AI tool">
            {aiClients.map((option) => (
              <button
                type="button"
                key={option.id}
                className={client === option.id ? 'active' : ''}
                aria-pressed={client === option.id}
                onClick={() => setClient(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
          {!shared ? (
            <p className="hint">Choose at least one collection.</p>
          ) : (
            config && (
              <>
                <pre className="ai-config" aria-label="AI tool configuration">
                  {config}
                </pre>
                <p className="hint">
                  {option.where} After changing these settings, add Reqvane again and restart the
                  server in your AI tool.
                </p>
              </>
            )
          )}
        </>
      )}
      {error && (
        <div className="banner warn" role="alert">
          <Icon name="error" />
          <span>{error}</span>
        </div>
      )}
    </Dialog>
  )
}

function MoveDialog({ ids }: { ids: string[] }) {
  const data = useStore((state) => state.data)
  const found = ids.map((id) => locate(data, id)).filter((item) => item?.kind === 'collection')
  const source = found[0]?.project
  const [target, setTarget] = useState({
    project:
      source && found.every(({ project }) => project.id === source.id)
        ? source.ungrouped
          ? ''
          : source.id
        : '__choose',
    newName: '',
  })
  const canMove =
    found.length === ids.length &&
    target.project !== '__choose' &&
    found.some(({ project }) => (project.ungrouped ? '' : project.id) !== target.project)
  const move = () => {
    if (!canMove) return
    closeOverlay()
    moveCollections(
      ids,
      target.project === '__new' ? { newName: target.newName } : target.project || undefined,
    )
  }
  return (
    <Dialog
      title={`Move ${ids.length === 1 && found[0] ? found[0].node.name : plural(ids.length, 'collection')}`}
      onSubmit={move}
      footer={
        <>
          <Cancel />
          <button type="submit" className="btn primary" disabled={!canMove}>
            Move
          </button>
        </>
      }
    >
      <ProjectPicker
        project={target.project}
        newName={target.newName}
        choose
        onChange={(project, newName) => setTarget({ project, newName })}
      />
      {found.length !== ids.length && (
        <p className="hint" role="alert">
          Some selected collections are no longer available.
        </p>
      )}
    </Dialog>
  )
}

function DeleteSelectionDialog({ ids }: { ids: string[] }) {
  const data = useStore((state) => state.data)
  const roots = explorerRoots(data, ids)
  return (
    <Dialog
      title={
        roots.length === 1
          ? `Delete ${roots[0].node.name}?`
          : `Delete ${plural(roots.length, 'item')}?`
      }
      onSubmit={() => {
        if (!roots.length) return
        closeOverlay()
        deleteNodes(ids)
      }}
      footer={
        <>
          <Cancel />
          <button type="submit" className="btn danger" disabled={!roots.length}>
            Delete
          </button>
        </>
      }
    >
      {roots.length ? (
        <>
          {roots.length > 1 && (
            <p className="hint">
              {roots
                .slice(0, 4)
                .map(({ node }) => node.name)
                .join(', ')}
              {roots.length > 4 && `, and ${roots.length - 4} more`}
            </p>
          )}
          <p className="hint">
            Selected items are deleted with their contents. Source files are not deleted, but
            removing folders or requests updates any linked collection files.
          </p>
        </>
      ) : (
        <p className="hint" role="alert">
          The selected items are no longer available.
        </p>
      )}
    </Dialog>
  )
}

function NameDialog({
  title,
  label,
  initial = '',
  confirm,
  placeholder,
  hint,
  onConfirm,
}: {
  title: string
  label: string
  initial?: string
  confirm: string
  placeholder?: string
  hint?: string
  onConfirm: (name: string) => void
}) {
  const [name, setName] = useState(initial)
  return (
    <Dialog
      title={title}
      onSubmit={() => {
        if (!name.trim()) return
        closeOverlay()
        onConfirm(name.trim())
      }}
      footer={
        <>
          <Cancel />
          <button type="submit" className="btn primary" disabled={!name.trim()}>
            {confirm}
          </button>
        </>
      }
    >
      {hint && <p className="hint">{hint}</p>}
      <label className="form-row">
        <span>{label}</span>
        <input
          className="input"
          aria-label={label}
          autoFocus
          placeholder={placeholder}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onFocus={(event) => event.target.select()}
        />
      </label>
    </Dialog>
  )
}

function saveTargets() {
  const data = get().data!
  return orderedProjects(data).flatMap((project) =>
    project.collections.flatMap((collection) => {
      const prefix = [...(project.ungrouped ? [] : [project.name]), collection.name]
      const list: [string, string][] = [[collection.id, prefix.join(' / ')]]
      const walk = (items: CollectionItem[], path: string[]) =>
        items
          .filter((item): item is Folder => item.kind === 'folder')
          .forEach((folder) => {
            list.push([folder.id, [...path, folder.name].join(' / ')])
            walk(folder.items, [...path, folder.name])
          })
      walk(collection.items, prefix)
      return list
    }),
  )
}

function SaveDialog({ id }: { id: string }) {
  const found = locate(get().data, id)
  const targets = useMemo(() => saveTargets(), [])
  const [name, setName] = useState(found?.node.name ?? '')
  const [target, setTarget] = useState(() => {
    const project = found?.project
    return project?.collections[0]?.id ?? targets[0]?.[0] ?? ''
  })
  return (
    <Dialog
      title="Save to collection"
      onSubmit={() => {
        closeOverlay()
        saveDraft(id, name, target)
      }}
      footer={
        <>
          <Cancel />
          <button type="submit" className="btn primary">
            Save
          </button>
        </>
      }
    >
      <label className="form-row">
        <span>Request name</span>
        <input
          className="input"
          aria-label="Request name"
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          onFocus={(event) => event.target.select()}
        />
      </label>
      <label className="form-row">
        <span>Save in</span>
        <select
          className="select"
          aria-label="Save in"
          value={target}
          onChange={(event) => setTarget(event.target.value)}
        >
          {targets.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
          {!targets.length && <option value="">New collection</option>}
        </select>
      </label>
    </Dialog>
  )
}

function ProdDialog({ overlay }: { overlay: Extract<Overlay, { type: 'prod' }> }) {
  return (
    <Dialog
      title="Run against Production?"
      onSubmit={() => {
        closeOverlay()
        startRun({ ids: new Set(overlay.ids), confirmed: true })
      }}
      footer={
        <>
          <Cancel />
          <button type="submit" className="btn primary">
            Run on Production
          </button>
        </>
      }
    >
      <div className="banner warn">
        <Icon name="alert" />
        <span>
          <b>{overlay.projects.join(', ')}</b> will use a Production environment. Requests that
          create, change or delete data will really happen.
        </span>
      </div>
    </Dialog>
  )
}

function PeekDialog() {
  const project = contextProject()
  const environment = activeEnvironment(project)
  return (
    <Dialog
      title={`${projectName(project)} · ${environment?.name ?? 'No environment'}`}
      footer={
        environment && (
          <button type="button" className="btn" onClick={() => openEnvironment(environment.id)}>
            Edit
          </button>
        )
      }
    >
      {environment ? (
        <table className="kv readonly">
          <thead>
            <tr>
              <th>Variable</th>
              <th>Current value</th>
            </tr>
          </thead>
          <tbody>
            {environment.variables
              .filter((item) => item.enabled)
              .map((item, index) => (
                <tr key={index}>
                  <td>{item.key}</td>
                  <td>
                    {item.source?.fields.type === 'secret' ? '••••••••' : String(item.value ?? '')}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      ) : (
        <p className="hint">No environment is selected.</p>
      )}
    </Dialog>
  )
}

interface Command {
  lead: ReactNode
  label: string
  hint: string
  run: () => void
}

function commands(): Command[] {
  const data = get().data
  if (!data) return []
  const list: Command[] = []
  const icon = (name: IconName) => <Icon name={name} />
  for (const project of orderedProjects(data)) {
    for (const collection of project.collections) {
      const walk = (items: CollectionItem[], path: string[]) => {
        for (const item of items) {
          if (item.kind === 'folder') walk(item.items, [...path, item.name])
          else {
            list.push({
              lead: <MethodTag method={item.request.method} />,
              label: item.name,
              hint: path.join(' / '),
              run: () => openRequest(item.id),
            })
          }
        }
      }
      walk(collection.items, [...(project.ungrouped ? [] : [project.name]), collection.name])
      list.push({
        lead: icon('play'),
        label: `Run ${collection.name}`,
        hint: 'Action',
        run: () => openRunner(requestsIn(collection.items).map((item) => item.id)),
      })
    }
  }
  for (const project of visibleProjects(data)) {
    list.push({
      lead: <ProjectBadge project={project} />,
      label: `Run all of ${project.name}`,
      hint: 'Project',
      run: () => openRunner(requestsInProject(project).map((item) => item.id)),
    })
  }
  for (const project of orderedProjects(data)) {
    for (const environment of project.environments) {
      list.push({
        lead: <EnvDot color={environment.color} />,
        label: `Use ${environment.name}`,
        hint: `Environment · ${projectName(project)}`,
        run: () => setEnvironment(project.id, environment.id),
      })
    }
  }
  list.push(
    { lead: icon('plus'), label: 'New request', hint: 'Action', run: newRequest },
    {
      lead: icon('import'),
      label: 'Import collection or environment',
      hint: 'Action',
      run: () => openImport(),
    },
    {
      lead: icon('export'),
      label: 'Export collections or environments',
      hint: 'Action',
      run: openExportDialog,
    },
    {
      lead: icon('terminal'),
      label: 'Connect AI tools (MCP)',
      hint: 'Action',
      run: () => set({ overlay: { type: 'ai-tools' } }),
    },
    {
      lead: icon('moon'),
      label: 'Toggle light or dark theme',
      hint: 'Action',
      run: () => set({ theme: get().theme === 'dark' ? 'light' : 'dark' }),
    },
    {
      lead: icon('settings'),
      label: 'Open settings',
      hint: 'Action',
      run: () => openTab({ type: 'settings', id: 'settings' }),
    },
  )
  return list
}

function Palette() {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const all = useMemo(() => commands(), [])
  const matches = all
    .filter((command) =>
      `${command.label} ${command.hint}`.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .slice(0, 100)
  const index = Math.max(0, Math.min(selected, matches.length - 1))
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    list.current?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
  }, [index, query])
  const execute = (command: Command | undefined) => {
    if (!command) return
    closeOverlay()
    command.run()
  }
  return (
    <Modal label="Search" className="dialog palette">
      <input
        autoFocus
        aria-label="Search requests and actions"
        placeholder="Search requests, environments and actions"
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={matches.length ? `palette-option-${index}` : undefined}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setSelected(0)
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setSelected(index + (event.key === 'ArrowDown' ? 1 : -1))
          } else if (event.key === 'Enter') {
            event.preventDefault()
            execute(matches[index])
          }
        }}
      />
      <ul id="palette-list" role="listbox" ref={list}>
        {matches.map((command, position) => (
          <li
            key={position}
            id={`palette-option-${position}`}
            role="option"
            aria-selected={position === index}
            className={position === index ? 'selected' : ''}
            onClick={() => execute(command)}
            onMouseMove={() => setSelected(position)}
          >
            {command.lead}
            <span className="grow">{command.label}</span>
            <small>{command.hint}</small>
          </li>
        ))}
        {!matches.length && <li>No matches</li>}
      </ul>
    </Modal>
  )
}

export function Dialogs() {
  const overlay = useStore((state) => state.overlay)
  if (!overlay) return null
  switch (overlay.type) {
    case 'import':
      return <ImportDialog overlay={overlay} />
    case 'export':
      return <ExportDialog overlay={overlay} />
    case 'ai-tools':
      return <AiToolsDialog />
    case 'move':
      return <MoveDialog ids={overlay.ids} />
    case 'delete-selection':
      return <DeleteSelectionDialog ids={overlay.ids} />
    case 'new-project':
      return (
        <NameDialog
          title="New project"
          label="Name"
          confirm="Create"
          placeholder="e.g. Project Gamma"
          hint="Projects group related collections and their environments, such as one team or product."
          onConfirm={(name) => {
            createProject(name)
            set({ section: 'collections' })
            toast(`Created project “${name}”`)
          }}
        />
      )
    case 'rename': {
      const found = locate(get().data, overlay.id)
      return (
        <NameDialog
          key={overlay.id}
          title="Rename"
          label="Name"
          confirm="Rename"
          initial={found?.node.name}
          onConfirm={(name) => rename(overlay.id, name)}
        />
      )
    }
    case 'save':
      return <SaveDialog key={overlay.id} id={overlay.id} />
    case 'prod':
      return <ProdDialog overlay={overlay} />
    case 'peek':
      return <PeekDialog />
    case 'palette':
      return <Palette />
  }
}
