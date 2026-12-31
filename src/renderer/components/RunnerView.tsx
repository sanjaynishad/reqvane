import { useRef } from 'react'
import type { Collection, CollectionItem, Project } from '../../core/model'
import type { RequestResult } from '../../core/results'
import { outcome, selectedProjects, startRun, stopRun, updateRunner } from '../actions/run'
import { openRequest, setEnvironment } from '../actions/workspace'
import {
  activeEnvironment,
  locateRequest,
  looseProject,
  projectName,
  requestsIn,
  requestsInProject,
  visibleProjects,
} from '../lib/tree'
import { get, set, useStore, type RunFilter, type Runner, type RunnerRow } from '../store'
import { Badge, EnvDot, MethodTag, ProjectBadge, statusClass } from './bits'
import { Icon } from './Icon'

function Checkbox({
  ids,
  label,
  children,
}: {
  ids: string[]
  label: string
  children: React.ReactNode
}) {
  const selected = useStore((state) => state.runner?.selected)
  const on = ids.filter((id) => selected?.has(id)).length
  return (
    <label className="line">
      <input
        type="checkbox"
        aria-label={label}
        checked={ids.length > 0 && on === ids.length}
        ref={(box) => {
          if (box) box.indeterminate = on > 0 && on < ids.length
        }}
        onChange={(event) => {
          const next = new Set(get().runner!.selected)
          ids.forEach((id) => (event.target.checked ? next.add(id) : next.delete(id)))
          updateRunner({ selected: next })
        }}
      />
      {children}
    </label>
  )
}

function ItemList({ items, depth }: { items: CollectionItem[]; depth: number }) {
  return items.map((item) => (
    <div key={item.id}>
      <div style={{ paddingLeft: depth * 18 }}>
        <Checkbox
          ids={item.kind === 'request' ? [item.id] : requestsIn(item.items).map((i) => i.id)}
          label={item.name}
        >
          {item.kind === 'request' ? (
            <MethodTag method={item.request.method} />
          ) : (
            <Icon name="folder" />
          )}
          <span>{item.name}</span>
        </Checkbox>
      </div>
      {item.kind === 'folder' && <ItemList items={item.items} depth={depth + 1} />}
    </div>
  ))
}

function Group({
  node,
  depth,
  ids,
  badge,
  children,
}: {
  node: Project | Collection
  depth: number
  ids: string[]
  badge?: React.ReactNode
  children: React.ReactNode
}) {
  const open = useStore((state) => state.runner?.expanded.has(node.id))
  const picked = useStore((state) => ids.filter((id) => state.runner?.selected.has(id)).length)
  return (
    <>
      <div className="group-row" style={{ paddingLeft: depth * 18 }}>
        <button
          type="button"
          className="icon-btn"
          aria-expanded={open}
          aria-label={`Show what is in ${node.name}`}
          onClick={() => {
            const expanded = new Set(get().runner!.expanded)
            if (!expanded.delete(node.id)) expanded.add(node.id)
            updateRunner({ expanded })
          }}
        >
          <Icon name="chevron" className={`chev ${open ? 'open' : ''}`} />
        </button>
        <div className="grow">
          <Checkbox ids={ids} label={node.name}>
            {badge}
            <b>{node.name}</b>
          </Checkbox>
        </div>
        <span className="count">
          {picked}/{ids.length}
        </span>
      </div>
      {open && children}
    </>
  )
}

function CollectionGroup({ collection, depth }: { collection: Collection; depth: number }) {
  return (
    <Group node={collection} depth={depth} ids={requestsIn(collection.items).map((i) => i.id)}>
      <ItemList items={collection.items} depth={depth + 2} />
    </Group>
  )
}

function Config({ runner }: { runner: Runner }) {
  const data = useStore((state) => state.data)!
  const running = runner.status === 'running'
  const projects = visibleProjects(data)
  const loose = looseProject(data)?.collections ?? []
  const involved = selectedProjects(runner.selected)
  const total = [...runner.selected].filter((id) => locateRequest(data, id)).length
  const all = data.projects.flatMap(requestsInProject).map((item) => item.id)
  return (
    <div className="run-config">
      <div className="scroll">
        <fieldset disabled={running}>
          <div className="toolbar flush">
            <span className="section-title">Requests to run</span>
            <span className="spacer" />
            <button
              type="button"
              className="btn small ghost"
              onClick={() => updateRunner({ selected: new Set(all) })}
            >
              Select all
            </button>
            <button
              type="button"
              className="btn small ghost"
              onClick={() => updateRunner({ selected: new Set() })}
            >
              Clear
            </button>
          </div>
          {projects.map((project) => (
            <Group
              key={project.id}
              node={project}
              depth={0}
              ids={requestsInProject(project).map((item) => item.id)}
              badge={<ProjectBadge project={project} />}
            >
              {project.collections.map((collection) => (
                <CollectionGroup key={collection.id} collection={collection} depth={1} />
              ))}
            </Group>
          ))}
          {projects.length > 0 && loose.length > 0 && (
            <div className="tree-label">Not in a project</div>
          )}
          {loose.map((collection) => (
            <CollectionGroup key={collection.id} collection={collection} depth={0} />
          ))}
        </fieldset>
      </div>
      <footer>
        {involved.length > 0 && (
          <>
            <div className="section-title flush">Environment per project</div>
            <div className="options">
              {involved.map((project) => (
                <label key={project.id} className="contents">
                  <span>{projectName(project)}</span>
                  <select
                    className="select"
                    aria-label={`Environment for ${projectName(project)}`}
                    disabled={running}
                    value={activeEnvironment(project)?.id ?? ''}
                    onChange={(event) =>
                      setEnvironment(project.id, event.target.value || undefined)
                    }
                  >
                    <option value="">No environment</option>
                    {project.environments.map((environment) => (
                      <option key={environment.id} value={environment.id}>
                        {environment.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </>
        )}
        <div className="options">
          <label className="contents">
            <span>Delay (ms)</span>
            <input
              className="input"
              type="number"
              min="0"
              aria-label="Delay (ms)"
              disabled={running}
              value={runner.delay}
              onChange={(event) => updateRunner({ delay: event.target.value })}
            />
          </label>
        </div>
        <label className="switch">
          <input
            type="checkbox"
            disabled={running}
            checked={runner.stopOnFail}
            onChange={(event) => updateRunner({ stopOnFail: event.target.checked })}
          />
          Stop at the first failure
        </label>
        {running ? (
          <button type="button" className="btn danger" onClick={stopRun}>
            <Icon name="stop" /> Stop run
          </button>
        ) : (
          <button
            type="button"
            className="btn primary"
            disabled={!total}
            onClick={() => startRun({})}
          >
            <Icon name="play" /> Run {total} request{total === 1 ? '' : 's'}
          </button>
        )}
      </footer>
    </div>
  )
}

type Entry = RunnerRow & { result: RequestResult }

function reasons(result: RequestResult) {
  // When the request itself failed, its checks fail only as a consequence.
  if (result.error) return [result.error]
  return [
    ...result.assertions
      .filter((item) => !item.passed && !item.skipped)
      .map((item) => `${item.name} · ${item.error ?? 'failed'}`),
    ...result.scriptErrors.map((error) => `Script error · ${error}`),
  ]
}

/** Shows the run's response for a failed request without sending it again. */
function openResult(entry: Entry): void {
  const runner = get().runner!
  set({
    section: 'collections',
    responseTab: 'tests',
    requestTabs: { ...get().requestTabs, [entry.id]: 'checks' },
    responses: {
      ...get().responses,
      [entry.id]: {
        runId: runner.runId ?? '',
        kind: 'finished',
        startedAt: Date.now(),
        results: { requests: { [entry.id]: entry.result }, done: true },
      },
    },
  })
  openRequest(entry.id)
}

function Results({ runner }: { runner: Runner }) {
  if (runner.status === 'setup') {
    return (
      <div className="center fill">
        <Icon name="run" className="big" />
        <h2>Run a collection or a whole project</h2>
        <p>
          Choose requests on the left and press Run. You’ll see what passed, what failed, and why.
        </p>
      </div>
    )
  }
  const entries: Entry[] = runner.queue.flatMap((row) => {
    const result = runner.results.requests[row.id]
    return result ? [{ ...row, result }] : []
  })
  const running = runner.status === 'running'
  const total = runner.queue.length
  const tests = entries.flatMap((entry) => entry.result.assertions.filter((item) => !item.skipped))
  const passedChecks = tests.filter((item) => item.passed).length
  const failedChecks = tests.length - passedChecks
  const failed = entries.filter((entry) => outcome(entry.result) === 'fail')
  const passed = entries.filter((entry) => outcome(entry.result) === 'pass').length
  const none = entries.length - failed.length - passed
  const time = entries.reduce((sum, entry) => sum + (entry.result.responseTime ?? 0), 0)
  const share = (value: number) => (entries.length ? (value / entries.length) * 100 : 0)
  const of = (value: number) => (total ? (value / total) * 100 : 0)
  const shown = entries.filter(
    (entry) => runner.filter === 'all' || outcome(entry.result) === runner.filter,
  )
  const title =
    runner.status === 'stopped'
      ? `Stopped after ${entries.length} of ${total}`
      : failed.length
        ? `${failed.length} of ${entries.length} requests failed`
        : runner.error
          ? 'The run didn’t finish'
          : `No failures in ${entries.length} requests`
  const filters: [RunFilter, string, number][] = [
    ['all', 'All', entries.length],
    ['fail', 'Failed', failed.length],
    ['pass', 'Passed', passed],
    ['none', 'No checks', none],
  ]
  return (
    <>
      <div className="run-header" role="status">
        {running ? (
          <>
            <span className="spinner" />
            <h2>
              Running {Math.min(entries.length + 1, total)} of {total}…
            </h2>
          </>
        ) : (
          <>
            <span
              className="ring"
              style={
                {
                  '--pass': `${share(passed)}%`,
                  '--fail': `${share(passed + failed.length)}%`,
                } as object
              }
              role="img"
              aria-label={`${passed} of ${entries.length} requests passed`}
            >
              <b>{passed}</b>
              <small>/{entries.length}</small>
            </span>
            <h2>{title}</h2>
          </>
        )}
        {runner.environments.map((environment) => (
          <span className="tag env-tag" key={environment.projectId}>
            {environment.project && <ProjectBadge project={{ name: environment.project }} />}
            <EnvDot color={environment.color} />
            {environment.name}
          </span>
        ))}
        <span className="spacer" />
        {!running && (
          <div className="run-actions">
            {failed.length > 0 && (
              <button
                type="button"
                className="btn"
                onClick={() => startRun({ ids: new Set(failed.map((entry) => entry.id)) })}
              >
                Run failed only
              </button>
            )}
            <button
              type="button"
              className="btn"
              onClick={() => startRun({ ids: new Set(runner.queue.map((row) => row.id)) })}
            >
              <Icon name="play" /> Run again
            </button>
          </div>
        )}
      </div>
      {running && (
        <div
          className="progress"
          role="progressbar"
          aria-valuenow={entries.length}
          aria-valuemin={0}
          aria-valuemax={total}
        >
          <div className="ok" style={{ width: `${of(passed)}%` }} />
          <div className="bad" style={{ width: `${of(failed.length)}%` }} />
          <div className="neutral" style={{ width: `${of(none)}%` }} />
        </div>
      )}
      {runner.error && (
        <div className="banner warn" role="alert">
          <Icon name="alert" />
          <span>{runner.error}</span>
        </div>
      )}
      <div className="cards">
        <div className="card">
          <div className="label">Checks passed</div>
          <div className="value ok">{passedChecks}</div>
        </div>
        <div className="card">
          <div className="label">Checks failed</div>
          <div className={`value ${failedChecks ? 'bad' : ''}`}>{failedChecks}</div>
        </div>
        <div className="card">
          <div className="label">No checks</div>
          <div className="value">{none}</div>
        </div>
        <div className="card">
          <div className="label">Total time</div>
          <div className="value">{(time / 1000).toFixed(1)} s</div>
        </div>
      </div>
      {!running && failed.length > 0 && (
        <section className="failures" aria-label="What failed, and why">
          <h3>What failed, and why</h3>
          {failed.map((entry) => (
            <div className="failure" key={entry.id}>
              <MethodTag method={entry.method} />
              <div className="grow">
                <b>{entry.name}</b> <span className="count">{entry.path}</span>
                {reasons(entry.result).map((reason, index) => (
                  <div className="reason" key={index}>
                    {reason}
                  </div>
                ))}
              </div>
              <button type="button" className="btn small" onClick={() => openResult(entry)}>
                Open request
              </button>
            </div>
          ))}
        </section>
      )}
      <div className="filters">
        <div className="segmented" role="group" aria-label="Filter run results">
          {filters.map(([id, label, value]) => (
            <button
              type="button"
              key={id}
              className={runner.filter === id ? 'active' : ''}
              aria-pressed={runner.filter === id}
              onClick={() => updateRunner({ filter: id })}
            >
              {label} <span className="count">{value}</span>
            </button>
          ))}
        </div>
      </div>
      {shown.map((entry) => {
        const open = runner.open.has(entry.id)
        const result = entry.result
        const kind = outcome(result)
        return (
          <article className="result-row" key={entry.id}>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => {
                const next = new Set(runner.open)
                if (!next.delete(entry.id)) next.add(entry.id)
                updateRunner({ open: next })
              }}
            >
              <Icon name="chevron" className={`chev ${open ? 'open' : ''}`} />
              <Badge kind={kind} />
              <MethodTag method={entry.method} />
              <span className="grow">
                {entry.name} <span className="path">· {entry.path}</span>
              </span>
              <span className={`status-pill ${result.status ? statusClass(result.status) : 'bad'}`}>
                {result.status ?? 'Error'}
              </span>
              <span className="meta">{result.responseTime ?? 0} ms</span>
            </button>
            {open && (
              <div className="detail">
                <div className="reason url">{result.url}</div>
                {result.error && <div className="reason">{result.error}</div>}
                {result.assertions.map((item, index) => (
                  <div className="line" key={index}>
                    <Badge kind={item.skipped ? 'skip' : item.passed ? 'pass' : 'fail'} />
                    <div>
                      {item.name}
                      {!item.passed && item.error && <div className="reason">{item.error}</div>}
                    </div>
                  </div>
                ))}
                {result.scriptErrors.map((error, index) => (
                  <div className="line" key={`script-${index}`}>
                    <Badge kind="fail" />
                    <div className="reason">{error}</div>
                  </div>
                ))}
                {!result.assertions.length && !result.error && (
                  <p className="hint">No checks on this request.</p>
                )}
              </div>
            )}
          </article>
        )
      })}
      {!shown.length && !running && <p className="hint">Nothing in this filter.</p>}
    </>
  )
}

export function RunnerView() {
  const runner = useStore((state) => state.runner)
  const results = useRef<HTMLDivElement>(null)
  if (!runner) return null
  return (
    <div className="runner">
      <Config runner={runner} />
      <section className="run-results" aria-label="Run results">
        <div className="scroll" ref={results}>
          <Results runner={runner} />
        </div>
      </section>
    </div>
  )
}
