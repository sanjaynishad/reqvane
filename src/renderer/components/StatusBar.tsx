import { activeEnvironment } from '../lib/tree'
import { contextProject } from '../actions/workspace'
import { set, useStore } from '../store'
import { Icon } from './Icon'

export function StatusBar() {
  const log = useStore((state) => state.log)
  const open = useStore((state) => state.consoleOpen)
  useStore((state) => state.data)
  useStore((state) => state.tabs[state.active]?.id)
  const environment = activeEnvironment(contextProject())
  return (
    <>
      {open && (
        <div id="console">
          <div className="console-toolbar">
            <button
              type="button"
              className="btn small"
              disabled={!log.length}
              onClick={() => set({ log: [] })}
            >
              Clear console
            </button>
          </div>
          <div className="console-log" role="log" aria-label="Console">
            {log.length ? (
              log.map((line, index) => <div key={index}>{line}</div>)
            ) : (
              <div>Requests you send are logged here.</div>
            )}
          </div>
        </div>
      )}
      <footer id="statusbar">
        <button type="button" aria-expanded={open} onClick={() => set({ consoleOpen: !open })}>
          <Icon name="terminal" /> Console {log.length ? `(${log.length})` : ''}
        </button>
        {environment?.skipTls && (
          <span className="warn">
            <Icon name="alert" /> TLS verification is off for {environment.name}
          </span>
        )}
        <span className="spacer" />
        <span>Reqvane</span>
      </footer>
    </>
  )
}
