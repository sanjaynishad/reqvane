import type {
  Collection,
  CollectionItem,
  Environment,
  Project,
  RequestItem,
} from '../../core/model'
import {
  importCollection,
  importEnvironment,
  itemScripts,
  sourceAuthType,
} from '../../core/postman'
import { reconcileCollection, reconcileEnvironment, type SyncEvent } from '../../core/file-sync'
import type { ImportFile } from '../../core/run'
import { createSampleState } from '../../core/sample'
import type { AppState } from '../../core/state'
import {
  environmentColor,
  explorerRoots,
  insertItem,
  locate,
  locateRequest,
  looseProject,
  newId,
  orderedProjects,
  projectName,
  removeNode,
  requestsIn,
  updateEnvironment,
  updateNode,
  updateProject,
  visibleProjects,
} from '../lib/tree'
import { commit, get, set, toast, type Overlay, type ParsedImport, type Tab } from '../store'
import { openRunner } from './run'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function contextProject(): Project | undefined {
  const { data, tabs, active } = get()
  if (!data) return
  const tab = tabs[active]
  if (tab?.type === 'request' || tab?.type === 'env') {
    const found = locate(data, tab.id)
    if (found) return found.project
  }

  return data.projects.find((project) => project.id === data.activeProjectId)
}

/** The environment picker follows the project of whatever is on screen. */
function followTab(tab: Tab | undefined): void {
  const data = get().data
  if (!data || (tab?.type !== 'request' && tab?.type !== 'env')) return
  const projectId = locate(data, tab.id)?.project.id
  if (projectId && projectId !== data.activeProjectId) {
    commit((current) => ({ ...current, activeProjectId: projectId }))
  }
}

export function openTab(tab: Tab): void {
  const { tabs } = get()
  const index = tabs.findIndex((item) => item.type === tab.type && item.id === tab.id)
  if (index >= 0) set({ active: index })
  else set({ tabs: [...tabs, tab], active: tabs.length })
  followTab(tab)
}

export function activateTab(index: number): void {
  set({ active: index })
  followTab(get().tabs[index])
}

export function openRequest(id: string): void {
  openTab({ type: 'request', id })
}

export function openEnvironment(id: string): void {
  set({ section: 'environments', overlay: undefined })
  openTab({ type: 'env', id })
}

export function closeTab(index: number): void {
  const { tabs, active, data } = get()
  const closed = tabs[index]
  const next = tabs.filter((_, position) => position !== index)
  set({
    tabs: next,
    active: Math.max(0, index < active || active >= next.length ? active - 1 : active),
  })
  followTab(next[get().active])
  const draft = data?.drafts?.find((item) => item.request.id === closed.id)
  if (!draft) return
  const { request, scripts, checks, name } = draft.request
  const { body, auth } = request
  const hasContent =
    name !== 'Untitled request' ||
    (request.method ?? 'GET') !== 'GET' ||
    Boolean(request.url?.trim()) ||
    Boolean(request.headers?.length) ||
    Boolean(request.params?.length) ||
    (auth !== undefined && auth.type !== 'none') ||
    (body !== undefined && body.mode !== 'none') ||
    Boolean(scripts?.pre || scripts?.post) ||
    Boolean(checks?.length)
  if (!hasContent) {
    commit((current) => ({
      ...current,
      drafts: current.drafts?.filter((item) => item.request.id !== closed.id),
    }))
  } else {
    toast('Draft kept', 'ok', { label: 'Reopen', run: () => openTab(closed) })
  }
}

/** Drops tabs whose item was deleted. */
export function pruneTabs(): void {
  const { tabs, active, data } = get()
  if (!data) return
  const next = tabs.filter(
    (tab) => (tab.type !== 'request' && tab.type !== 'env') || locate(data, tab.id),
  )
  if (next.length === tabs.length) return
  const current = tabs[active]
  const index = next.indexOf(current)
  set({
    tabs: next,
    active: index >= 0 ? index : Math.max(0, Math.min(active, next.length - 1)),
  })
}

/** Adds the hidden container for work that isn't in a project, if needed. */
function withLoose(data: AppState): { data: AppState; project: Project } {
  const existing = looseProject(data)
  if (existing) return { data, project: existing }
  const project: Project = {
    id: newId(),
    name: 'Not in a project',
    ungrouped: true,
    collections: [],
    environments: [],
  }
  return { data: { ...data, projects: [...data.projects, project] }, project }
}

/** `undefined` means "not in a project". */
function targetProject(projectId: string | undefined): string {
  const data = get().data!
  if (projectId && data.projects.some((project) => project.id === projectId)) return projectId
  const result = withLoose(data)
  if (result.data !== data) commit(() => result.data)
  return result.project.id
}

export function expand(...ids: string[]): void {
  const collapsed = new Set(get().collapsed)
  ids.forEach((id) => collapsed.delete(id))
  set({ collapsed })
}

export function toggleCollapsed(id: string): void {
  const collapsed = new Set(get().collapsed)
  if (!collapsed.delete(id)) collapsed.add(id)
  set({ collapsed })
}

export function newRequest(): void {
  if (!get().data) return
  const projectId = targetProject(contextProject()?.id)
  const request: RequestItem = {
    id: newId(),
    kind: 'request',
    name: 'Untitled request',
    request: { method: 'GET', url: '', auth: { type: 'none' }, headers: [] },
  }
  commit((data) => ({ ...data, drafts: [...(data.drafts ?? []), { projectId, request }] }))
  openTab({ type: 'request', id: request.id })
}

export function newCollection(projectId = contextProject()?.id): void {
  const id = targetProject(projectId)
  const collection = { id: newId(), name: 'New collection', items: [] }
  commit((data) =>
    updateProject(data, id, (project) => ({
      ...project,
      collections: [...project.collections, collection],
    })),
  )
  expand(id, collection.id)
  set({ section: 'collections', overlay: { type: 'rename', id: collection.id } })
}

const projectNamed = (data: AppState, name: string) =>
  visibleProjects(data).find((project) => project.name.toLowerCase() === name.toLowerCase())

export function createProject(name: string): string {
  const existing = projectNamed(get().data!, name)
  const id = existing?.id ?? newId()
  if (!existing) {
    commit((data) => ({
      ...data,
      projects: [...data.projects, { id, name, collections: [], environments: [] }],
    }))
  }
  expand(id)
  return id
}

export function newEnvironment(projectId = contextProject()?.id): void {
  const id = targetProject(projectId)
  const environment = { id: newId(), name: 'New environment', variables: [] }
  commit((data) =>
    updateProject(data, id, (project) => ({
      ...project,
      environments: [...project.environments, environment],
    })),
  )
  openEnvironment(environment.id)
}

export function addRequest(parentId: string): void {
  const request: RequestItem = {
    id: newId(),
    kind: 'request',
    name: 'New request',
    request: { method: 'GET', url: '{{baseUrl}}/' },
  }
  commit((data) => insertItem(data, parentId, request))
  expand(parentId)
  openRequest(request.id)
}

export function duplicate(id: string): void {
  const found = locateRequest(get().data, id)
  if (!found?.collection) return
  const parent = found.parents.at(-1) ?? found.collection
  const copy: CollectionItem = {
    ...structuredClone(found.node),
    id: newId(),
    name: `${found.node.name} copy`,
  }
  const index = parent.items.findIndex((item) => item.id === id)
  commit((data) => insertItem(data, parent.id, copy, index + 1))
}

export function deleteNode(id: string): void {
  deleteNodes([id])
}

export function deleteNodes(ids: string[]): void {
  let { data } = get()
  const roots = explorerRoots(data, ids)
  if (!data || !roots.length) {
    toast('The selected items are no longer available to delete.', 'bad')
    return
  }
  const restores: ((current: AppState) => AppState)[] = []
  for (const { node } of roots) {
    const removal = removeNode(data, node.id)
    if (!removal) {
      toast(`Could not delete “${node.name}”. Nothing was deleted.`, 'bad')
      return
    }
    data = removal.data
    restores.push(removal.restore)
  }
  const next = data
  commit(() => next)
  pruneTabs()
  const { syncStatuses } = get()
  set({
    syncStatuses: Object.fromEntries(
      Object.entries(syncStatuses).filter(([id]) => locate(next, id)),
    ),
  })
  const first = roots[0]
  const summary =
    roots.length > 1
      ? `${roots.length} items`
      : `“${first.node.name}”${first.kind === 'project' ? ' and everything in it' : ''}`
  restores.reverse()
  toast(`Deleted ${summary}`, 'ok', {
    label: 'Undo',
    run: () => commit((current) => restores.reduce((state, restore) => restore(state), current)),
  })
}

export function rename(id: string, name: string): void {
  const found = locate(get().data, id)
  if (!found || !name.trim()) return
  if (found.kind === 'project') {
    commit((data) => updateProject(data, id, (project) => ({ ...project, name: name.trim() })))
  } else if (found.kind === 'environment') {
    commit((data) =>
      updateEnvironment(data, id, (environment) => ({ ...environment, name: name.trim() })),
    )
  } else {
    commit((data) => updateNode(data, id, (node) => ({ ...node, name: name.trim() })))
  }
}

/** An omitted destination moves the collections out of their projects. */
export function moveCollections(ids: string[], destination?: string | { newName: string }): void {
  const { data } = get()
  if (!data) {
    toast('Wait for Reqvane to finish loading before moving collections.', 'bad')
    return
  }
  const selected = new Set(ids)
  const entries = orderedProjects(data).flatMap((project) =>
    project.collections.flatMap((collection, index) =>
      selected.has(collection.id) ? [{ collection, index, from: project.id }] : [],
    ),
  )
  if (!entries.length || entries.length !== selected.size) {
    toast('The selected collections are no longer available to move.', 'bad')
    return
  }
  let next = data
  let target: Project
  if (typeof destination === 'string') {
    const existing = data.projects.find((project) => project.id === destination)
    if (!existing) {
      toast('The destination project is no longer available.', 'bad')
      return
    }
    target = existing
  } else if (destination) {
    const name = destination.newName.trim() || 'New project'
    const existing = projectNamed(data, name)
    target = existing ?? { id: newId(), name, collections: [], environments: [] }
    if (!existing) next = { ...data, projects: [...data.projects, target] }
  } else {
    const loose = withLoose(data)
    next = loose.data
    target = loose.project
  }
  const moving = entries.filter((entry) => entry.from !== target.id)
  if (!moving.length) {
    expand(target.id)
    return
  }
  const movedIds = new Set(moving.map(({ collection }) => collection.id))
  const sources = new Set(moving.map(({ from }) => from))
  commit(() => ({
    ...next,
    projects: next.projects.map((project) =>
      project.id === target.id
        ? {
            ...project,
            collections: [...project.collections, ...moving.map((entry) => entry.collection)],
          }
        : sources.has(project.id)
          ? {
              ...project,
              collections: project.collections.filter((item) => !movedIds.has(item.id)),
            }
          : project,
    ),
  }))
  expand(target.id)
  const summary = moving.length === 1 ? moving[0].collection.name : `${moving.length} collections`
  toast(
    target.ungrouped ? `Moved ${summary} to no project` : `Moved ${summary} to ${target.name}`,
    'ok',
    {
      label: 'Undo',
      run: () => {
        const current = get().data
        const inTarget = current?.projects.find((project) => project.id === target.id)
        const byId = new Map(inTarget?.collections.map((collection) => [collection.id, collection]))
        if (
          !current ||
          moving.some(
            ({ from, collection }) =>
              !byId.has(collection.id) || !current.projects.some((project) => project.id === from),
          )
        ) {
          toast('Could not undo the move because the collections or projects changed.', 'bad')
          return
        }
        commit(() => ({
          ...current,
          projects: current.projects.map((project) => {
            if (project.id === target.id) {
              return {
                ...project,
                collections: project.collections.filter((item) => !movedIds.has(item.id)),
              }
            }
            const returning = moving.filter(({ from }) => from === project.id)
            if (!returning.length) return project
            const collections = [...project.collections]
            for (const entry of returning)
              collections.splice(entry.index, 0, byId.get(entry.collection.id)!)
            return { ...project, collections }
          }),
        }))
      },
    },
  )
}

export function moveEnvironment(environmentId: string, projectId: string | undefined): void {
  const found = locate(get().data, environmentId)
  if (found?.kind !== 'environment') return
  const to = targetProject(projectId)
  if (found.project.id === to) return
  commit((data) => {
    const removed = updateProject(data, found.project.id, (project) => ({
      ...project,
      environments: project.environments.filter((item) => item.id !== environmentId),
    }))
    return {
      ...updateProject(removed, to, (project) => ({
        ...project,
        environments: [...project.environments, found.node],
      })),
      activeProjectId: to,
    }
  })
}

export function deleteEnvironment(environmentId: string): void {
  const found = locate(get().data, environmentId)
  if (found?.kind !== 'environment') return
  const { project, node } = found
  const index = project.environments.indexOf(node)
  const wasActive = project.activeEnvironmentId === environmentId
  commit((data) =>
    updateProject(data, project.id, (current) => ({
      ...current,
      environments: current.environments.filter((item) => item.id !== environmentId),
    })),
  )
  pruneTabs()
  toast(`Deleted “${node.name}”`, 'ok', {
    label: 'Undo',
    run: () =>
      commit((data) =>
        updateProject(data, project.id, (current) => {
          const environments = [...current.environments]
          environments.splice(index, 0, node)
          return {
            ...current,
            environments,
            activeEnvironmentId: wasActive ? node.id : current.activeEnvironmentId,
          }
        }),
      ),
  })
}

export function removeProject(projectId: string, { keep }: { keep: boolean }): void {
  if (!keep) {
    deleteNode(projectId)
    return
  }
  const data = get().data
  const index = data?.projects.findIndex((project) => project.id === projectId) ?? -1
  if (!data || index < 0) return
  const project = data.projects[index]
  const looseId = targetProject(undefined)
  commit((current) => {
    const removed = {
      ...current,
      projects: current.projects.filter((item) => item.id !== projectId),
    }
    return updateProject(removed, looseId, (loose) => ({
      ...loose,
      collections: [...loose.collections, ...project.collections],
      environments: [...loose.environments, ...project.environments],
    }))
  })
  pruneTabs()
  const moved = new Set([...project.collections, ...project.environments].map((item) => item.id))
  toast(`Removed project “${project.name}”`, 'ok', {
    label: 'Undo',
    run: () => {
      const current = get().data
      const loose = current?.projects.find((item) => item.id === looseId)
      const collections = new Map(loose?.collections.map((item) => [item.id, item]))
      const environments = new Map(loose?.environments.map((item) => [item.id, item]))
      if (
        !current ||
        !loose ||
        current.projects.some((item) => item.id === project.id) ||
        project.collections.some((item) => !collections.has(item.id)) ||
        project.environments.some((item) => !environments.has(item.id))
      ) {
        toast('Could not undo the move because the collections or projects changed.', 'bad')
        return
      }
      const restored = {
        ...project,
        collections: project.collections.map((item) => collections.get(item.id)!),
        environments: project.environments.map((item) => environments.get(item.id)!),
      }
      commit((data) => {
        const projects = data.projects.map((item) =>
          item.id === looseId
            ? {
                ...item,
                collections: item.collections.filter((entry) => !moved.has(entry.id)),
                environments: item.environments.filter((entry) => !moved.has(entry.id)),
              }
            : item,
        )
        projects.splice(index, 0, restored)
        return { ...data, projects }
      })
    },
  })
}

export function setEnvironment(projectId: string, environmentId: string | undefined): void {
  commit((data) =>
    updateProject(data, projectId, (project) => ({
      ...project,
      activeEnvironmentId: environmentId,
    })),
  )
}

export function saveDraft(draftId: string, name: string, targetId: string): void {
  const data = get().data
  const draft = data?.drafts?.find((item) => item.request.id === draftId)
  if (!data || !draft) return
  const request = { ...draft.request, name: name.trim() || draft.request.name }
  let parentId = targetId
  const found = locate(data, targetId)
  if (found?.kind !== 'collection' && found?.kind !== 'folder') {
    parentId = newId()
    const projectId = targetProject(draft.projectId)
    commit((current) =>
      updateProject(current, projectId, (project) => ({
        ...project,
        collections: [...project.collections, { id: parentId, name: 'New collection', items: [] }],
      })),
    )
  }
  commit((current) => {
    const withoutDraft = {
      ...current,
      drafts: current.drafts?.filter((item) => item.request.id !== draftId),
    }
    return insertItem(withoutDraft, parentId, request)
  })
  const saved = locate(get().data, parentId)
  if (saved) expand(saved.project.id, parentId)
  followTab(get().tabs[get().active])
  toast(`Saved to ${saved?.node.name ?? 'collection'}`)
}

const editableAuth = new Set(['noauth', 'bearer', 'basic', 'apikey'])

function parseJson(file: ImportFile): Record<string, unknown> {
  let input: unknown
  try {
    input = JSON.parse(file.content.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error(`“${file.name}” isn't valid JSON.`)
  }
  return typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
}

function describeImport(file: ImportFile): ParsedImport {
  const input = parseJson(file)
  if ('info' in input && 'item' in input) {
    const collection = importCollection(input)
    const requests = requestsIn(collection.items)
    let folders = 0
    const holders: (CollectionItem | typeof collection)[] = [collection]
    const walk = (items: CollectionItem[]) =>
      items.forEach((item) => {
        holders.push(item)
        if (item.kind === 'folder') {
          folders++
          walk(item.items)
        }
      })
    walk(collection.items)
    const scripts = holders.some((item) => {
      const { pre, post } = itemScripts(item as RequestItem)
      return pre || post
    })
    const usesFiles = (item: RequestItem) => {
      const body = item.request.body
      if (body?.mode === 'formdata') return body.fields.some((field) => field.file)
      return JSON.stringify(item.source?.fields.request ?? null).includes('"src"')
    }
    const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
    return {
      file: file.name,
      kind: 'collection',
      content: file.content,
      name: collection.name,
      summary: `Collection · ${plural(requests.length, 'request')} · ${plural(folders, 'folder')}`,
      flags: {
        scripts: scripts ? 1 : 0,
        auth: requests.filter((item) => {
          const type = sourceAuthType(item, true)
          return type !== undefined && !editableAuth.has(type)
        }).length,
        uploads: requests.filter(usesFiles).length,
      },
    }
  }
  if ('name' in input && 'values' in input) {
    const environment = importEnvironment(input)
    return {
      file: file.name,
      kind: 'environment',
      content: file.content,
      name: environment.name,
      summary: `Environment · ${environment.variables.length} variables`,
      flags: { scripts: 0, auth: 0, uploads: 0 },
    }
  }
  throw new Error(`“${file.name}” isn't a Postman collection or environment file.`)
}

export function openImport(files: ImportFile[] = [], projectId?: string): void {
  const current = get().overlay
  const overlay: Extract<Overlay, { type: 'import' }> =
    current?.type === 'import'
      ? { ...current }
      : { type: 'import', files: [], project: projectId ?? '', newName: '', keepInSync: true }
  overlay.error = undefined
  const parsed = [...overlay.files]
  for (const file of files) {
    try {
      parsed.push({ ...describeImport(file), token: file.token })
    } catch (error) {
      overlay.error = error instanceof Error ? error.message : String(error)
    }
  }
  overlay.files = parsed
  set({ overlay })
}

export async function chooseImportFiles(): Promise<void> {
  try {
    const files = await window.reqvane.chooseImportFiles()
    if (files?.length) openImport(files)
  } catch (error) {
    toast(`Could not read the files: ${error instanceof Error ? error.message : error}`, 'bad')
  }
}

export function confirmImport(): void {
  const overlay = get().overlay
  if (overlay?.type !== 'import' || !overlay.files.length) return
  const projectId =
    overlay.project === '__new'
      ? createProject(overlay.newName.trim() || 'New project')
      : targetProject(overlay.project || undefined)
  const collections: Collection[] = []
  const environments: Environment[] = []
  for (const file of overlay.files) {
    if (file.kind === 'collection') collections.push(importCollection(file.content))
    else {
      const environment = importEnvironment(file.content)
      environments.push({ ...environment, color: environmentColor(environment.name) })
    }
  }
  commit((data) => ({
    ...updateProject(data, projectId, (project) => ({
      ...project,
      collections: [...project.collections, ...collections],
      environments: [...project.environments, ...environments],
      // Never switch to a Production environment on its own.
      activeEnvironmentId:
        project.activeEnvironmentId ?? environments.find((item) => item.color !== 'red')?.id,
    })),
    activeProjectId: projectId,
  }))
  if (overlay.keepInSync) {
    let collectionIndex = 0
    let environmentIndex = 0
    const registrations = overlay.files.flatMap((file) => {
      const entityId =
        file.kind === 'collection'
          ? collections[collectionIndex++]?.id
          : environments[environmentIndex++]?.id
      return file.token && entityId ? [{ token: file.token, entityId, kind: file.kind }] : []
    })
    if (registrations.length) {
      void window.reqvane
        .linkImportedFiles(registrations)
        .then(() =>
          set({
            syncStatuses: {
              ...get().syncStatuses,
              ...Object.fromEntries(registrations.map(({ entityId }) => [entityId, 'synced'])),
            },
          }),
        )
        .catch((error: unknown) => toast(`Could not link imported files: ${message(error)}`, 'bad'))
    }
  }
  expand(projectId)
  // Several at once stay collapsed, so the sidebar remains scannable.
  if (collections.length > 1) {
    set({ collapsed: new Set([...get().collapsed, ...collections.map((item) => item.id)]) })
  }
  set({ overlay: undefined, section: 'collections' })
  const first = collections[0]
  const count = overlay.files.length
  toast(
    `Imported ${count} file${count === 1 ? '' : 's'}`,
    'ok',
    first && {
      label: 'Run it',
      run: () => openRunner(requestsIn(first.items).map((item) => item.id)),
    },
  )
}

export function applySyncedFile(event: SyncEvent): void {
  if (!event.content || event.status !== 'synced') return
  const data = get().data
  if (!data) return
  try {
    const input: unknown = JSON.parse(event.content.replace(/^\uFEFF/, ''))
    const found = locate(data, event.entityId)
    if (found?.kind === 'collection') {
      const imported = importCollection(input)
      const next = reconcileCollection(found.node, imported)
      commit((current) => updateNode<Collection>(current, event.entityId, () => next))
      pruneTabs()
    } else if (found?.kind === 'environment') {
      const imported = importEnvironment(input)
      const next = reconcileEnvironment(found.node, imported)
      commit((current) => updateEnvironment(current, event.entityId, () => next))
    }
  } catch (error) {
    toast(`Could not apply a change from disk: ${message(error)}`, 'bad')
  }
}

export async function resolveLinkedFile(entityId: string, choice: 'mine' | 'disk'): Promise<void> {
  const data = get().data
  if (!data) return
  try {
    const event = await window.reqvane.resolveFileSync(entityId, choice, data)
    set({ syncStatuses: { ...get().syncStatuses, [entityId]: event.status } })
    if (choice === 'disk') applySyncedFile(event)
    else toast('Your changes were written to the linked file.')
  } catch (error) {
    toast(`Could not resolve the linked file: ${message(error)}`, 'bad')
  }
}

export async function locateLinkedFile(entityId: string): Promise<void> {
  try {
    const event = await window.reqvane.relocateLinkedFile(entityId)
    if (!event) return
    set({ syncStatuses: { ...get().syncStatuses, [entityId]: event.status } })
    if (event.status === 'synced') applySyncedFile(event)
  } catch (error) {
    toast(`Could not locate the linked file: ${message(error)}`, 'bad')
  }
}

export async function unlinkLinkedFile(entityId: string): Promise<void> {
  try {
    await window.reqvane.unlinkFile(entityId)
    const syncStatuses = { ...get().syncStatuses }
    delete syncStatuses[entityId]
    set({ syncStatuses })
    toast('File link removed. The file was left unchanged.')
  } catch (error) {
    toast(`Could not unlink the file: ${message(error)}`, 'bad')
  }
}

export async function revealLinkedFile(entityId: string): Promise<void> {
  try {
    await window.reqvane.revealLinkedFile(entityId)
  } catch (error) {
    toast(`Could not reveal the linked file: ${message(error)}`, 'bad')
  }
}

export function loadSample(): void {
  const data = get().data
  if (!data) return
  let project = orderedProjects(data).find((item) =>
    item.collections.some((collection) => collection.sample),
  )
  if (!project) {
    const sample = createSampleState()
    commit((current) => ({
      ...current,
      projects: [...current.projects, ...sample.projects],
      activeProjectId: sample.activeProjectId,
    }))
    project = sample.projects[0]
    toast('Sample collection and environments added')
  }
  expand(project.id, ...project.collections.map((item) => item.id))
  const first = project.collections.flatMap((item) => requestsIn(item.items))[0]
  if (first) openRequest(first.id)
  set({ section: 'collections' })
}

/** The label used where a project is shown next to an item. */
export function environmentLabel(projectId: string): string {
  const data = get().data
  return projectName(data?.projects.find((project) => project.id === projectId))
}
