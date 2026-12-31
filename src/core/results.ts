import type { RunEvent } from './run'

export interface AssertionResult {
  name: string
  passed: boolean
  skipped: boolean
  error?: string
}

export interface RequestResult {
  itemId: string
  name: string
  method?: string
  url?: string
  status?: number
  statusText?: string
  responseTime?: number
  responseSize?: number
  responseHeaders?: { key: string; value: string }[]
  responseBody?: string
  responseBodyTruncated?: boolean
  error?: string
  errorCode?: string
  assertions: AssertionResult[]
  scriptErrors: string[]
  failureReasons: string[]
}

export interface RunResults {
  requests: Record<string, RequestResult>
  done: boolean
  error?: string
}

export const emptyRunResults = (): RunResults => ({ requests: {}, done: false })

function requestResult(results: RunResults, itemId: string, name = ''): RequestResult {
  const existing = results.requests[itemId]
  const result = existing
    ? {
        ...existing,
        assertions: [...existing.assertions],
        scriptErrors: [...existing.scriptErrors],
        failureReasons: [...existing.failureReasons],
      }
    : {
        itemId,
        name,
        assertions: [],
        scriptErrors: [],
        failureReasons: [],
      }
  results.requests[itemId] = result
  return result
}

function refreshFailures(result: RequestResult): void {
  result.failureReasons = [
    ...(result.error ? [result.error] : []),
    ...result.assertions
      .filter((assertion) => !assertion.passed && !assertion.skipped)
      .map((assertion) => assertion.error ?? `Assertion failed: ${assertion.name}`),
    ...result.scriptErrors,
  ]
}

/** Reduces live runner events into a request-keyed result model with actionable failure reasons. */
export function reduceRunEvent(results: RunResults, event: RunEvent): RunResults {
  if (event.type === 'done') {
    return { ...results, done: true, error: event.error }
  }

  const next = {
    ...results,
    requests: { ...results.requests },
  }
  const result = requestResult(next, event.itemId, event.type === 'request' ? event.name : '')
  if (event.type === 'request') {
    Object.assign(result, {
      name: event.name,
      method: event.method,
      url: event.url,
      status: event.status,
      statusText: event.statusText,
      responseTime: event.responseTime,
      responseSize: event.responseSize,
      responseHeaders: event.responseHeaders,
      responseBody: event.responseBody,
      responseBodyTruncated: event.responseBodyTruncated,
      error: event.error,
      errorCode: event.errorCode,
    })
  } else if (event.type === 'assertion') {
    result.assertions = [
      ...result.assertions,
      { name: event.name, passed: event.passed, skipped: event.skipped, error: event.error },
    ]
  } else if (event.type === 'script-error') {
    result.scriptErrors = [...result.scriptErrors, event.message]
  }
  refreshFailures(result)
  return next
}
