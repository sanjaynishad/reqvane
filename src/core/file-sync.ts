import type { Collection, CollectionItem, Environment } from './model'

export interface PostmanFormat {
  indent: string | number
  eol: '\n' | '\r\n'
  finalNewline: boolean
  bom: boolean
}

export interface ImportCandidate {
  name: string
  content: string
  token: string
}

export type LinkedFileKind = 'collection' | 'environment'
export type FileSyncStatus = 'synced' | 'pending' | 'conflict' | 'invalid' | 'missing'

export interface SyncEvent {
  entityId: string
  status: FileSyncStatus
  content?: string
  message?: string
}

export function detectPostmanFormat(content: string): PostmanFormat {
  const bom = content.startsWith('\uFEFF')
  const text = bom ? content.slice(1) : content
  const indentation = text.match(/\n([ \t]+)"/)?.[1]
  const indent: string | number = indentation
    ? indentation.includes('\t')
      ? '\t'
      : indentation.length
    : text.includes('\n')
      ? 2
      : 0
  return {
    indent,
    eol: text.includes('\r\n') ? '\r\n' : '\n',
    finalNewline: /(?:\r?\n)$/.test(text),
    bom,
  }
}

export function formatPostman(value: unknown, format: PostmanFormat): string {
  const indent = format.indent
  const text = JSON.stringify(value, null, indent)
  const eolText = format.eol === '\n' ? text : text.replace(/\n/g, format.eol)
  return `${format.bom ? '\uFEFF' : ''}${eolText}${format.finalNewline ? format.eol : ''}`
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Orders object keys as they were in `original`, so a rewritten file keeps a small diff. */
export function withKeyOrder(value: unknown, original: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((child, index) =>
      withKeyOrder(child, Array.isArray(original) ? original[index] : undefined),
    )
  }
  if (!isObject(value)) return value
  const before = isObject(original) ? original : {}
  const keys = [
    ...Object.keys(before).filter((key) => key in value),
    ...Object.keys(value).filter((key) => !(key in before)),
  ]
  return Object.fromEntries(keys.map((key) => [key, withKeyOrder(value[key], before[key])]))
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, sorted(child)]),
    )
  }
  return value
}

export function canonicalPostman(value: unknown): string {
  return JSON.stringify(sorted(value))
}

function postmanId(item: Collection | CollectionItem | Environment): string | undefined {
  const fields = item.source?.fields
  if (!fields) return undefined
  const direct = fields.id ?? fields._postman_id
  if (typeof direct === 'string') return direct
  if ('items' in item && item.source?.fields.info && typeof item.source.fields.info === 'object') {
    const info = item.source.fields.info as Record<string, unknown>
    const id = info.id ?? info._postman_id
    if (typeof id === 'string') return id
  }
}

function reconcileItems(previous: CollectionItem[], next: CollectionItem[]): CollectionItem[] {
  const used = new Set<string>()
  return next.map((item) => {
    const externalId = postmanId(item)
    const match =
      (externalId
        ? previous.find(
            (candidate) => !used.has(candidate.id) && postmanId(candidate) === externalId,
          )
        : undefined) ??
      previous.filter(
        (candidate) =>
          !used.has(candidate.id) && candidate.kind === item.kind && candidate.name === item.name,
      )[0]
    if (match) used.add(match.id)
    if (item.kind === 'folder') {
      const oldChildren = match?.kind === 'folder' ? match.items : []
      return {
        ...item,
        id: match?.id ?? item.id,
        items: reconcileItems(oldChildren, item.items),
      }
    }
    return { ...item, id: match?.kind === 'request' ? match.id : item.id }
  })
}

export function reconcileCollection(previous: Collection, next: Collection): Collection {
  return {
    ...next,
    id: previous.id,
    items: reconcileItems(previous.items, next.items),
  }
}

export function reconcileEnvironment(previous: Environment, next: Environment): Environment {
  return {
    ...next,
    id: previous.id,
    color: previous.color,
    skipTls: previous.skipTls,
    caFile: previous.caFile,
  }
}
