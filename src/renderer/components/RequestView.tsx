import { useRef, type CSSProperties, type PointerEvent } from 'react'
import { previewVariables } from '../../core/variables'
import { cancel, send } from '../actions/run'
import { openImport, loadSample, newRequest, rename } from '../actions/workspace'
import { activeEnvironment, missingVariables, type LocatedRequest } from '../lib/tree'
import { set, useStore } from '../store'
import { Icon } from './Icon'
import { NameInput } from './NameInput'
import { RequestSubtabs, RequestTabBody, setUrl, updateItem } from './RequestTabs'
import { ResponsePane } from './ResponsePane'
import { Brand, openEnvironmentMenu } from './TopBar'
import { UrlField } from './UrlField'

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']

function Composer({
  found,
  missing,
  sending,
}: {
  found: LocatedRequest
  missing: string[]
  sending: boolean
}) {
  const item = found.node
  const method = (item.request.method ?? 'GET').toUpperCase()
  const url = item.request.url ?? ''
  const resolved = url.includes('{{')
    ? previewVariables(url, {
        environment: activeEnvironment(found.project),
        collection: found.collection,
        redactSecrets: true,
      }).value
    : ''
  const path = found.draft
    ? []
    : [
        ...(found.project.ungrouped ? [] : [found.project.name]),
        found.collection!.name,
        ...found.parents.map((folder) => folder.name),
      ]
  return (
    <section className="composer" aria-label="Request composer">
      <div className="crumbs">
        {found.draft ? (
          <span className="tag">Draft</span>
        ) : (
          path.map((name, index) => (
            <span className="crumb" key={index}>
              <span>{name}</span>
              <span className="sep" aria-hidden="true">
                ›
              </span>
            </span>
          ))
        )}
        <NameInput
          key={item.id}
          className="name-input"
          aria-label="Request name"
          name={item.name}
          minSize={8}
          onRename={(name) => rename(item.id, name)}
        />
        <span className="spacer" />
        {found.draft && (
          <button
            type="button"
            className="btn small primary"
            onClick={() => set({ overlay: { type: 'save', id: item.id } })}
          >
            Save to collection <kbd>Ctrl S</kbd>
          </button>
        )}
      </div>
      <div className="request-bar">
        <select
          className={`method-select m-${method}`}
          aria-label="Method"
          value={method}
          onChange={(event) =>
            updateItem(item.id, (current) => ({
              ...current,
              request: { ...current.request, method: event.target.value },
            }))
          }
        >
          {[...new Set([...methods, method])].map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
        <UrlField
          url={url}
          missing={missing}
          onChange={(value) => setUrl(found, value)}
          onSend={() => send(item.id)}
        />
        {sending ? (
          <button type="button" className="btn send" onClick={() => cancel(item.id)}>
            <Icon name="stop" /> Cancel
          </button>
        ) : (
          <button
            type="button"
            className="btn primary send"
            title="Ctrl Enter"
            disabled={!url.trim()}
            onClick={() => send(item.id)}
          >
            <Icon name="send" /> Send
          </button>
        )}
      </div>
      {resolved && (
        <div className="resolved">
          <span aria-hidden="true">→</span>
          <span title={resolved}>{resolved}</span>
        </div>
      )}
    </section>
  )
}

export function RequestView({ found }: { found: LocatedRequest }) {
  const layout = useStore((state) => state.layout)
  const response = useStore((state) => state.responses[found.node.id])
  const split = useRef<HTMLDivElement>(null)
  const environment = activeEnvironment(found.project)
  const missing = missingVariables(found, environment)

  const setSize = (percent: number) =>
    split.current?.style.setProperty('--request-size', `${Math.min(80, Math.max(20, percent))}%`)
  const nudge = (delta: number) =>
    setSize(parseFloat(split.current?.style.getPropertyValue('--request-size') || '46') + delta)
  const resize = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId) || !split.current) return
    const box = split.current.getBoundingClientRect()
    const ratio =
      layout === 'right'
        ? (event.clientX - box.left) / box.width
        : (event.clientY - box.top) / box.height
    setSize(ratio * 100)
  }

  return (
    <>
      <Composer
        key={found.node.id}
        found={found}
        missing={missing}
        sending={response?.kind === 'loading'}
      />
      <div
        className={`split ${layout === 'right' ? 'right' : ''}`}
        ref={split}
        style={{ '--request-size': '46%' } as CSSProperties}
      >
        <section className="pane request" aria-label="Request">
          <RequestSubtabs found={found} response={response} />
          <div className="pane-body">
            {missing.length > 0 && (
              <div className="banner warn">
                <Icon name="alert" />
                <span>
                  Not defined in <b>{environment?.name ?? 'No environment'}</b>:{' '}
                  {missing.map((name) => `{{${name}}}`).join(', ')}
                </span>
                <span className="spacer" />
                <button
                  type="button"
                  className="btn small"
                  onClick={(event) => openEnvironmentMenu(event.currentTarget)}
                >
                  Choose environment
                </button>
              </div>
            )}
            <RequestTabBody found={found} response={response} />
          </div>
        </section>
        <div
          className={`resizer ${layout === 'right' ? 'vertical' : 'horizontal'}`}
          role="separator"
          aria-label="Resize request and response"
          aria-orientation={layout === 'right' ? 'vertical' : 'horizontal'}
          tabIndex={0}
          onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
          onPointerMove={resize}
          onKeyDown={(event) => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') nudge(-4)
            if (event.key === 'ArrowDown' || event.key === 'ArrowRight') nudge(4)
          }}
        />
        <section className="pane response" aria-label="Response">
          <ResponsePane found={found} response={response} />
        </section>
      </div>
    </>
  )
}

export function Welcome() {
  return (
    <div className="center welcome-screen">
      <div className="welcome-brand">
        <Brand size={56} />
      </div>
      <h2>See where your APIs are heading</h2>
      <p>Run and test your Postman collections. No account needed.</p>
      <div className="welcome">
        <button type="button" onClick={() => openImport()}>
          <Icon name="import" />
          <b>Import</b>
          <span>Bring in Postman collections and environments.</span>
        </button>
        <button type="button" onClick={loadSample}>
          <Icon name="library" />
          <b>Try the sample</b>
          <span>Ready-made projects with their own environments.</span>
        </button>
        <button type="button" onClick={newRequest}>
          <Icon name="send" />
          <b>New request</b>
          <span>Type a URL and send it.</span>
        </button>
      </div>
    </div>
  )
}
