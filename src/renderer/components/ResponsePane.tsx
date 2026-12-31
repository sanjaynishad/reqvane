import { useEffect, useState } from 'react'
import { classifyRunError, responseCookies } from '../../core/response'
import type { RequestResult } from '../../core/results'
import { checkName } from '../../core/postman-checks'
import { cancel, send } from '../actions/run'
import { openEnvironment } from '../actions/workspace'
import { activeEnvironment, updateEnvironment, type LocatedRequest } from '../lib/tree'
import { commit, get, set, toast, useStore, type ResponseTab, type Send } from '../store'
import { Badge, formatBytes, statusClass } from './bits'
import { CodeEditor } from './CodeEditor'
import { Icon } from './Icon'

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(since)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 100)
    return () => window.clearInterval(timer)
  }, [])
  return <p>{(Math.max(0, now - since) / 1000).toFixed(1)} s</p>
}

function Failure({
  found,
  message,
  url,
  code,
}: {
  found: LocatedRequest
  message: string
  url?: string
  code?: string
}) {
  const kind = classifyRunError(message, code)
  const environment = activeEnvironment(found.project)
  const retry = () => send(found.node.id)
  let host = url ?? ''
  try {
    host = new URL(host).host || host
  } catch {
    host = host.split('/')[2] || host
  }
  const details = (
    <details>
      <summary>Technical details</summary>
      <code>{code && !message.includes(code) ? `${code}: ${message}` : message}</code>
    </details>
  )
  if (kind === 'tls') {
    return (
      <div className="center">
        <Icon name="lock" className="big warn" />
        <h3>The server’s certificate isn’t trusted</h3>
        <p>
          This is common with self-signed certificates on test servers. Only turn verification off
          for servers you know.
        </p>
        <div className="actions">
          {environment && (
            <>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  commit((data) =>
                    updateEnvironment(data, environment.id, (item) => ({
                      ...item,
                      skipTls: true,
                    })),
                  )
                  retry()
                }}
              >
                Turn off verification for {environment.name}
              </button>
              <button type="button" className="btn" onClick={() => openEnvironment(environment.id)}>
                Add a CA certificate
              </button>
            </>
          )}
          <button type="button" className="btn" onClick={retry}>
            Try again
          </button>
        </div>
        {details}
      </div>
    )
  }
  return (
    <div className="center">
      <Icon name="error" className="big bad" />
      <h3>
        {kind === 'network' && host ? `Couldn’t reach ${host}` : 'The request couldn’t be sent'}
      </h3>
      <p>
        {kind === 'network'
          ? 'Check the address, your network connection or VPN, then try again.'
          : message}
      </p>
      <div className="actions">
        <button type="button" className="btn primary" onClick={retry}>
          Try again
        </button>
      </div>
      {details}
    </div>
  )
}

interface CheckResult {
  name: string
  passed: boolean
  skipped: boolean
  error?: string
  script?: boolean
}

function checkResults(found: LocatedRequest, result: RequestResult): CheckResult[] {
  const names = new Set((found.node.checks ?? []).map(checkName))
  return [
    ...result.assertions.map((entry) => ({ ...entry, script: !names.has(entry.name) })),
    ...result.scriptErrors.map((error) => ({
      name: 'Script error',
      passed: false,
      skipped: false,
      error,
    })),
  ]
}

function Verdict({
  result,
  tests,
  runError,
}: {
  result: RequestResult
  tests: CheckResult[]
  runError?: string
}) {
  const counted = tests.filter((test) => !test.skipped)
  const failures = counted.filter((test) => !test.passed)
  const status = result.status ?? 0
  let kind = 'ok'
  let title = counted.length === 1 ? 'The check passed' : `All ${counted.length} checks passed`
  let detail = ''
  if (runError) {
    kind = 'bad'
    title = 'The run did not complete'
    detail = runError
  } else if (failures.length) {
    kind = 'bad'
    title = `${failures.length} of ${counted.length} checks failed`
    detail = `${failures[0].name}: ${failures[0].error ?? 'failed'}`
  } else if (!counted.length) {
    kind = status >= 400 ? 'bad' : 'neutral'
    title = status >= 400 ? 'The server returned an error' : 'No checks yet'
    detail = 'Add one so Reqvane can tell you if this response is right.'
  }
  const itemId = result.itemId
  return (
    <div className={`verdict ${kind}`}>
      <span className="verdict-icon">
        <Icon name={kind === 'ok' ? 'check' : kind === 'bad' ? 'x' : 'info'} />
      </span>
      <div className="verdict-text">
        <b>{title}</b>
        {detail && <small title={detail}>{detail}</small>}
      </div>
      {failures.length > 0 && (
        <button type="button" className="link" onClick={() => set({ responseTab: 'tests' })}>
          See why
        </button>
      )}
      {!counted.length && (
        <button
          type="button"
          className="link"
          onClick={() => set({ requestTabs: { ...get().requestTabs, [itemId]: 'checks' } })}
        >
          Add a check
        </button>
      )}
      <div className="meta">
        <span className={`status-pill ${statusClass(status)}`}>
          {status} {result.statusText}
        </span>
        <span>
          <b>{result.responseTime ?? 0}</b> ms
        </span>
        <span>
          <b>{formatBytes(result.responseSize ?? 0)}</b>
        </span>
      </div>
    </div>
  )
}

function pretty(text: string): { text: string; json: boolean } {
  try {
    return { text: JSON.stringify(JSON.parse(text), null, 2), json: true }
  } catch {
    return { text, json: false }
  }
}

function BodyView({ result }: { result: RequestResult }) {
  const view = useStore((state) => state.responseView)
  const body = result.responseBody ?? ''
  const formatted = view === 'pretty' ? pretty(body) : { text: body, json: false }
  return (
    <>
      <div className="toolbar">
        <div className="segmented">
          {(['pretty', 'raw'] as const).map((mode) => (
            <button
              type="button"
              key={mode}
              className={view === mode ? 'active' : ''}
              aria-pressed={view === mode}
              onClick={() => set({ responseView: mode })}
            >
              {mode === 'pretty' ? 'Pretty' : 'Raw'}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <button
          type="button"
          className="btn small ghost"
          onClick={() =>
            void navigator.clipboard
              .writeText(body)
              .then(() => toast('Response body copied'))
              .catch(() => toast('Could not copy the response body.', 'bad'))
          }
        >
          <Icon name="copy" /> Copy
        </button>
      </div>
      {body ? (
        <CodeEditor
          key={`${result.itemId}-${view}`}
          label="Response body"
          language={formatted.json ? 'json' : 'text'}
          wrap={view === 'raw'}
          value={formatted.text}
        />
      ) : (
        <p className="hint">The response has no body.</p>
      )}
      {result.responseBodyTruncated && (
        <p className="hint spaced">
          Only the first 1 MB is shown. Total size: {formatBytes(result.responseSize ?? 0)}.
        </p>
      )}
    </>
  )
}

function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <table className="kv readonly">
      <thead>
        <tr>
          {head.map((label) => (
            <th key={label}>{label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index}>
            {row.map((cell, position) => (
              <td key={position}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Finished({
  found,
  result,
  runError,
}: {
  found: LocatedRequest
  result: RequestResult
  runError?: string
}) {
  const tab = useStore((state) => state.responseTab)
  const layout = useStore((state) => state.layout)
  const tests = checkResults(found, result)
  const counted = tests.filter((test) => !test.skipped)
  const passed = counted.filter((test) => test.passed).length
  const headers = result.responseHeaders ?? []
  const cookies = responseCookies(headers)
  const subtab = (id: ResponseTab, label: string, extra: React.ReactNode = null) => (
    <button
      type="button"
      className={`subtab ${tab === id ? 'active' : ''}`}
      role="tab"
      aria-selected={tab === id}
      onClick={() => set({ responseTab: id })}
    >
      {label}
      {extra}
    </button>
  )
  return (
    <>
      <Verdict result={result} tests={tests} runError={runError} />
      <div className="response-head">
        <div className="subtabs" role="tablist" aria-label="Response details">
          {subtab('body', 'Body')}
          {subtab('headers', 'Headers', <span className="count">{headers.length}</span>)}
          {subtab(
            'cookies',
            'Cookies',
            cookies.length ? <span className="count">{cookies.length}</span> : null,
          )}
          {subtab(
            'tests',
            'Checks',
            counted.length ? (
              <span className={`count ${passed === counted.length ? 'ok' : 'bad'}`}>
                {passed}/{counted.length}
              </span>
            ) : null,
          )}
        </div>
        <button
          type="button"
          className="icon-btn"
          title={`Response ${layout === 'bottom' ? 'on the right' : 'below'}`}
          aria-label="Change response position"
          onClick={() => set({ layout: layout === 'bottom' ? 'right' : 'bottom' })}
        >
          <Icon name={layout === 'bottom' ? 'right' : 'bottom'} />
        </button>
      </div>
      <div className="pane-body">
        {tab === 'body' && <BodyView result={result} />}
        {tab === 'headers' && (
          <Table head={['Header', 'Value']} rows={headers.map((item) => [item.key, item.value])} />
        )}
        {tab === 'cookies' &&
          (cookies.length ? (
            <Table
              head={['Name', 'Value', 'Path', 'Flags']}
              rows={cookies.map((item) => [item.name, item.value, item.path, item.flags])}
            />
          ) : (
            <p className="hint">The server did not set any cookies.</p>
          ))}
        {tab === 'tests' &&
          (tests.length ? (
            tests.map((test, index) => (
              <div className="test-item" key={index}>
                <Badge kind={test.skipped ? 'skip' : test.passed ? 'pass' : 'fail'} />
                <div>
                  <div>
                    {test.name} {test.script && <span className="tag">script</span>}
                  </div>
                  {!test.passed && test.error && <div className="reason">{test.error}</div>}
                </div>
              </div>
            ))
          ) : (
            <div className="center">
              <Icon name="ok" className="big" />
              <h3>No checks on this request</h3>
              <p>Add one so a collection run can tell you if this response is right.</p>
              <div className="actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() =>
                    set({ requestTabs: { ...get().requestTabs, [found.node.id]: 'checks' } })
                  }
                >
                  Add a check
                </button>
              </div>
            </div>
          ))}
      </div>
    </>
  )
}

export function ResponsePane({ found, response }: { found: LocatedRequest; response?: Send }) {
  const id = found.node.id
  if (!response) {
    return (
      <div className="center">
        <Icon name="send" className="big" />
        <h3>Send the request to see the response</h3>
        <p>
          <kbd>Ctrl</kbd> <kbd>Enter</kbd>
        </p>
      </div>
    )
  }
  if (response.kind === 'loading') {
    return (
      <div className="center" role="status">
        <span className="spinner big" />
        <h3>Sending request…</h3>
        <Elapsed key={response.runId} since={response.startedAt} />
        <div className="skeletons">
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={() => cancel(id)}>
            Cancel
          </button>
        </div>
      </div>
    )
  }
  if (response.kind === 'cancelled') {
    return (
      <div className="center">
        <Icon name="stop" className="big" />
        <h3>Request cancelled</h3>
        <div className="actions">
          <button type="button" className="btn primary" onClick={() => send(id)}>
            Send again
          </button>
        </div>
      </div>
    )
  }
  const result = response.results.requests[id]
  if (!result) {
    return <Failure found={found} message={response.results.error ?? 'No response was received.'} />
  }
  if (result.error) {
    return <Failure found={found} message={result.error} url={result.url} code={result.errorCode} />
  }
  return <Finished found={found} result={result} runError={response.results.error} />
}
