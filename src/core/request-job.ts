import type { RunJob } from './run'
import type {
  Collection,
  CollectionItem,
  Environment,
  Folder,
  IdFactory,
  RequestItem,
} from './model'

export type RequestDraft = Omit<RequestItem, 'id' | 'kind'>

function findFolder(items: CollectionItem[], id: string): Folder | undefined {
  for (const item of items) {
    if (item.kind !== 'folder') continue
    if (item.id === id) return item
    const child = findFolder(item.items, id)
    if (child) return child
  }
  return undefined
}

/** A copy of the collection holding only the chosen requests and the folders around them. */
export function selectRequests(collection: Collection, ids: Set<string>): Collection {
  const prune = (items: CollectionItem[]): CollectionItem[] =>
    items.flatMap((item): CollectionItem[] => {
      if (item.kind === 'request') return ids.has(item.id) ? [item] : []
      const children = prune(item.items)
      return children.length ? [{ ...item, items: children }] : []
    })
  return { ...collection, items: prune(collection.items) }
}

/** Creates a run job for an unsaved request while retaining its collection ancestors. */
export function createDraftRunJob(
  collection: Collection,
  draft: RequestDraft,
  options: { parentId?: string; environment?: Environment } = {},
  createId: IdFactory = () => globalThis.crypto.randomUUID(),
): RunJob {
  const draftItem: RequestItem = { ...draft, id: createId(), kind: 'request' }
  const copy = structuredClone(collection)
  const parent = options.parentId === undefined ? copy : findFolder(copy.items, options.parentId)
  if (!parent) throw new Error(`Collection folder not found: ${options.parentId}`)
  parent.items.push(draftItem)
  return {
    collection: copy,
    environment: options.environment,
    itemId: draftItem.id,
  }
}
