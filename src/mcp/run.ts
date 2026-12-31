import { fork } from 'node:child_process'
import type { RunEvent, RunJob, RunnerRequest } from '../core/run'

/** Runs one job and resolves with every event, ending with `done`. */
export type RunCollection = (
  job: RunJob,
  workingDir: string,
  signal?: AbortSignal,
) => Promise<RunEvent[]>

const maxRunMs = 15 * 60_000

/** Runs each job in a child process, so a script that never returns can't stall the server. */
export function forkRunner(runnerPath: string): RunCollection {
  return (job, workingDir, signal) =>
    new Promise((resolve) => {
      const events: RunEvent[] = []
      // The server's stdout carries the MCP protocol, so the child must not write to it.
      const child = fork(runnerPath, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
      let finished = false
      const finish = (error?: string) => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        if (error !== undefined) events.push({ type: 'done', error })
        child.kill()
        resolve(events)
      }
      const timer = setTimeout(() => finish('The run took longer than 15 minutes'), maxRunMs)
      const abort = () => finish('Run cancelled')
      if (signal?.aborted) return finish('Run cancelled')
      signal?.addEventListener('abort', abort)
      child.on('message', (event: RunEvent) => {
        if (finished) return
        events.push(event)
        if (event.type === 'done') finish()
      })
      child.once('error', (error) => finish(error.message))
      child.once('exit', () => finish('The run engine exited unexpectedly'))
      child.send({ job, workingDir } satisfies RunnerRequest)
    })
}

export interface CheckResult {
  name: string
  passed: boolean
  skipped?: boolean
  error?: string
}

export interface RequestResult {
  id: string
  name: string
  method: string
  status?: number
  statusText?: string
  responseTimeMs?: number
  responseSize?: number
  error?: string
  scriptErrors?: string[]
  checks: CheckResult[]
  response?: { contentType?: string; body: string; truncated: boolean }
}

export interface RunSummary {
  collection: string
  path: string
  environment?: string
  requestId?: string
  finishedAt: string
  passed: boolean
  totals: {
    requests: number
    failedRequests: number
    checks: number
    failedChecks: number
    skippedChecks: number
  }
  requests: RequestResult[]
  error?: string
}

const maxMessage = 500
const maxBody = 8_000

const clip = (text: string, limit = maxMessage) =>
  text.length > limit ? `${text.slice(0, limit)}…` : text

/**
 * Leaves out resolved URLs and headers, which can hold environment values. Response bodies are
 * included only when the user allowed it.
 */
export function summarizeRun(
  events: RunEvent[],
  context: { collection: string; path: string; environment?: string; requestId?: string },
  shareResponses: boolean,
): RunSummary {
  const requests: RequestResult[] = []
  const pending = new Map<string, CheckResult[]>()
  const scriptErrors = new Map<string, string[]>()
  let current: RequestResult | undefined
  let error: string | undefined
  for (const event of events) {
    if (event.type === 'request') {
      const contentType = event.responseHeaders?.find(
        (header) => header.key.toLowerCase() === 'content-type',
      )?.value
      current = {
        id: event.itemId,
        name: event.name,
        method: event.method,
        status: event.status,
        statusText: event.statusText,
        responseTimeMs: event.responseTime,
        responseSize: event.responseSize,
        error: event.error && clip(event.error),
        checks: pending.get(event.itemId) ?? [],
        ...(shareResponses && event.responseBody !== undefined
          ? {
              response: {
                contentType,
                body: clip(event.responseBody, maxBody),
                truncated: event.responseBodyTruncated || event.responseBody.length > maxBody,
              },
            }
          : {}),
      }
      pending.delete(event.itemId)
      requests.push(current)
    } else if (event.type === 'assertion') {
      const check: CheckResult = {
        name: event.name,
        passed: event.passed,
        ...(event.skipped ? { skipped: true } : {}),
        ...(event.error ? { error: clip(event.error) } : {}),
      }
      const owner = current?.id === event.itemId ? current : undefined
      if (owner) owner.checks.push(check)
      else pending.set(event.itemId, [...(pending.get(event.itemId) ?? []), check])
    } else if (event.type === 'script-error') {
      const list = scriptErrors.get(event.itemId) ?? []
      list.push(clip(event.message))
      scriptErrors.set(event.itemId, list)
    } else if (event.type === 'done') {
      error = event.error && clip(event.error)
    }
  }
  for (const request of requests) {
    const errors = scriptErrors.get(request.id)
    if (errors) request.scriptErrors = errors
  }
  const checks = requests.flatMap((request) => request.checks)
  const failedChecks = checks.filter((check) => !check.passed && !check.skipped).length
  const failedRequests = requests.filter(
    (request) =>
      request.error ||
      request.scriptErrors?.length ||
      request.checks.some((check) => !check.passed && !check.skipped),
  ).length
  return {
    ...context,
    finishedAt: new Date().toISOString(),
    passed: !error && failedRequests === 0,
    totals: {
      requests: requests.length,
      failedRequests,
      checks: checks.length,
      failedChecks,
      skippedChecks: checks.filter((check) => check.skipped).length,
    },
    requests,
    ...(error ? { error } : {}),
  }
}
