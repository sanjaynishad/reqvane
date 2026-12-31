import iconSmall from '../../../assets/brand/icon-small.svg'
import wordmarkDark from '../../../assets/brand/wordmark-dark.svg'
import wordmark from '../../../assets/brand/wordmark.svg'
import {
  contextProject,
  newEnvironment,
  openEnvironment,
  openTab,
  setEnvironment,
} from '../actions/workspace'
import { activeEnvironment, projectName } from '../lib/tree'
import { get, set, useStore } from '../store'
import { EnvDot, ProjectBadge } from './bits'
import { Icon } from './Icon'

export function openEnvironmentMenu(anchor: Element) {
  // Only the environments of the project on screen are offered.
  const project = contextProject()
  if (!project) return
  const current = activeEnvironment(project)
  set({
    menu: {
      anchor: anchor.getBoundingClientRect(),
      items: [
        {
          header: projectName(project),
          lead: project.ungrouped ? undefined : <ProjectBadge project={project} />,
        },
        {
          label: 'No environment',
          lead: <EnvDot />,
          checked: !current,
          run: () => setEnvironment(project.id, undefined),
        },
        ...project.environments.map((environment) => ({
          label: environment.name,
          lead: <EnvDot color={environment.color} />,
          checked: environment.id === current?.id,
          run: () => setEnvironment(project.id, environment.id),
        })),
        { separator: true },
        {
          label: 'New environment',
          lead: <Icon name="plus" />,
          run: () => newEnvironment(project.id),
        },
        {
          label: 'Manage environments',
          lead: <Icon name="layers" />,
          run: () => {
            set({ section: 'environments' })
            if (current) openEnvironment(current.id)
          },
        },
      ],
    },
  })
}

export function Brand({ size }: { size: number }) {
  const theme = useStore((state) => state.theme)
  return (
    <>
      <img className="logo-img" src={iconSmall} width={size} height={size} alt="" />
      <img
        className="wordmark"
        src={theme === 'dark' ? wordmarkDark : wordmark}
        height={Math.round(size * 0.73)}
        alt="Reqvane"
      />
    </>
  )
}

export function TopBar() {
  const data = useStore((state) => state.data)
  const saving = useStore((state) => state.saving)
  const saveError = useStore((state) => state.saveError)
  const theme = useStore((state) => state.theme)
  // Re-render when the tab (and so the project on screen) changes.
  useStore((state) => state.tabs[state.active]?.id)
  const project = contextProject()
  const environment = activeEnvironment(project)
  const scope = project && !project.ungrouped ? project.name : 'collections outside a project'
  const mod = /Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl'
  return (
    <header id="topbar">
      <div className="top-left">
        <div className="brand">
          <Brand size={30} />
        </div>
        <button
          type="button"
          className="env-picker"
          aria-label={`Environment for ${scope}: ${environment?.name ?? 'No environment'}`}
          aria-haspopup="menu"
          title={`Environment for ${scope}`}
          disabled={!project}
          onClick={(event) => openEnvironmentMenu(event.currentTarget)}
        >
          {project && !project.ungrouped && <ProjectBadge project={project} />}
          <EnvDot color={environment?.color} />
          <span className="env-name">{environment?.name ?? 'No environment'}</span>
          <Icon name="down" />
        </button>
        <button
          type="button"
          className="icon-btn"
          title="View variables"
          aria-label="View variables"
          disabled={!data}
          onClick={() => set({ overlay: { type: 'peek' } })}
        >
          <Icon name="eye" />
        </button>
      </div>
      <button
        type="button"
        className="global-search"
        onClick={() => set({ overlay: { type: 'palette' } })}
      >
        <Icon name="search" />
        <span>Search requests and actions</span>
        <kbd>{mod} K</kbd>
      </button>
      <div className="top-actions">
        <span className="save-state" aria-live="polite">
          {saving ? (
            <>
              <span className="spinner small" /> Saving…
            </>
          ) : saveError ? (
            <>
              <Icon name="error" /> Save failed
            </>
          ) : (
            <>
              <Icon name="check" /> All changes saved
            </>
          )}
        </span>
        <button
          type="button"
          className="icon-btn"
          title="Light or dark"
          aria-label="Toggle light or dark theme"
          onClick={() => set({ theme: get().theme === 'dark' ? 'light' : 'dark' })}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Settings"
          aria-label="Settings"
          onClick={() => openTab({ type: 'settings', id: 'settings' })}
        >
          <Icon name="settings" />
        </button>
      </div>
    </header>
  )
}
