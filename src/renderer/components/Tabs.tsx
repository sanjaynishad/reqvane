import { activateTab, closeTab, newRequest } from '../actions/workspace'
import { locate } from '../lib/tree'
import { useStore, type Tab } from '../store'
import { EnvDot, MethodTag, ProjectBadge } from './bits'
import { Icon } from './Icon'

function TabTitle({ tab }: { tab: Tab }) {
  const data = useStore((state) => state.data)
  if (tab.type === 'runner') {
    return (
      <>
        <Icon name="run" />
        <span className="name">Collection runner</span>
      </>
    )
  }
  if (tab.type === 'settings') {
    return (
      <>
        <Icon name="settings" />
        <span className="name">Settings</span>
      </>
    )
  }
  const found = locate(data, tab.id)
  if (found?.kind === 'environment') {
    return (
      <>
        {!found.project.ungrouped && <ProjectBadge project={found.project} />}
        <EnvDot color={found.node.color} />
        <span className="name">{found.node.name}</span>
      </>
    )
  }
  if (found?.kind !== 'request') return null
  return (
    <>
      <MethodTag method={found.node.request.method} />
      <span className="name">{found.node.name}</span>
      {found.draft && <span className="draft-dot" title="Draft: not in a collection yet" />}
    </>
  )
}

export function Tabs() {
  const tabs = useStore((state) => state.tabs)
  const active = useStore((state) => state.active)
  return (
    <div id="tabs" role="tablist" aria-label="Open items">
      {tabs.map((tab, index) => (
        <div
          key={`${tab.type}-${tab.id}`}
          className={`tab ${index === active ? 'active' : ''}`}
          role="tab"
          aria-selected={index === active}
          tabIndex={0}
          onClick={() => activateTab(index)}
          onAuxClick={(event) => event.button === 1 && closeTab(index)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') activateTab(index)
          }}
        >
          <TabTitle tab={tab} />
          <button
            type="button"
            className="icon-btn"
            aria-label="Close tab"
            onClick={(event) => {
              event.stopPropagation()
              closeTab(index)
            }}
          >
            <Icon name="x" />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="icon-btn new-tab"
        title="New request"
        aria-label="New request"
        onClick={newRequest}
      >
        <Icon name="plus" />
      </button>
    </div>
  )
}
