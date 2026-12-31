import newman, { type NewmanRunOptions } from 'newman'
import { toPostmanCollection, toPostmanEnvironment } from '../core/postman'
import type { RunEvent, RunJob } from '../core/run'

const maxResponseBodyBytes = 1_000_000

/** Runs a job with Newman and reports progress through `emit`. */
export function runCollection(
  job: RunJob,
  workingDir: string,
  emit: (event: RunEvent) => void,
): void {
  const timeoutRequest = job.timeoutRequestMs ?? 30_000
  const timeoutScript = job.timeoutScriptMs ?? 10_000
  if (
    !Number.isSafeInteger(timeoutRequest) ||
    timeoutRequest <= 0 ||
    !Number.isSafeInteger(timeoutScript) ||
    timeoutScript <= 0
  ) {
    emit({ type: 'done', error: 'Request and script timeouts must be positive integers' })
    return
  }

  let options: NewmanRunOptions
  try {
    options = {
      collection: toPostmanCollection(job.collection, true),
      environment: job.environment && toPostmanEnvironment(job.environment),
      folder: job.itemId,
      workingDir,
      // Newman otherwise lets a collection upload any file on disk.
      insecureFileRead: false,
      timeoutRequest,
      timeoutScript,
      delayRequest: job.delayMs || undefined,
      bail: job.bail || undefined,
      insecure: job.environment?.skipTls || undefined,
      sslExtraCaCerts: job.environment?.caFile || undefined,
    }
  } catch (error) {
    emit({ type: 'done', error: error instanceof Error ? error.message : String(error) })
    return
  }
  const run = newman.run(options, (error) => emit({ type: 'done', error: error?.message }))

  run.on('request', (error, args) => {
    const stream: unknown = args.response?.stream
    const body = Buffer.isBuffer(stream)
      ? stream
      : typeof stream === 'string'
        ? Buffer.from(stream)
        : Buffer.alloc(0)
    const headers: unknown = args.response?.headers?.toJSON()
    const responseHeaders = Array.isArray(headers)
      ? headers.flatMap((header: unknown) =>
          typeof header === 'object' &&
          header !== null &&
          'key' in header &&
          'value' in header &&
          typeof header.key === 'string'
            ? [{ key: header.key, value: String(header.value ?? '') }]
            : [],
        )
      : []
    emit({
      type: 'request',
      itemId: args.item.id,
      name: args.item.name,
      method: args.request.method,
      url: String(args.request.url),
      status: args.response?.code,
      statusText: args.response?.status,
      responseTime: args.response?.responseTime,
      responseSize: body.byteLength,
      responseHeaders,
      responseBody: body.subarray(0, maxResponseBodyBytes).toString('utf8'),
      responseBodyTruncated: body.byteLength > maxResponseBodyBytes,
      error: error?.message,
      errorCode: error && 'code' in error ? String(error.code) : undefined,
    })
  })

  run.on('assertion', (error, args) => {
    emit({
      type: 'assertion',
      itemId: args.item.id,
      name: args.assertion,
      passed: !error && !args.skipped,
      skipped: Boolean(args.skipped),
      error: error?.message,
    })
  })

  run.on('script', (error, args) => {
    if (error) emit({ type: 'script-error', itemId: args.item.id, message: error.message })
  })
}

/** Runs several collections sequentially and emits one final event for the whole task. */
export function runJobs(jobs: RunJob[], workingDir: string, emit: (event: RunEvent) => void): void {
  let index = 0
  let failed = false
  const errors: string[] = []
  const next = () => {
    if (index >= jobs.length || (failed && jobs[index - 1].bail)) {
      emit({ type: 'done', error: errors.length ? errors.join('\n') : undefined })
      return
    }

    const job = jobs[index++]
    runCollection(job, workingDir, (event) => {
      if (event.type !== 'done') {
        failed ||=
          event.type === 'script-error' ||
          (event.type === 'request' && event.error !== undefined) ||
          (event.type === 'assertion' && !event.passed && !event.skipped)
        emit(event)
        return
      }
      // Newman reports the failure that stopped a bailed run; the events already carry it.
      if (event.error) {
        const hadFailure = failed
        failed = true
        if (!(job.bail && hadFailure)) errors.push(`${job.collection.name}: ${event.error}`)
      }
      queueMicrotask(next)
    })
  }
  next()
}
