import type {
  Collection,
  CollectionItem,
  Environment,
  EnvironmentColor,
  Folder,
  Project,
  RequestAuth,
  RequestItem,
} from '../../core/model'
import { itemScripts, sourceAuth } from '../../core/postman'
import { unresolvedVariables } from '../../core/request-variables'
import type { AppState } from '../../core/state'

export type Located =
  | { kind: 'project'; node: Project; project: Project }
  | { kind: 'collection'; node: Collection; project: Project; collection: Collection }
  | { kind: 'folder'; node: Folder; project: Project; collection: Collection; parents: Folder[] }
  | {
      kind: 'request'
      node: RequestItem
      project: Project
      collection?: Collection
      parents: Folder[]
      draft?: boolean
    }
  | { kind: 'environment'; node: Environment; project: Project }

export type LocatedRequest = Extract<Located, { kind: 'request' }>

export const newId = () => crypto.randomUUID()

export function requestsIn(items: CollectionItem[]): RequestItem[] {
  return items.flatMap((item) => (item.kind === 'request' ? [item] : requestsIn(item.items)))
}

export const visibleProjects = (data: AppState) =>
  data.projects.filter((project) => !project.ungrouped)

export const looseProject = (data: AppState) => data.projects.find((project) => project.ungrouped)

/** Projects in sidebar order, with the ungrouped container last. */
export function orderedProjects(data: AppState): Project[] {
  const loose = looseProject(data)
  return loose ? [...visibleProjects(data), loose] : visibleProjects(data)
}

export const projectName = (project: Project | undefined) =>
  !project || project.ungrouped ? 'Not in a project' : project.name

export const requestsInProject = (project: Project) =>
  project.collections.flatMap((collection) => requestsIn(collection.items))

export const activeEnvironment = (project: Project | undefined) =>
  project?.environments.find((environment) => environment.id === project.activeEnvironmentId)

function findIn(
  items: CollectionItem[],
  id: string,
  parents: Folder[],
): { node: CollectionItem; parents: Folder[] } | undefined {
  for (const item of items) {
    if (item.id === id) return { node: item, parents }
    if (item.kind === 'folder') {
      const found = findIn(item.items, id, [...parents, item])
      if (found) return found
    }
  }
}

const noProject: Project = {
  id: '',
  name: '',
  collections: [],
  environments: [],
  ungrouped: true,
}

export function locate(data: AppState | undefined, id: string | undefined): Located | undefined {
  if (!data || !id) return
  const draft = data.drafts?.find((item) => item.request.id === id)
  if (draft) {
    const project = data.projects.find((item) => item.id === draft.projectId)
    return {
      kind: 'request',
      node: draft.request,
      project: project ?? looseProject(data) ?? noProject,
      parents: [],
      draft: true,
    }
  }
  for (const project of data.projects) {
    if (project.id === id) return { kind: 'project', node: project, project }
    const environment = project.environments.find((item) => item.id === id)
    if (environment) return { kind: 'environment', node: environment, project }
    for (const collection of project.collections) {
      if (collection.id === id) {
        return { kind: 'collection', node: collection, project, collection }
      }
      const found = findIn(collection.items, id, [])
      if (!found) continue
      return found.node.kind === 'request'
        ? { kind: 'request', node: found.node, project, collection, parents: found.parents }
        : { kind: 'folder', node: found.node, project, collection, parents: found.parents }
    }
  }
}

export function locateRequest(
  data: AppState | undefined,
  id: string | undefined,
): LocatedRequest | undefined {
  const found = locate(data, id)
  return found?.kind === 'request' ? found : undefined
}

/** Selected descendants are already included when their parent is selected. */
export function explorerRoots(data: AppState | undefined, ids: Iterable<string>) {
  const selected = new Set(ids)
  return [...selected].flatMap((id): Exclude<Located, { kind: 'environment' }>[] => {
    const found = locate(data, id)
    if (!found || found.kind === 'environment') return []
    if (found.kind === 'project') return found.project.ungrouped ? [] : [found]
    if (selected.has(found.project.id)) return []
    if (found.kind === 'collection') return [found]
    if (
      !found.collection ||
      selected.has(found.collection.id) ||
      found.parents.some((parent) => selected.has(parent.id))
    ) {
      return []
    }
    return [found]
  })
}

export const updateProject = (
  data: AppState,
  id: string,
  change: (project: Project) => Project,
): AppState => ({
  ...data,
  projects: data.projects.map((project) => (project.id === id ? change(project) : project)),
})

export const updateEnvironment = (
  data: AppState,
  id: string,
  change: (environment: Environment) => Environment,
): AppState => ({
  ...data,
  projects: data.projects.map((project) =>
    project.environments.some((environment) => environment.id === id)
      ? {
          ...project,
          environments: project.environments.map((environment) =>
            environment.id === id ? change(environment) : environment,
          ),
        }
      : project,
  ),
})

type Node = Collection | CollectionItem

function mapItems(
  items: CollectionItem[],
  id: string,
  change: (item: CollectionItem) => CollectionItem,
): CollectionItem[] {
  let changed = false
  const next = items.map((item) => {
    if (item.id === id) {
      changed = true
      return change(item)
    }
    if (item.kind !== 'folder') return item
    const children = mapItems(item.items, id, change)
    if (children === item.items) return item
    changed = true
    return { ...item, items: children }
  })
  return changed ? next : items
}

/** Changes a collection, folder, request, or draft, keeping everything else identical. */
export function updateNode<T extends Node>(
  data: AppState,
  id: string,
  change: (node: T) => T,
): AppState {
  const apply = change as unknown as (node: Node) => Node
  if (data.drafts?.some((draft) => draft.request.id === id)) {
    return {
      ...data,
      drafts: data.drafts.map((draft) =>
        draft.request.id === id
          ? { ...draft, request: apply(draft.request) as RequestItem }
          : draft,
      ),
    }
  }
  return {
    ...data,
    projects: data.projects.map((project) => {
      let changed = false
      const collections = project.collections.map((collection) => {
        if (collection.id === id) {
          changed = true
          return apply(collection) as Collection
        }
        const items = mapItems(
          collection.items,
          id,
          apply as (item: CollectionItem) => CollectionItem,
        )
        if (items === collection.items) return collection
        changed = true
        return { ...collection, items }
      })
      return changed ? { ...project, collections } : project
    }),
  }
}

/** Adds an item to a collection or folder, at `index` when given. */
export function insertItem(
  data: AppState,
  parentId: string,
  item: CollectionItem,
  index?: number,
): AppState {
  return updateNode<Collection>(data, parentId, (parent) => {
    const items = [...parent.items]
    items.splice(index ?? items.length, 0, item)
    return { ...parent, items }
  })
}

/** Removes an Explorer node and returns how to put it back. */
export function removeNode(
  data: AppState,
  id: string,
): { data: AppState; restore: (current: AppState) => AppState } | undefined {
  const found = locate(data, id)
  if (!found || found.kind === 'environment') return
  if (found.kind === 'project') {
    const project = found.project
    if (project.ungrouped) return
    const index = data.projects.indexOf(project)
    return {
      data: { ...data, projects: data.projects.filter((item) => item.id !== id) },
      restore: (current) => {
        const projects = [...current.projects]
        projects.splice(index, 0, project)
        return { ...current, projects }
      },
    }
  }
  if (found.kind === 'collection') {
    const index = found.project.collections.findIndex((item) => item.id === id)
    const projectId = found.project.id
    return {
      data: updateProject(data, projectId, (project) => ({
        ...project,
        collections: project.collections.filter((item) => item.id !== id),
      })),
      restore: (current) =>
        updateProject(current, projectId, (project) => {
          const collections = [...project.collections]
          collections.splice(index, 0, found.node)
          return { ...project, collections }
        }),
    }
  }
  if (!found.collection) return
  const parent = found.parents.at(-1) ?? found.collection
  const index = parent.items.findIndex((item) => item.id === id)
  return {
    data: updateNode<Collection>(data, parent.id, (holder) => ({
      ...holder,
      items: holder.items.filter((item) => item.id !== id),
    })),
    restore: (current) => insertItem(current, parent.id, found.node, index),
  }
}

/** The auth a request inherits from its folders or collection. */
export function inheritedAuth(
  collection: Collection | undefined,
  parents: Folder[],
): { auth?: RequestAuth; from?: Collection | Folder } {
  for (const holder of [...parents].reverse()) {
    const auth = sourceAuth(holder)
    if (auth) return { auth, from: holder }
  }
  return { auth: collection && sourceAuth(collection), from: collection }
}

export function effectiveAuth(found: LocatedRequest) {
  const auth = found.node.request.auth
  return !auth || auth.type === 'inherit'
    ? inheritedAuth(found.collection, found.parents).auth
    : auth
}

/** Missing `{{names}}` for a request, given the environment it would run with. */
export function missingVariables(
  found: LocatedRequest,
  environment: Environment | undefined,
): string[] {
  const holders = [found.collection, ...found.parents, found.node].filter((item) => !!item)
  return unresolvedVariables(found.node.request, effectiveAuth(found), {
    environment,
    collection: found.collection,
    scripts: holders.map((holder) => itemScripts(holder).pre),
  })
}

export function environmentColor(name: string): EnvironmentColor | undefined {
  if (/prod|live/i.test(name) && !/non-?prod|pre-?prod/i.test(name)) return 'red'
  if (/stag|test|qa|ppe|pre-?prod|non-?prod|int\b|uat/i.test(name)) return 'amber'
  if (/dev|local/i.test(name)) return 'green'
  return undefined
}
