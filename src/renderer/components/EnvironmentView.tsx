import type { Environment, EnvironmentColor, Variable } from '../../core/model'
import { deleteEnvironment, moveEnvironment, rename, setEnvironment } from '../actions/workspace'
import { locate, looseProject, projectName, updateEnvironment, visibleProjects } from '../lib/tree'
import { commit, set, toast, useStore } from '../store'
import { EnvDot, ProjectBadge } from './bits'
import { Icon } from './Icon'
import { KeyValueTable, type Row } from './KeyValueTable'
import { NameInput } from './NameInput'

type VariableRow = Row & { origin?: Variable }

function toRow(variable: Variable): VariableRow {
  return {
    key: variable.key ?? '',
    value: String(variable.value ?? ''),
    disabled: !variable.enabled,
    secret: variable.source?.fields.type === 'secret',
    origin: variable,
  }
}

/** Keeps the imported fields and value types of variables that weren't edited. */
function toVariable(row: VariableRow): Variable {
  const origin = row.origin
  const fields: Record<string, unknown> = { ...origin?.source?.fields }
  if (row.secret) fields.type = 'secret'
  else if (fields.type === 'secret') delete fields.type
  const unchanged = origin && String(origin.value ?? '') === row.value
  return {
    key: row.key,
    value: unchanged ? origin.value : row.value,
    enabled: !row.disabled,
    ...(origin?.source || Object.keys(fields).length
      ? { source: { format: origin?.source?.format ?? 'postman', fields } }
      : {}),
  }
}

const colors: [EnvironmentColor | undefined, string][] = [
  [undefined, 'None'],
  ['green', 'Green'],
  ['amber', 'Amber'],
  ['red', 'Red (production)'],
]

export function EnvironmentView({ id }: { id: string }) {
  const data = useStore((state) => state.data)!
  const found = locate(data, id)
  if (found?.kind !== 'environment') return null
  const environment = found.node
  const project = found.project
  const active = project.activeEnvironmentId === id
  const where = project.ungrouped ? 'collections outside a project' : project.name
  const change = (patch: Partial<Environment>) =>
    commit((current) => updateEnvironment(current, id, (item) => ({ ...item, ...patch })))

  async function chooseCa() {
    try {
      const path = await window.reqvane.chooseCaFile()
      if (path) change({ caFile: path })
    } catch (error) {
      toast(`Could not choose the file: ${error instanceof Error ? error.message : error}`, 'bad')
    }
  }

  return (
    <div className="page">
      <div className="block">
        <h2>
          {!project.ungrouped && <ProjectBadge project={project} />}
          <EnvDot color={environment.color} />
          <NameInput
            className="name-input title"
            aria-label="Environment name"
            name={environment.name}
            minSize={12}
            onRename={(name) => rename(id, name)}
          />
        </h2>
        <p className="hint">
          Use these anywhere as <code>{'{{name}}'}</code> in {where}. Values are saved on this
          computer in plain text.
        </p>
        <div className="page-actions">
          {active ? (
            <span className="tag accent">Active for {where}</span>
          ) : (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                setEnvironment(project.id, id)
                toast(`${projectName(project)} now uses ${environment.name}`)
              }}
            >
              Use this environment
            </button>
          )}
          <button
            type="button"
            className="btn small"
            onClick={() => set({ overlay: { type: 'export', selected: new Set([id]) } })}
          >
            <Icon name="export" /> Export
          </button>
          <button
            type="button"
            className="btn small ghost danger"
            onClick={() => deleteEnvironment(id)}
          >
            <Icon name="trash" /> Delete
          </button>
        </div>
        <label className="form-row">
          <span>Project</span>
          <select
            className="select"
            aria-label="Project"
            value={project.ungrouped ? '' : project.id}
            onChange={(event) => moveEnvironment(id, event.target.value || looseProject(data)?.id)}
          >
            <option value="">Not in a project</option>
            {visibleProjects(data).map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <div className="form-row">
          <span>Colour</span>
          <div className="segmented" role="group" aria-label="Environment colour">
            {colors.map(([color, label]) => (
              <button
                type="button"
                key={label}
                className={environment.color === color ? 'active' : ''}
                aria-pressed={environment.color === color}
                onClick={() => change({ color })}
              >
                <EnvDot color={color} /> {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="block">
        <KeyValueTable
          key={id}
          keyLabel="Variable"
          secret
          rows={environment.variables.map(toRow)}
          onChange={(rows: VariableRow[]) => change({ variables: rows.map(toVariable) })}
        />
      </div>
      <div className="block">
        <div className="section-title">Connection security</div>
        <label className="switch">
          <input
            type="checkbox"
            checked={!!environment.skipTls}
            onChange={(event) => change({ skipTls: event.target.checked || undefined })}
          />
          Skip TLS certificate verification
        </label>
        {environment.skipTls ? (
          <div className="banner warn spaced">
            <Icon name="alert" />
            <span>
              Connections in this environment can be intercepted. Use only with test servers you
              trust.
            </span>
          </div>
        ) : (
          <p className="hint spaced">
            Keep this off unless a test server uses a self-signed certificate.
          </p>
        )}
        <div className="form-row">
          <span>CA certificate</span>
          <div className="inline">
            <button type="button" className="btn small" onClick={() => void chooseCa()}>
              Choose file
            </button>
            <span className="hint flush" title={environment.caFile}>
              {environment.caFile?.split(/[\\/]/).pop() ?? 'None'}
            </span>
            {environment.caFile && (
              <button
                type="button"
                className="btn small ghost"
                onClick={() => change({ caFile: undefined })}
              >
                Remove
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export function SettingsView() {
  const theme = useStore((state) => state.theme)
  const layout = useStore((state) => state.layout)
  const timeout = useStore((state) => state.timeoutMs)
  const segmented = <T extends string>(
    label: string,
    current: T,
    options: [T, string][],
    choose: (value: T) => void,
  ) => (
    <div className="form-row">
      <span>{label}</span>
      <div className="segmented" role="group" aria-label={label}>
        {options.map(([value, text]) => (
          <button
            type="button"
            key={value}
            className={current === value ? 'active' : ''}
            aria-pressed={current === value}
            onClick={() => choose(value)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  )
  return (
    <div className="page">
      <div className="block">
        <h2>Settings</h2>
      </div>
      <div className="block">
        {segmented(
          'Theme',
          theme,
          [
            ['light', 'Light'],
            ['dark', 'Dark'],
          ],
          (value) => set({ theme: value }),
        )}
        {segmented(
          'Response position',
          layout,
          [
            ['bottom', 'Below'],
            ['right', 'Right'],
          ],
          (value) => set({ layout: value }),
        )}
        <label className="form-row">
          <span>Request timeout (ms)</span>
          <input
            className="input"
            type="number"
            min="1"
            aria-label="Request timeout in milliseconds"
            defaultValue={timeout}
            onChange={(event) => {
              const value = Math.floor(Number(event.target.value))
              if (value > 0) set({ timeoutMs: value })
            }}
          />
        </label>
        <div className="form-row">
          <span>Proxy</span>
          <span>Use the system proxy</span>
        </div>
        <div className="form-row">
          <span>AI tools</span>
          <button
            type="button"
            className="btn"
            onClick={() => set({ overlay: { type: 'ai-tools' } })}
          >
            <Icon name="terminal" /> Connect AI tools…
          </button>
        </div>
      </div>
      <div className="block">
        <div className="banner info">
          <Icon name="info" />
          <span>Run only collections you trust: their scripts can run code on this computer.</span>
        </div>
      </div>
    </div>
  )
}
