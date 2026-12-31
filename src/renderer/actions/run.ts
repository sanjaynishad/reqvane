import { selectRequests } from '../../core/request-job'
import { emptyRunResults, reduceRunEvent, type RequestResult } from '../../core/results'
import type { RunEvent, RunJob } from '../../core/run'
import {
  activeEnvironment,
  locateRequest,
  orderedProjects,
  projectName,
  requestsIn,
  requestsInProject,
} from '../lib/tree'
import { emptySend, get, log, set, toast, type Runner, type RunnerRow, type Send } from '../store'
import { openTab } from './workspace'

const handlers = new Map<string, (event: RunEvent) => void>()

export function listenForRunEvents(): () => void {
  return window.reqvane.onRunEvent((id, event) => handlers.get(id)?.(event))
}

export type Outcome = 'fail' | 'pass' | 'none'

export function outcome(result: RequestResult): Outcome {
  if (
    result.error ||
    result.scriptErrors.length ||
    result.assertions.some((item) => !item.passed && !item.skipped)
  )
    return 'fail'
  return result.assertions.some((item) => !item.skipped) ? 'pass' : 'none'
}

function recordHealth(result: RequestResult): void {
  const health = { ...get().health }
  const state = outcome(result)
  if (state === 'fail' || (result.status ?? 0) >= 400) health[result.itemId] = 'bad'
  else if (state === 'pass') health[result.itemId] = 'ok'
  else delete health[result.itemId]
  set({ health })
}

function logResult(result: RequestResult): void {
  log(
    result.error
      ? `${result.method} ${result.url} failed: ${result.error}`
      : `${result.method} ${result.url} ${result.status} ${result.responseTime ?? 0} ms`,
  )
}

function start(runId: string, job: Parameters<typeof window.reqvane.run>[1]): void {
  void window.reqvane.run(runId, job).catch((error: unknown) => {
    handlers.get(runId)?.({ type: 'done', error: String(error) })
  })
}

function setResponse(requestId: string, response: Send): void {
  set({ responses: { ...get().responses, [requestId]: response } })
}

// Like Postman, undefined `{{names}}` don't block sending; the request view warns about them.
export function send(requestId: string): void {
  const found = locateRequest(get().data, requestId)
  if (!found || get().responses[requestId]?.kind === 'loading') return
  if (!found.node.request.url?.trim()) {
    toast('Enter a URL first.', 'bad')
    return
  }
  const environment = activeEnvironment(found.project)
  const runId = crypto.randomUUID()
  const collection =
    found.collection && !found.draft
      ? found.collection
      : { id: crypto.randomUUID(), name: 'Draft', items: [found.node] }
  const job: RunJob = {
    collection,
    environment,
    itemId: found.node.id,
    timeoutRequestMs: get().timeoutMs,
  }
  setResponse(requestId, { ...emptySend(runId), kind: 'loading', environmentId: environment?.id })
  handlers.set(runId, (event) => {
    const current = get().responses[requestId]
    if (current?.runId !== runId) return
    const results = reduceRunEvent(current.results, event)
    const done = event.type === 'done'
    setResponse(requestId, { ...current, results, kind: done ? 'finished' : 'loading' })
    if (!done) return
    handlers.delete(runId)
    const result = results.requests[requestId]
    if (result) {
      recordHealth(result)
      logResult(result)
    } else if (event.error) {
      set({ health: { ...get().health, [requestId]: 'bad' } })
      log(`${found.node.request.method ?? 'GET'} ${found.node.request.url} failed: ${event.error}`)
    }
  })
  start(runId, job)
}

export function cancel(requestId: string): void {
  const current = get().responses[requestId]
  if (current?.kind !== 'loading') return
  handlers.delete(current.runId)
  void window.reqvane.stop(current.runId)
  setResponse(requestId, { ...current, kind: 'cancelled' })
}

function emptyRunner(): Runner {
  return {
    selected: new Set(),
    expanded: new Set(),
    delay: '0',
    stopOnFail: false,
    status: 'setup',
    queue: [],
    results: emptyRunResults(),
    environments: [],
    filter: 'all',
    open: new Set(),
  }
}

export function openRunner(ids?: string[], { fresh = false } = {}): void {
  const state = get()
  const { data, runner } = state
  if (!data) return
  if (runner?.status !== 'running' && (ids || fresh || !runner)) {
    const tab = state.tabs[state.active]
    // Default to the collection you are working in, never to everything.
    const current =
      (tab?.type === 'request' ? locateRequest(data, tab.id)?.collection : undefined) ??
      orderedProjects(data).flatMap((project) => project.collections)[0]
    const chosen = new Set(ids ?? (current ? requestsIn(current.items).map((item) => item.id) : []))
    const expanded = new Set<string>()
    let opened = 0
    for (const project of orderedProjects(data)) {
      for (const collection of project.collections) {
        if (opened < 3 && requestsIn(collection.items).some((item) => chosen.has(item.id))) {
          expanded.add(project.id).add(collection.id)
          opened++
        }
      }
    }
    set({
      runner: {
        ...emptyRunner(),
        selected: chosen,
        expanded,
        delay: runner?.delay ?? '0',
        stopOnFail: runner?.stopOnFail ?? false,
      },
    })
  }
  openTab({ type: 'runner', id: 'runner' })
  set({ section: 'runs' })
}

export function updateRunner(change: Partial<Runner>): void {
  const runner = get().runner
  if (runner) set({ runner: { ...runner, ...change } })
}

/** The projects with at least one of these requests selected. */
export function selectedProjects(ids: Set<string>) {
  const data = get().data
  return data
    ? orderedProjects(data).filter((project) =>
        requestsInProject(project).some((item) => ids.has(item.id)),
      )
    : []
}

export function startRun({ ids, confirmed = false }: { ids?: Set<string>; confirmed?: boolean }) {
  const { data, runner } = get()
  if (!data || !runner || runner.status === 'running') return
  const selected = ids ?? runner.selected
  const projects = selectedProjects(selected)
  const production = projects.filter((project) => activeEnvironment(project)?.color === 'red')
  if (production.length && !confirmed) {
    set({ overlay: { type: 'prod', ids: [...selected], projects: production.map(projectName) } })
    return
  }

  const jobs: RunJob[] = []
  const queue: RunnerRow[] = []
  for (const project of projects) {
    for (const collection of project.collections) {
      const chosen = selectRequests(collection, selected)
      if (!chosen.items.length) continue
      for (const item of requestsIn(chosen.items)) {
        const found = locateRequest(data, item.id)!
        queue.push({
          id: item.id,
          name: item.name,
          method: item.request.method ?? 'GET',
          path: [
            ...(project.ungrouped ? [] : [project.name]),
            collection.name,
            ...found.parents.map((folder) => folder.name),
          ].join(' / '),
        })
      }
      jobs.push({
        collection: chosen,
        environment: activeEnvironment(project),
        delayMs: Math.max(0, Math.floor(Number(runner.delay) || 0)),
        bail: runner.stopOnFail,
        timeoutRequestMs: get().timeoutMs,
      })
    }
  }
  if (!jobs.length) return

  const runId = crypto.randomUUID()
  updateRunner({
    status: 'running',
    runId,
    queue,
    results: emptyRunResults(),
    environments: projects.map((project) => {
      const environment = activeEnvironment(project)
      return {
        projectId: project.id,
        project: project.ungrouped ? undefined : project.name,
        name: environment?.name ?? 'No environment',
        color: environment?.color,
      }
    }),
    error: undefined,
    filter: 'all',
    open: new Set(),
  })
  const logged = new Set<string>()
  handlers.set(runId, (event) => {
    const current = get().runner
    if (current?.runId !== runId) return
    const results = reduceRunEvent(current.results, event)
    // A request is complete once the next one starts or the run ends.
    for (const result of Object.values(results.requests)) {
      const complete =
        event.type === 'done' || (event.type === 'request' && result.itemId !== event.itemId)
      if (complete && !logged.has(result.itemId)) {
        logged.add(result.itemId)
        recordHealth(result)
        logResult(result)
      }
    }
    if (event.type !== 'done') {
      updateRunner({ results })
      return
    }
    handlers.delete(runId)
    const completed = Object.keys(results.requests).length
    const stopped =
      event.error === 'Run stopped' || (current.stopOnFail && completed < queue.length)
    updateRunner({
      results,
      status: stopped ? 'stopped' : 'done',
      error: event.error === 'Run stopped' ? undefined : event.error,
    })
    const names = [...new Set(get().runner!.environments.map((item) => item.name))]
    const failed = Object.values(results.requests).filter((item) => outcome(item) === 'fail').length
    set({
      history: [
        {
          id: runId,
          label: `${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${names.join(', ')}`,
          failed: failed || (event.error && !stopped ? 1 : 0),
          runner: get().runner!,
        },
        ...get().history,
      ].slice(0, 30),
    })
  })
  start(runId, { jobs })
}

export function stopRun(): void {
  const runner = get().runner
  if (runner?.status === 'running' && runner.runId) void window.reqvane.stop(runner.runId)
}
