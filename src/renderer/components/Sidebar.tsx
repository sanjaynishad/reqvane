import { useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { Collection, CollectionItem, Folder, Project, RequestItem } from '../../core/model'
import type { AppState } from '../../core/state'
import { openRunner } from '../actions/run'
import {
  addRequest,
  contextProject,
  deleteNode,
  duplicate,
  moveCollections,
  newCollection,
  newEnvironment,
  newRequest,
  openEnvironment,
  openImport,
  openRequest,
  openTab,
  locateLinkedFile,
  revealLinkedFile,
  removeProject,
  resolveLinkedFile,
  toggleCollapsed,
  unlinkLinkedFile,
} from '../actions/workspace'
import {
  activeEnvironment,
  explorerRoots,
  looseProject,
  requestsIn,
  requestsInProject,
  visibleProjects,
} from '../lib/tree'
import { get, set, toast, useStore, type MenuItem, type Section } from '../store'
import { EnvDot, MethodTag, ProjectBadge } from './bits'
import { Icon, type IconName } from './Icon'

const openMenu = (anchor: Element, items: MenuItem[]) =>
  set({ menu: { anchor: anchor.getBoundingClientRect(), items } })

const menuItem = (label: string, icon: IconName, run: () => void, danger = false): MenuItem => ({
  label,
  lead: <Icon name={icon} />,
  run,
  danger,
})

const runIds = (items: CollectionItem[]) => () =>
  openRunner(requestsIn(items).map((item) => item.id))

function projectMenu(project: Project): MenuItem[] {
  return [
    menuItem('Run all collections', 'play', () =>
      openRunner(requestsInProject(project).map((item) => item.id)),
    ),
    menuItem('New collection', 'plus', () => newCollection(project.id)),
    menuItem('Import into project…', 'import', () => openImport([], project.id)),
    menuItem('Export project…', 'export', () =>
      set({
        overlay: {
          type: 'export',
          selected: new Set(
            [...project.collections, ...project.environments].map((item) => item.id),
          ),
        },
      }),
    ),
    menuItem('Rename', 'file', () => set({ overlay: { type: 'rename', id: project.id } })),
    { separator: true },
    menuItem('Remove project, keep its contents', 'x', () =>
      removeProject(project.id, { keep: true }),
    ),
    menuItem(
      'Delete project and its contents',
      'trash',
      () => removeProject(project.id, { keep: false }),
      true,
    ),
  ]
}

function collectionMenu(collection: Collection): MenuItem[] {
  const items: MenuItem[] = [
    menuItem('Run', 'play', runIds(collection.items)),
    menuItem('Add request', 'plus', () => addRequest(collection.id)),
    menuItem('Rename', 'file', () => set({ overlay: { type: 'rename', id: collection.id } })),
    menuItem('Move to project…', 'folder', () =>
      set({ overlay: { type: 'move', ids: [collection.id] } }),
    ),
    menuItem('Export…', 'export', () =>
      set({ overlay: { type: 'export', selected: new Set([collection.id]) } }),
    ),
    { separator: true },
    menuItem('Delete', 'trash', () => deleteNode(collection.id), true),
  ]
  const syncStatus = get().syncStatuses[collection.id]
  if (syncStatus) {
    items.splice(
      items.length - 1,
      0,
      { separator: true },
      menuItem('Reveal linked file', 'folder', () => void revealLinkedFile(collection.id)),
      menuItem('Locate linked file…', 'import', () => void locateLinkedFile(collection.id)),
      menuItem('Unlink file', 'x', () => void unlinkLinkedFile(collection.id)),
    )
  }
  if (syncStatus === 'conflict') {
    items.splice(
      items.length - 1,
      0,
      menuItem(
        'Load changes from disk',
        'import',
        () => void resolveLinkedFile(collection.id, 'disk'),
      ),
      menuItem('Keep my changes', 'export', () => void resolveLinkedFile(collection.id, 'mine')),
    )
  }
  return items
}

function environmentMenu(id: string): MenuItem[] {
  const items: MenuItem[] = [
    menuItem('Export…', 'export', () =>
      set({ overlay: { type: 'export', selected: new Set([id]) } }),
    ),
  ]
  const syncStatus = get().syncStatuses[id]
  if (syncStatus) {
    items.unshift(
      menuItem('Reveal linked file', 'folder', () => void revealLinkedFile(id)),
      menuItem('Locate linked file…', 'import', () => void locateLinkedFile(id)),
      menuItem('Unlink file', 'x', () => void unlinkLinkedFile(id)),
      { separator: true },
    )
  }
  if (syncStatus === 'conflict') {
    items.unshift(
      menuItem('Load changes from disk', 'import', () => void resolveLinkedFile(id, 'disk')),
      menuItem('Keep my changes', 'export', () => void resolveLinkedFile(id, 'mine')),
      { separator: true },
    )
  }
  return items
}

function SyncBadge({ id }: { id: string }) {
  const status = useStore((state) => state.syncStatuses[id])
  if (!status) return null
  const title =
    status === 'synced'
      ? 'Linked file is in sync'
      : status === 'pending'
        ? 'Changes will be written to the linked file'
        : status === 'conflict'
          ? 'Linked file conflict — open options to resolve'
          : status === 'missing'
            ? 'Linked file is missing'
            : 'Linked file is invalid'
  return <span className={`sync-status ${status}`} role="img" aria-label={title} title={title} />
}

function itemMenu(item: CollectionItem): MenuItem[] {
  const rename = menuItem('Rename', 'file', () => set({ overlay: { type: 'rename', id: item.id } }))
  const remove = menuItem('Delete', 'trash', () => deleteNode(item.id), true)
  if (item.kind === 'folder') {
    return [
      menuItem('Run', 'play', runIds(item.items)),
      menuItem('Add request', 'plus', () => addRequest(item.id)),
      rename,
      { separator: true },
      remove,
    ]
  }
  return [
    menuItem('Open', 'send', () => openRequest(item.id)),
    menuItem('Run', 'play', () => openRunner([item.id])),
    menuItem('Duplicate', 'copy', () => duplicate(item.id)),
    rename,
    { separator: true },
    remove,
  ]
}

const activateOnKey = (run: () => void) => (event: KeyboardEvent) => {
  if (event.target !== event.currentTarget) return
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    run()
  }
}

function RowButton({
  label,
  icon,
  onClick,
  tabIndex,
}: {
  label: string
  icon: IconName
  onClick: (anchor: Element) => void
  tabIndex?: number
}) {
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={label}
      title={label}
      tabIndex={tabIndex}
      onClick={(event) => {
        event.stopPropagation()
        onClick(event.currentTarget)
      }}
    >
      <Icon name={icon} />
    </button>
  )
}

type ExplorerRow = { depth: number; parentId?: string } & (
  | { kind: 'project'; node: Project; open: boolean }
  | { kind: 'collection'; node: Collection; projectId?: string; open: boolean }
  | { kind: 'folder'; node: Folder; open: boolean }
  | { kind: 'request'; node: RequestItem; open?: undefined }
)

type SelectionModifiers = { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }

interface TreeControls {
  selected: ReadonlySet<string>
  tabStop?: string
  select: (id: string, modifiers?: SelectionModifiers) => void
  selectionMenu: MenuItem[]
  movable: string[]
}

function Row({
  row,
  tree,
  className = '',
  onActivate,
  current,
  children,
  menu,
  ...rest
}: {
  row: ExplorerRow
  tree: TreeControls
  className?: string
  onActivate: () => void
  current?: boolean
  children: ReactNode
  menu: () => MenuItem[]
  draggable?: boolean
  onDragStart?: (event: DragEvent) => void
  onDragOver?: (event: DragEvent) => void
  onDragLeave?: () => void
  onDrop?: (event: DragEvent) => void
}) {
  const { depth, node, kind, open } = row
  const selected = tree.selected.has(node.id)
  const options = (anchor: Element) =>
    openMenu(anchor, selected && tree.selected.size > 1 ? tree.selectionMenu : menu())
  return (
    <div
      className={`tree-row ${selected ? 'active' : ''} ${current ? 'current' : ''} ${className}`}
      style={{ paddingLeft: depth * 14 + 4, '--depth': depth } as object}
      role="treeitem"
      data-explorer-id={node.id}
      tabIndex={tree.tabStop === node.id ? 0 : -1}
      aria-level={depth + 1}
      aria-expanded={open}
      aria-selected={selected}
      aria-current={current || undefined}
      onClick={(event) => {
        event.currentTarget.focus()
        tree.select(node.id, event)
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey) onActivate()
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter') {
          event.preventDefault()
          tree.select(node.id)
          onActivate()
        } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault()
          options(event.currentTarget)
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        event.currentTarget.focus()
        options(event.currentTarget)
      }}
      {...rest}
    >
      {children}
      <RowButton
        label={`${kind[0].toUpperCase()}${kind.slice(1)} options for ${node.name}`}
        icon="more"
        tabIndex={-1}
        onClick={options}
      />
    </div>
  )
}

const Chevron = ({ open }: { open: boolean }) => (
  <Icon name="chevron" className={`chev ${open ? 'open' : ''}`} />
)

const DRAGGED = 'application/x-reqvane-collection'

/** Accepts dragged collections and moves them to `projectId` (undefined = no project). */
function useDropTarget(projectId: string | undefined) {
  const [over, setOver] = useState(false)
  return {
    className: over ? 'drop-target' : '',
    handlers: {
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer.types.includes(DRAGGED)) return
        event.preventDefault()
        setOver(true)
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: DragEvent) => {
        setOver(false)
        if (!event.dataTransfer.types.includes(DRAGGED)) return
        event.preventDefault()
        event.stopPropagation()
        let ids: unknown
        try {
          ids = JSON.parse(event.dataTransfer.getData(DRAGGED))
        } catch {
          toast('Could not read the dragged collections.', 'bad')
          return
        }
        if (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === 'string')) {
          toast('Could not read the dragged collections.', 'bad')
          return
        }
        moveCollections(ids, projectId)
      },
    },
  }
}

function HealthDot({ items }: { items: CollectionItem[] }) {
  const health = useStore((state) => state.health)
  const states = requestsIn(items).map((item) => health[item.id])
  const state = states.includes('bad') ? 'bad' : states.includes('ok') ? 'ok' : undefined
  if (!state) return null
  const label = state === 'ok' ? 'Last results: passed' : 'Last results: something failed'
  return <span className={`health ${state}`} role="img" title={label} aria-label={label} />
}

const matches = (text: string, query: string) => text.toLowerCase().includes(query)

function filterItems(items: CollectionItem[], query: string): CollectionItem[] {
  if (!query) return items
  return items.flatMap((item): CollectionItem[] => {
    if (item.kind === 'request') {
      return matches(`${item.name} ${item.request.url ?? ''}`, query) ? [item] : []
    }
    const children = filterItems(item.items, query)
    return children.length ? [{ ...item, items: children }] : []
  })
}

function itemRows(
  items: CollectionItem[],
  parentId: string,
  depth: number,
  query: string,
  collapsed: ReadonlySet<string>,
): ExplorerRow[] {
  return items.flatMap((node): ExplorerRow[] => {
    if (node.kind === 'request') return [{ kind: 'request', node, parentId, depth }]
    const open = !!query || !collapsed.has(node.id)
    return [
      { kind: 'folder', node, parentId, depth, open },
      ...(open ? itemRows(node.items, node.id, depth + 1, query, collapsed) : []),
    ]
  })
}

function collectionRows(
  node: Collection,
  projectId: string | undefined,
  query: string,
  collapsed: ReadonlySet<string>,
): ExplorerRow[] {
  const named = !!query && matches(node.name, query)
  const items = named ? node.items : filterItems(node.items, query)
  if (query && !named && !items.length) return []
  const open = !!query || !collapsed.has(node.id)
  const depth = projectId === undefined ? 0 : 1
  return [
    { kind: 'collection', node, projectId, parentId: projectId, depth, open },
    ...(open ? itemRows(items, node.id, depth + 1, named ? '' : query, collapsed) : []),
  ]
}

function projectRows(node: Project, query: string, collapsed: ReadonlySet<string>): ExplorerRow[] {
  const named = !!query && matches(node.name, query)
  const open = !!query || !collapsed.has(node.id)
  const children = open
    ? node.collections.flatMap((collection) =>
        collectionRows(collection, node.id, named ? '' : query, collapsed),
      )
    : []
  if (query && !named && !children.length) return []
  return [{ kind: 'project', node, depth: 0, open }, ...children]
}

type EntryProps<K extends ExplorerRow['kind']> = {
  row: Extract<ExplorerRow, { kind: K }>
  tree: TreeControls
}

function ItemRow({ row, tree }: EntryProps<'folder' | 'request'>) {
  const item = row.node
  const health = useStore((state) => state.health[item.id])
  const activeId = useStore((state) => {
    const tab = state.tabs[state.active]
    return tab?.type === 'request' ? tab.id : undefined
  })
  if (item.kind === 'folder') {
    return (
      <Row
        row={row}
        tree={tree}
        onActivate={() => toggleCollapsed(item.id)}
        menu={() => itemMenu(item)}
      >
        <Chevron open={!!row.open} />
        <Icon name="folder" />
        <span className="name">{item.name}</span>
      </Row>
    )
  }
  return (
    <Row
      row={row}
      tree={tree}
      className="request-row"
      current={activeId === item.id}
      onActivate={() => openRequest(item.id)}
      menu={() => itemMenu(item)}
    >
      <MethodTag method={item.request.method} />
      <span className="name" title={item.name}>
        {item.name}
      </span>
      {health && (
        <span
          className={`health ${health}`}
          role="img"
          aria-label={health === 'ok' ? 'Last result: passed' : 'Last result: failed'}
        />
      )}
    </Row>
  )
}

function CollectionRow({ row, tree }: EntryProps<'collection'>) {
  const { node: collection, projectId, open } = row
  const drop = useDropTarget(projectId)
  const dragIds = tree.selected.has(collection.id) ? tree.movable : [collection.id]
  return (
    <Row
      row={row}
      tree={tree}
      className={`collection ${drop.className}`}
      onActivate={() => toggleCollapsed(collection.id)}
      menu={() => collectionMenu(collection)}
      draggable={dragIds.length > 0}
      onDragStart={(event) => {
        if (!dragIds.length) {
          event.preventDefault()
          return
        }
        event.dataTransfer.setData(DRAGGED, JSON.stringify(dragIds))
        event.dataTransfer.effectAllowed = 'move'
      }}
      {...drop.handlers}
    >
      <Chevron open={open} />
      <span className="name" title={collection.name}>
        {collection.name}
      </span>
      <SyncBadge id={collection.id} />
      {collection.sample && <span className="tag accent">Sample</span>}
      {!open && <HealthDot items={collection.items} />}
      <RowButton
        label={`Run collection ${collection.name}`}
        icon="play"
        tabIndex={-1}
        onClick={() => runIds(collection.items)()}
      />
    </Row>
  )
}

function ProjectRow({ row, tree }: EntryProps<'project'>) {
  const { node: project, open } = row
  const drop = useDropTarget(project.id)
  return (
    <>
      <Row
        row={row}
        tree={tree}
        className={`project ${drop.className}`}
        onActivate={() => toggleCollapsed(project.id)}
        menu={() => projectMenu(project)}
        {...drop.handlers}
      >
        <Chevron open={open} />
        <ProjectBadge project={project} />
        <span className="name" title={project.name}>
          {project.name}
        </span>
        {!open && (
          <HealthDot items={project.collections.flatMap((collection) => collection.items)} />
        )}
        <span className="count">{project.collections.length}</span>
        <RowButton
          label={`Run project ${project.name}`}
          icon="play"
          tabIndex={-1}
          onClick={() => openRunner(requestsInProject(project).map((item) => item.id))}
        />
      </Row>
      {open && !project.collections.length && (
        <div className={`tree-hint ${drop.className}`} {...drop.handlers}>
          No collections yet. Drag one here.
        </div>
      )}
    </>
  )
}

function Tree({ data, filter }: { data: AppState; filter: string }) {
  const collapsed = useStore((state) => state.collapsed)
  const noProject = useDropTarget(undefined)
  const element = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState<{ ids: string[]; anchor?: string }>({ ids: [] })
  const [focused, setFocused] = useState<string>()
  const query = filter.trim().toLowerCase()
  const projects = visibleProjects(data)
  const loose = looseProject(data)?.collections ?? []
  const grouped = projects.flatMap((project) => projectRows(project, query, collapsed))
  const ungrouped = loose.flatMap((collection) =>
    collectionRows(collection, undefined, query, collapsed),
  )
  const rows = [...grouped, ...ungrouped]
  const order = rows.map(({ node }) => node.id)
  const visible = new Set(order)
  const ids = selection.ids.filter((id) => visible.has(id))
  const anchor = selection.anchor && visible.has(selection.anchor) ? selection.anchor : undefined
  if (ids.length !== selection.ids.length || anchor !== selection.anchor) {
    setSelection({ ids, anchor })
  }
  const selected = new Set(ids)
  const tabStop = focused && visible.has(focused) ? focused : order[0]
  const roots = explorerRoots(data, ids)
  const movable = roots.every(({ kind }) => kind === 'collection')
    ? roots.map(({ node }) => node.id)
    : []
  const showMove = () => set({ overlay: { type: 'move', ids: movable } })
  const showDelete = () => set({ overlay: { type: 'delete-selection', ids } })
  const focusRow = (id: string | undefined) => {
    if (id !== undefined) {
      element.current?.querySelector<HTMLElement>(`[data-explorer-id="${CSS.escape(id)}"]`)?.focus()
    }
  }
  const clearSelection = () => setSelection({ ids: [] })
  const toggle = (id: string) =>
    setSelection({
      anchor: id,
      ids: selected.has(id) ? ids.filter((item) => item !== id) : [...ids, id],
    })
  const selectRange = (start: string, end: string) => {
    const from = order.indexOf(start)
    const to = order.indexOf(end)
    setSelection({ anchor: start, ids: order.slice(Math.min(from, to), Math.max(from, to) + 1) })
  }
  const tree: TreeControls = {
    selected,
    tabStop,
    movable,
    select: (id, modifiers) => {
      if (modifiers?.shiftKey) selectRange(anchor ?? id, id)
      else if (modifiers?.ctrlKey || modifiers?.metaKey) toggle(id)
      else setSelection({ anchor: id, ids: [id] })
    },
    selectionMenu: [
      { header: `${ids.length} selected` },
      ...(movable.length ? [menuItem('Move selected collections…', 'folder', showMove)] : []),
      menuItem('Delete selection…', 'trash', showDelete, true),
      menuItem('Clear selection', 'x', clearSelection),
    ],
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || !(event.target instanceof HTMLElement)) return
    const id = event.target.dataset.explorerId
    const index = id === undefined ? -1 : order.indexOf(id)
    if (id === undefined || index < 0) return
    const row = rows[index]
    const key = event.key
    if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
      const next =
        key === 'Home'
          ? order[0]
          : key === 'End'
            ? order.at(-1)!
            : (order[index + (key === 'ArrowDown' ? 1 : -1)] ?? id)
      if (event.shiftKey) selectRange(anchor ?? id, next)
      focusRow(next)
    } else if (key === 'ArrowRight') {
      if (row.open === false) toggleCollapsed(id)
      else if (rows[index + 1]?.parentId === id) focusRow(order[index + 1])
    } else if (key === 'ArrowLeft') {
      if (row.open && !query) toggleCollapsed(id)
      else focusRow(row.parentId)
    } else if (key === ' ') {
      if (!event.repeat) {
        if (event.shiftKey) selectRange(anchor ?? id, id)
        else toggle(id)
      }
    } else if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'a') {
      setSelection({ anchor: id, ids: order })
    } else if (key === 'Escape' && ids.length) {
      clearSelection()
    } else if (key === 'Delete' && ids.length) {
      showDelete()
    } else {
      return
    }
    event.preventDefault()
  }

  return (
    <>
      {ids.length > 1 && (
        <div className="selection-actions" role="group" aria-label="Explorer selection">
          <span className="grow" aria-live="polite">
            {ids.length} selected
          </span>
          <button
            type="button"
            className="btn small"
            aria-label="Move selected collections"
            title={
              movable.length ? 'Move selected collections' : 'Select whole collections to move'
            }
            disabled={!movable.length}
            onClick={showMove}
          >
            Move…
          </button>
          <button type="button" className="btn small danger" onClick={showDelete}>
            Delete
          </button>
          <RowButton
            icon="x"
            label="Clear selection"
            onClick={() => {
              clearSelection()
              focusRow(tabStop)
            }}
          />
        </div>
      )}
      <div
        className="side-body"
        role="tree"
        aria-label="Collections"
        aria-multiselectable="true"
        aria-description="Use Space to toggle a row, or Shift with the arrow keys to select a range."
        ref={element}
        onFocus={(event) => {
          const row = event.target.closest<HTMLElement>('[data-explorer-id]')
          if (row?.dataset.explorerId !== undefined) setFocused(row.dataset.explorerId)
        }}
        onKeyDown={onKeyDown}
      >
        {rows.flatMap((row, index) => {
          const id = row.node.id
          const entry =
            row.kind === 'project' ? (
              <ProjectRow key={id} row={row} tree={tree} />
            ) : row.kind === 'collection' ? (
              <CollectionRow key={id} row={row} tree={tree} />
            ) : (
              <ItemRow key={id} row={row} tree={tree} />
            )
          return index === grouped.length && grouped.length > 0 && ungrouped.length > 0
            ? [
                <div
                  key="ungrouped-heading"
                  className={`tree-label ${noProject.className}`}
                  {...noProject.handlers}
                >
                  Not in a project
                </div>,
                entry,
              ]
            : [entry]
        })}
        {query && !rows.length && <div className="side-empty">Nothing matches “{filter}”.</div>}
        {!loose.length && !projects.length && (
          <div className="side-empty">
            No collections yet.
            <br />
            <br />
            <button type="button" className="btn primary" onClick={() => openImport()}>
              Import collection
            </button>
          </div>
        )}
      </div>
    </>
  )
}

function SideActions({
  create,
  exportable,
}: {
  create: (anchor: Element) => void
  exportable: boolean
}) {
  const ready = useStore((state) => !!state.data)
  return (
    <div className="side-actions">
      <button
        type="button"
        className="btn small"
        disabled={!ready}
        onClick={(event) => create(event.currentTarget)}
      >
        <Icon name="plus" /> New
      </button>
      <button type="button" className="btn small" disabled={!ready} onClick={() => openImport()}>
        <Icon name="import" /> Import
      </button>
      <button
        type="button"
        className="btn small"
        disabled={!exportable}
        onClick={() => openExportDialog()}
      >
        <Icon name="export" /> Export
      </button>
    </div>
  )
}

/** Starts with what you are looking at. */
export function openExportDialog() {
  const { data, tabs, active, section } = useStore.getState()
  if (!data) return
  const tab = tabs[active]
  const project = contextProject()
  let id: string | undefined
  if (section === 'environments') {
    id = tab?.type === 'env' ? tab.id : activeEnvironment(project)?.id
  } else {
    const collections = data.projects.flatMap((item) => item.collections)
    id =
      collections.find(
        (collection) =>
          tab?.type === 'request' &&
          requestsIn(collection.items).some((item) => item.id === tab.id),
      )?.id ?? collections[0]?.id
  }
  set({ overlay: { type: 'export', selected: new Set(id ? [id] : []) } })
}

function CollectionsSection() {
  const data = useStore((state) => state.data)
  const loadError = useStore((state) => state.loadError)
  const filter = useStore((state) => state.filter)
  const exportable = !!data?.projects.some(
    (project) => project.collections.length || project.environments.length,
  )
  return (
    <>
      <SideActions
        exportable={exportable}
        create={(anchor) =>
          openMenu(anchor, [
            menuItem('New request', 'send', newRequest),
            menuItem('New collection', 'library', () => newCollection()),
            menuItem('New project', 'folder', () => set({ overlay: { type: 'new-project' } })),
            { separator: true },
            menuItem('Import…', 'import', () => openImport()),
          ])
        }
      />
      <div className="side-head">
        <div className="search">
          <Icon name="search" />
          <input
            className="input"
            placeholder="Filter requests"
            aria-label="Filter requests"
            value={filter}
            onChange={(event) => set({ filter: event.target.value })}
          />
        </div>
      </div>
      {data ? (
        <Tree data={data} filter={filter} />
      ) : (
        <div className="side-body">
          <div className="side-empty">
            {loadError ? 'Could not load projects.' : 'Loading projects…'}
          </div>
        </div>
      )}
    </>
  )
}

function EnvironmentsSection() {
  const data = useStore((state) => state.data)
  const activeId = useStore((state) => {
    const tab = state.tabs[state.active]
    return tab?.type === 'env' ? tab.id : undefined
  })
  const projects = data ? visibleProjects(data) : []
  const loose = data && looseProject(data)
  const groups = loose?.environments.length || !projects.length ? [...projects, loose] : projects
  return (
    <>
      <SideActions
        exportable={!!data?.projects.some((project) => project.environments.length)}
        create={() => newEnvironment()}
      />
      <div className="side-head">
        <span className="side-title">Environments</span>
      </div>
      <div className="side-body">
        {groups.map((project, index) => {
          const name = project && !project.ungrouped ? project.name : 'Not in a project'
          return (
            <section key={project?.id ?? index} aria-label={name}>
              <div className="env-heading">
                {project && !project.ungrouped && <ProjectBadge project={project} />}
                <span>{name}</span>
                <button
                  type="button"
                  className="icon-btn"
                  title="New environment"
                  aria-label={`New environment in ${name}`}
                  onClick={() => newEnvironment(project?.ungrouped ? '' : project?.id)}
                >
                  <Icon name="plus" />
                </button>
              </div>
              {project?.environments.map((environment) => (
                <div
                  key={environment.id}
                  className={`tree-row env-row ${activeId === environment.id ? 'active' : ''}`}
                  tabIndex={0}
                  role="button"
                  onClick={() => openEnvironment(environment.id)}
                  onKeyDown={activateOnKey(() => openEnvironment(environment.id))}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    openMenu(event.currentTarget, environmentMenu(environment.id))
                  }}
                >
                  <EnvDot color={environment.color} />
                  <span className="name">{environment.name}</span>
                  <SyncBadge id={environment.id} />
                  {project.activeEnvironmentId === environment.id && (
                    <span className="tag accent">Active</span>
                  )}
                  <RowButton
                    label={`Export ${environment.name}`}
                    icon="export"
                    onClick={() =>
                      set({ overlay: { type: 'export', selected: new Set([environment.id]) } })
                    }
                  />
                </div>
              ))}
              {!project?.environments.length && (
                <div className="tree-hint">No environments yet.</div>
              )}
            </section>
          )
        })}
      </div>
    </>
  )
}

function RunsSection() {
  const history = useStore((state) => state.history)
  const running = useStore((state) => state.runner?.status === 'running')
  return (
    <>
      <div className="side-head">
        <span className="side-title">Recent runs</span>
        <button
          type="button"
          className="btn small primary"
          onClick={() => openRunner(undefined, { fresh: true })}
        >
          <Icon name="plus" /> New run
        </button>
      </div>
      <div className="side-body">
        {history.map((entry) => {
          const open = () => {
            if (running) return
            set({ runner: { ...entry.runner, open: new Set() } })
            openTab({ type: 'runner', id: 'runner' })
          }
          const summary = entry.failed
            ? `${entry.failed} failed`
            : entry.runner.status === 'stopped'
              ? 'stopped'
              : 'passed'
          return (
            <div
              key={entry.id}
              className="tree-row"
              tabIndex={0}
              role="button"
              onClick={open}
              onKeyDown={activateOnKey(open)}
            >
              <Icon
                name={entry.failed ? 'error' : 'ok'}
                className={entry.failed ? 'tone-bad' : 'tone-ok'}
              />
              <span className="name">{entry.label}</span>
              <span className="tag">{summary}</span>
            </div>
          )
        })}
        {!history.length && <div className="side-empty">Finished runs appear here.</div>}
      </div>
    </>
  )
}

export function Sidebar({ width }: { width: number }) {
  const section = useStore((state) => state.section)
  const sections: [Section, string][] = [
    ['collections', 'Collections'],
    ['environments', 'Environments'],
    ['runs', 'Runs'],
  ]
  return (
    <aside id="sidebar" style={{ width }}>
      <nav id="rail" aria-label="Sections">
        {sections.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`rail-item ${section === id ? 'active' : ''}`}
            aria-current={section === id ? 'page' : undefined}
            onClick={() => {
              set({ section: id })
              if (id === 'runs') openRunner()
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      <div id="side-content">
        {section === 'collections' && <CollectionsSection />}
        {section === 'environments' && <EnvironmentsSection />}
        {section === 'runs' && <RunsSection />}
      </div>
    </aside>
  )
}
