import type { ReactNode } from 'react'
import type { RequestAuth, RequestBody, RequestItem, SimpleCheck } from '../../core/model'
import { itemScripts, sourceAuthType } from '../../core/postman'
import { checkName, withSimpleChecks } from '../../core/postman-checks'
import { syncParameters, queryParameters, urlWithParameters } from '../../core/url'
import { inheritedAuth, updateNode, type LocatedRequest } from '../lib/tree'
import { cancel } from '../actions/run'
import { commit, get, set, toast, useStore, type RequestTab, type Send } from '../store'
import { CodeEditor } from './CodeEditor'
import { Icon } from './Icon'
import { KeyValueTable } from './KeyValueTable'

export function updateItem(id: string, change: (item: RequestItem) => RequestItem): void {
  commit((data) => updateNode<RequestItem>(data, id, change))
}

const updateRequest = (id: string, change: Partial<RequestItem['request']>) =>
  updateItem(id, (item) => ({ ...item, request: { ...item.request, ...change } }))

export function setUrl(found: LocatedRequest, url: string): void {
  updateItem(found.node.id, (item) => ({
    ...item,
    request: { ...item.request, url, params: syncParameters(url, item.request.params) },
  }))
}

/** Adding or changing checks makes the old results stale. */
function setChecks(id: string, checks: SimpleCheck[]): void {
  updateItem(id, (item) => ({ ...item, checks }))
  const responses = { ...get().responses }
  if (responses[id]?.kind === 'loading') {
    cancel(id)
  } else {
    delete responses[id]
  }
  set({ responses })
}

const count = (value: number) => (value ? <span className="count">{value}</span> : null)
const dot = <span className="count">●</span>

export function parameters(item: RequestItem) {
  return item.request.params ?? queryParameters(item.request.url ?? '')
}

export function RequestSubtabs({ found, response }: { found: LocatedRequest; response?: Send }) {
  const item = found.node
  const tab = useRequestTab(item.id)
  const result = response?.kind === 'finished' ? response.results.requests[item.id] : undefined
  const done = result?.assertions.filter((entry) => !entry.skipped) ?? []
  const passed = done.filter((entry) => entry.passed).length
  const scripts = itemScripts(item)
  const subtab = (id: RequestTab, label: string, extra: ReactNode = null) => (
    <button
      type="button"
      key={id}
      className={`subtab ${tab === id ? 'active' : ''}`}
      role="tab"
      aria-selected={tab === id}
      onClick={() => set({ requestTabs: { ...get().requestTabs, [item.id]: id } })}
    >
      {label}
      {extra}
    </button>
  )
  return (
    <div className="subtabs" role="tablist" aria-label="Request details">
      {subtab(
        'params',
        'Params',
        count(parameters(item).filter((row) => !row.disabled && row.key).length),
      )}
      {subtab('auth', 'Auth')}
      {subtab(
        'headers',
        'Headers',
        count((item.request.headers ?? []).filter((row) => !row.disabled && row.key).length),
      )}
      {subtab('body', 'Body', item.request.body && item.request.body.mode !== 'none' ? dot : null)}
      {subtab(
        'checks',
        'Checks',
        done.length ? (
          <span className={`count ${passed === done.length ? 'ok' : 'bad'}`}>
            {passed}/{done.length}
          </span>
        ) : (
          count(item.checks?.length ?? 0)
        ),
      )}
      {subtab('scripts', 'Scripts', scripts.pre || scripts.post ? dot : null)}
    </div>
  )
}

export const useRequestTab = (id: string): RequestTab =>
  useStore((state) => state.requestTabs[id] ?? 'params')

export function RequestTabBody({ found, response }: { found: LocatedRequest; response?: Send }) {
  const item = found.node
  const tab = useRequestTab(item.id)
  if (tab === 'params') {
    return (
      <KeyValueTable
        key={`${item.id}-params`}
        description
        rows={parameters(item)}
        onChange={(params) =>
          updateRequest(item.id, {
            url: urlWithParameters(item.request.url ?? '', params),
            params,
          })
        }
      />
    )
  }
  if (tab === 'headers') {
    return (
      <>
        <KeyValueTable
          key={`${item.id}-headers`}
          description
          rows={item.request.headers ?? []}
          onChange={(headers) => updateRequest(item.id, { headers })}
        />
        <p className="hint spaced">
          Host, Content-Length and authorization headers are added when you send.
        </p>
      </>
    )
  }
  if (tab === 'auth') return <AuthTab found={found} />
  if (tab === 'body') return <BodyTab found={found} />
  if (tab === 'checks') return <ChecksTab found={found} response={response} />
  const scripts = itemScripts(item)
  const setScript = (name: 'pre' | 'post', value: string) =>
    updateItem(item.id, (current) => ({
      ...current,
      scripts: { ...current.scripts, [name]: value },
    }))
  return (
    <>
      <div className="section-title">Pre-request · runs before sending</div>
      <CodeEditor
        key={`${item.id}-pre`}
        label="Pre-request script"
        language="javascript"
        minHeight="120px"
        value={scripts.pre}
        placeholder={'// e.g. pm.variables.set("now", Date.now())'}
        onChange={(value) => setScript('pre', value)}
      />
      <div className="section-title spaced">Post-response · runs after the response</div>
      <CodeEditor
        key={`${item.id}-post`}
        label="Post-response script"
        language="javascript"
        minHeight="120px"
        value={scripts.post}
        placeholder={'// pm.test("name", () => { ... })'}
        onChange={(value) => setScript('post', value)}
      />
      <p className="hint spaced">
        Scripts use the same <code>pm</code> API as Postman. Checks from the Checks tab run too.
      </p>
    </>
  )
}

const authLabels: Record<string, string> = {
  inherit: 'Inherit from collection',
  none: 'No auth',
  noauth: 'No auth',
  bearer: 'Bearer token',
  basic: 'Basic auth',
  apikey: 'API key',
}

function AuthField({
  label,
  value,
  secret,
  onChange,
}: {
  label: string
  value: string
  secret?: boolean
  onChange: (value: string) => void
}) {
  return (
    <label className="form-row">
      <span>{label}</span>
      <input
        className="input"
        aria-label={label}
        type={secret && !value.includes('{{') ? 'password' : 'text'}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

function emptyAuth(type: RequestAuth['type']): RequestAuth {
  switch (type) {
    case 'bearer':
      return { type, token: '' }
    case 'basic':
      return { type, username: '', password: '' }
    case 'apikey':
      return { type, key: '', value: '', in: 'header' }
    default:
      return { type }
  }
}

function AuthTab({ found }: { found: LocatedRequest }) {
  const item = found.node
  const auth = item.request.auth
  const original = sourceAuthType(item, true)
  const kept = original && !(original in authLabels) ? original : undefined
  const type = auth?.type ?? (kept ? 'kept' : 'inherit')
  const change = (next: RequestAuth) => updateRequest(item.id, { auth: next })
  const inherited = inheritedAuth(found.collection, found.parents)
  return (
    <>
      <label className="form-row">
        <span>Type</span>
        <select
          className="select"
          aria-label="Authorization type"
          value={type}
          onChange={(event) =>
            event.target.value === 'kept'
              ? updateRequest(item.id, { auth: undefined })
              : change(emptyAuth(event.target.value as RequestAuth['type']))
          }
        >
          {(['inherit', 'none', 'bearer', 'basic', 'apikey'] as const).map((key) => (
            <option key={key} value={key}>
              {authLabels[key]}
            </option>
          ))}
          {kept && <option value="kept">{kept.toUpperCase()} (kept as imported)</option>}
        </select>
      </label>
      {auth?.type === 'bearer' && (
        <AuthField
          label="Token"
          secret
          value={auth.token}
          onChange={(token) => change({ ...auth, token })}
        />
      )}
      {auth?.type === 'basic' && (
        <>
          <AuthField
            label="Username"
            value={auth.username}
            onChange={(username) => change({ ...auth, username })}
          />
          <AuthField
            label="Password"
            secret
            value={auth.password}
            onChange={(password) => change({ ...auth, password })}
          />
        </>
      )}
      {auth?.type === 'apikey' && (
        <>
          <AuthField
            label="Header or key"
            value={auth.key}
            onChange={(key) => change({ ...auth, key })}
          />
          <AuthField
            label="Value"
            secret
            value={auth.value}
            onChange={(value) => change({ ...auth, value })}
          />
          <label className="form-row">
            <span>Add to</span>
            <select
              className="select"
              aria-label="Add to"
              value={auth.in}
              onChange={(event) =>
                change({ ...auth, in: event.target.value as 'header' | 'query' })
              }
            >
              <option value="header">Header</option>
              <option value="query">Query parameter</option>
            </select>
          </label>
        </>
      )}
      {type === 'inherit' && (
        <div className="banner info">
          <Icon name="info" />
          <span>
            {found.draft ? (
              'Drafts have no parent yet.'
            ) : (
              <>
                Uses <b>{inherited.from?.name}</b>:{' '}
                {authLabels[inherited.auth?.type ?? ''] ?? 'No auth'}.
              </>
            )}
          </span>
        </div>
      )}
      {type === 'none' && <p className="hint">No authorization is added.</p>}
      {type === 'kept' && (
        <div className="banner info">
          <Icon name="info" />
          <span>
            Reqvane can’t edit this sign-in type yet. It is kept as imported and still used when you
            send.
          </span>
        </div>
      )}
    </>
  )
}

const bodyModes: [RequestBody['mode'], string][] = [
  ['none', 'None'],
  ['formdata', 'Form data'],
  ['urlencoded', 'URL-encoded'],
  ['raw', 'Raw'],
  ['graphql', 'GraphQL'],
]

function emptyBody(mode: RequestBody['mode']): RequestBody {
  switch (mode) {
    case 'raw':
      return { mode, raw: '' }
    case 'urlencoded':
    case 'formdata':
      return { mode, fields: [] }
    case 'graphql':
      return { mode, query: '', variables: '' }
    default:
      return { mode }
  }
}

function sourceBodyMode(item: RequestItem): string | undefined {
  const request = item.source?.fields.request as { body?: { mode?: unknown } } | undefined
  return typeof request?.body?.mode === 'string' ? request.body.mode : undefined
}

function BodyTab({ found }: { found: LocatedRequest }) {
  const item = found.node
  const body = item.request.body
  const kept = !body && sourceBodyMode(item)
  const mode = body?.mode ?? (kept ? undefined : 'none')
  const change = (next: RequestBody) => updateRequest(item.id, { body: next })
  return (
    <>
      <div className="radio-row pills" role="radiogroup" aria-label="Body type">
        {bodyModes.map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              name={`body-mode-${item.id}`}
              checked={mode === value}
              onChange={() => change(emptyBody(value))}
            />
            {label}
          </label>
        ))}
      </div>
      {kept && (
        <div className="banner info">
          <Icon name="info" />
          <span>Reqvane can’t edit this body yet. It is kept as imported.</span>
        </div>
      )}
      {mode === 'none' && <p className="hint">This request has no body.</p>}
      {body?.mode === 'raw' && (
        <>
          <div className="toolbar">
            <span className="tag">JSON</span>
            <span className="spacer" />
            <button
              type="button"
              className="btn small ghost"
              onClick={() => {
                try {
                  change({ ...body, raw: JSON.stringify(JSON.parse(body.raw), null, 2) })
                } catch {
                  toast('The body isn’t valid JSON, so it can’t be formatted.', 'bad')
                }
              }}
            >
              Beautify
            </button>
          </div>
          <CodeEditor
            key={`${item.id}-raw`}
            label="Request body"
            language="json"
            minHeight="130px"
            value={body.raw}
            placeholder="{ }"
            onChange={(raw) => change({ ...body, raw })}
          />
        </>
      )}
      {(body?.mode === 'urlencoded' || body?.mode === 'formdata') && (
        <>
          <KeyValueTable
            key={`${item.id}-${body.mode}`}
            files={body.mode === 'formdata'}
            rows={body.fields}
            onChange={(fields) => change({ ...body, fields })}
          />
          {body.mode === 'formdata' && (
            <p className="hint spaced with-icon">
              <Icon name="lock" /> For your safety, a collection can only upload files you choose
              here.
            </p>
          )}
        </>
      )}
      {body?.mode === 'graphql' && (
        <>
          <div className="section-title">Query</div>
          <CodeEditor
            key={`${item.id}-query`}
            label="GraphQL query"
            minHeight="120px"
            value={body.query}
            onChange={(query) => change({ ...body, query })}
          />
          <div className="section-title spaced">Variables</div>
          <CodeEditor
            key={`${item.id}-variables`}
            label="GraphQL variables"
            language="json"
            minHeight="80px"
            value={body.variables}
            onChange={(variables) => change({ ...body, variables })}
          />
        </>
      )}
    </>
  )
}

type CheckType = SimpleCheck['type']

const checkTypes: Record<CheckType, { label: string; placeholder: string; target?: string }> = {
  status: { label: 'Status code is', placeholder: '200' },
  'response-time': { label: 'Responds within (ms)', placeholder: '800' },
  'body-contains': { label: 'Body contains', placeholder: 'text to find' },
  'json-equals': {
    label: 'JSON value equals',
    placeholder: 'expected value',
    target: 'path, e.g. items[0].title',
  },
  header: { label: 'Header contains', placeholder: 'expected value', target: 'header name' },
  'success-status': { label: 'Status is successful', placeholder: '' },
}

const addable: CheckType[] = ['status', 'response-time', 'body-contains', 'json-equals', 'header']

function fields(check: SimpleCheck): { target: string; value: string } {
  switch (check.type) {
    case 'status':
      return { target: '', value: String(check.status) }
    case 'response-time':
      return { target: '', value: String(check.maxMs) }
    case 'body-contains':
      return { target: '', value: check.text }
    case 'json-equals':
      return {
        target: check.path,
        value: typeof check.value === 'string' ? check.value : JSON.stringify(check.value),
      }
    case 'header':
      return { target: check.name, value: check.value }
    default:
      return { target: '', value: '' }
  }
}

function buildCheck(type: CheckType, target: string, value: string): SimpleCheck {
  switch (type) {
    case 'status':
      return { type, status: value }
    case 'response-time':
      return { type, maxMs: value }
    case 'body-contains':
      return { type, text: value }
    case 'json-equals':
      return { type, path: target, value }
    case 'header':
      return { type, name: target, value }
    default:
      return { type: 'success-status' }
  }
}

const defaults: Record<CheckType, SimpleCheck> = {
  status: { type: 'status', status: '200' },
  'response-time': { type: 'response-time', maxMs: '800' },
  'body-contains': { type: 'body-contains', text: '' },
  'json-equals': { type: 'json-equals', path: '', value: '' },
  header: { type: 'header', name: 'content-type', value: 'application/json' },
  'success-status': { type: 'success-status' },
}

function ChecksTab({ found, response }: { found: LocatedRequest; response?: Send }) {
  const item = found.node
  const checks = item.checks ?? []
  const result = response?.kind === 'finished' ? response.results.requests[item.id] : undefined
  // Generated tests are appended after hand-written ones, so match from the end.
  const remaining = [...(result?.assertions ?? [])]
  const results = [...checks].reverse().map((check) => {
    const name = checkName(check)
    const index = remaining.map((entry) => entry.name).lastIndexOf(name)
    return index < 0 ? undefined : remaining.splice(index, 1)[0]
  })
  results.reverse()
  const script = checks.length
    ? withSimpleChecks([], checks).join('\n')
    : '// Add a check to generate a test.'

  const change = (index: number, check: SimpleCheck) =>
    setChecks(
      item.id,
      checks.map((entry, position) => (position === index ? check : entry)),
    )

  return (
    <>
      <p className="hint">Confirm the response is right without writing code.</p>
      {checks.map((check, index) => {
        const { target, value } = fields(check)
        const meta = checkTypes[check.type]
        const outcome = results[index]
        return (
          <div className="check-row" key={index}>
            <select
              className="select"
              aria-label="Check type"
              value={check.type}
              onChange={(event) => {
                const type = event.target.value as CheckType
                const next = fields(defaults[type])
                change(index, buildCheck(type, next.target, next.value))
              }}
            >
              {(check.type === 'success-status' ? [...addable, check.type] : addable).map(
                (type) => (
                  <option key={type} value={type}>
                    {checkTypes[type].label}
                  </option>
                ),
              )}
            </select>
            {meta.target && (
              <input
                className="input"
                aria-label={meta.target}
                placeholder={meta.target}
                value={target}
                spellCheck={false}
                onChange={(event) =>
                  change(index, buildCheck(check.type, event.target.value, value))
                }
              />
            )}
            {check.type !== 'success-status' && (
              <input
                className="input check-value"
                aria-label="Expected value"
                placeholder={meta.placeholder}
                value={value}
                spellCheck={false}
                onChange={(event) =>
                  change(index, buildCheck(check.type, target, event.target.value))
                }
              />
            )}
            <button
              type="button"
              className="icon-btn"
              aria-label={`Delete check ${index + 1}`}
              onClick={() =>
                setChecks(
                  item.id,
                  checks.filter((_, position) => position !== index),
                )
              }
            >
              <Icon name="trash" />
            </button>
            {outcome && !outcome.skipped && (
              <span className={`result ${outcome.passed ? 'ok' : 'bad'}`}>
                <Icon name={outcome.passed ? 'ok' : 'error'} />
                {outcome.passed ? 'Passed' : (outcome.error ?? 'Failed')}
              </span>
            )}
          </div>
        )
      })}
      <div className="chips">
        {addable.map((type) => (
          <button
            type="button"
            className="chip"
            key={type}
            onClick={() => setChecks(item.id, [...checks, defaults[type]])}
          >
            <Icon name="plus" />
            {checkTypes[type].label}
          </button>
        ))}
        {result?.status !== undefined && (
          <button
            type="button"
            className="chip"
            onClick={() =>
              updateItem(item.id, (current) => ({
                ...current,
                checks: [
                  ...(current.checks ?? []),
                  { type: 'status', status: String(result.status) },
                ],
              }))
            }
          >
            <Icon name="ok" />
            Expect status {result.status}
          </button>
        )}
      </div>
      <details>
        <summary>Show the generated test script (also works in Postman)</summary>
        <CodeEditor label="Generated test script" language="javascript" value={script} />
      </details>
    </>
  )
}
