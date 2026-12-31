import { createHash, randomUUID } from 'node:crypto'
import { chmod, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { Script } from 'node:vm'
import { detectPostmanFormat, formatPostman, withKeyOrder } from '../core/file-sync'
import type { Collection, CollectionItem, Environment, RequestItem } from '../core/model'
import {
  importCollection,
  importEnvironment,
  itemScripts,
  toPostmanCollection,
} from '../core/postman'

export type FileKind = 'collection' | 'environment'

export interface WorkspaceOptions {
  /** Collection files, or folders to search for them. */
  collections: string[]
  /** Environment files, or folders to search for them. */
  environments: string[]
}

export interface LoadedFile<T> {
  path: string
  revision: string
  value: T
}

export interface FileError {
  path: string
  error: string
}

export interface FoundItem {
  item: CollectionItem
  /** Names of the folders that contain the item. */
  folders: string[]
}

const maxFolderFiles = 2000
const skippedFolders = new Set(['node_modules'])

export const revisionOf = (content: string) =>
  createHash('sha256').update(content).digest('hex').slice(0, 16)

const samePath = (left: string, right: string) =>
  process.platform === 'win32' || process.platform === 'darwin'
    ? left.toLowerCase() === right.toLowerCase()
    : left === right

/** Gives items stable IDs from their position, such as `2.1` for the first item of the second. */
function numberItems(items: CollectionItem[], prefix = ''): void {
  items.forEach((item, index) => {
    item.id = `${prefix}${index + 1}`
    if (item.kind === 'folder') numberItems(item.items, `${item.id}.`)
  })
}

export function findItem(
  items: CollectionItem[],
  id: string,
  folders: string[] = [],
): FoundItem | undefined {
  for (const item of items) {
    if (item.id === id) return { item, folders }
    if (item.kind === 'folder') {
      const found = findItem(item.items, id, [...folders, item.name])
      if (found) return found
    }
  }
}

export function walkRequests(
  items: CollectionItem[],
  visit: (item: RequestItem, folders: string[]) => void,
  folders: string[] = [],
): void {
  for (const item of items) {
    if (item.kind === 'folder') walkRequests(item.items, visit, [...folders, item.name])
    else visit(item, folders)
  }
}

let ids = 0
const temporaryId = () => `item-${++ids}`

function parseCollection(content: string): Collection {
  const collection = importCollection(content, temporaryId)
  collection.id = 'collection'
  numberItems(collection.items)
  return collection
}

function parseEnvironment(content: string): Environment {
  return importEnvironment(content, temporaryId)
}

/** Checks that a script compiles, without running it. */
export function checkScript(script: string): { ok: true } | { ok: false; error: string } {
  try {
    // Scripts run inside a function, so `return` and `await` are allowed.
    new Script(`(async function () {\n${script}\n})`, { filename: 'script.js' })
    return { ok: true }
  } catch (error) {
    const line = error instanceof Error ? error.stack?.match(/script\.js:(\d+)/)?.[1] : undefined
    const message = errorMessage(error)
    const lines = script.split('\n').length
    if (!line) return { ok: false, error: message }
    return {
      ok: false,
      // Line 1 is the wrapper, and a line past the script is the wrapper's closing brace.
      error:
        Number(line) - 1 > lines
          ? `End of script: ${message}`
          : `Line ${Number(line) - 1}: ${message}`,
    }
  }
}

/** The Postman files an MCP client may read, run, and edit. Every call reads them from disk. */
export class Workspace {
  private readonly roots: Record<FileKind, string[]>
  private readonly writes = new Map<string, Promise<void>>()

  constructor(options: WorkspaceOptions) {
    this.roots = {
      collection: options.collections.map((path) => resolve(path)),
      environment: options.environments.map((path) => resolve(path)),
    }
  }

  collections(): Promise<{ files: LoadedFile<Collection>[]; errors: FileError[] }> {
    return this.loadAll('collection', parseCollection)
  }

  environments(): Promise<{ files: LoadedFile<Environment>[]; errors: FileError[] }> {
    return this.loadAll('environment', parseEnvironment)
  }

  /** Finds a collection by its path, file name, or name. */
  collection(reference: string): Promise<LoadedFile<Collection>> {
    return this.find('collection', reference, parseCollection)
  }

  environment(reference: string): Promise<LoadedFile<Environment>> {
    return this.find('environment', reference, parseEnvironment)
  }

  /** Replaces the post-response script of a request. */
  async setTestScript(
    reference: string,
    requestId: string,
    revision: string,
    script: string,
  ): Promise<{ path: string; revision: string; changed: boolean }> {
    const text = script.replace(/\r\n?/g, '\n')
    const check = checkScript(text)
    if (!check.ok) throw new Error(`The script has a syntax error. ${check.error}`)
    const { path } = await this.collection(reference)
    const content = await readFile(path, 'utf8')
    if (revisionOf(content) !== revision) throw staleError(path)
    const collection = parseCollection(content)
    const found = findItem(collection.items, requestId)
    if (found?.item.kind !== 'request') {
      throw new Error(`No request with ID “${requestId}” in ${basename(path)}.`)
    }
    if (itemScripts(found.item).post === text) return { path, revision, changed: false }
    found.item.scripts = { post: text }

    const original: unknown = JSON.parse(content.replace(/^\uFEFF/, ''))
    const updated = formatPostman(
      withKeyOrder(toPostmanCollection(collection), original),
      detectPostmanFormat(content),
    )
    const key =
      process.platform === 'win32' || process.platform === 'darwin' ? path.toLowerCase() : path
    const previous = this.writes.get(key)
    const write = (
      previous
        ? previous.then(
            () => undefined,
            () => undefined,
          )
        : Promise.resolve()
    ).then(() => writeIfUnchanged(path, revision, updated))
    this.writes.set(key, write)
    try {
      await write
    } finally {
      if (this.writes.get(key) === write) this.writes.delete(key)
    }
    return { path, revision: revisionOf(updated), changed: true }
  }

  private async files(kind: FileKind): Promise<string[]> {
    const found: string[] = []
    for (const root of this.roots[kind]) {
      const info = await stat(root).catch(() => undefined)
      if (info?.isDirectory()) await searchFolder(root, found)
      else found.push(root)
    }
    return found.filter(
      (path, index) => found.findIndex((other) => samePath(other, path)) === index,
    )
  }

  private async loadAll<T>(kind: FileKind, parse: (content: string) => T) {
    const files: LoadedFile<T>[] = []
    const errors: FileError[] = []
    for (const path of await this.files(kind)) {
      try {
        files.push(await load(path, parse))
      } catch (error) {
        // Folders can hold other JSON files, so only files named explicitly report errors.
        if (this.roots[kind].some((root) => samePath(root, path))) {
          errors.push({ path, error: errorMessage(error) })
        }
      }
    }
    return { files, errors }
  }

  private async find<T extends { name: string }>(
    kind: FileKind,
    reference: string,
    parse: (content: string) => T,
  ): Promise<LoadedFile<T>> {
    const paths = await this.files(kind)
    const path = paths.find((candidate) => samePath(candidate, resolve(reference)))
    if (path) return load(path, parse)
    const { files } = await this.loadAll(kind, parse)
    const matches = files.filter(
      (file) => file.value.name === reference || samePath(basename(file.path), reference),
    )
    if (matches.length === 1) return matches[0]
    if (matches.length > 1) {
      throw new Error(`More than one ${kind} matches “${reference}”. Use its path instead.`)
    }
    throw new Error(`No ${kind} “${reference}” is shared with this server.`)
  }
}

async function load<T>(path: string, parse: (content: string) => T): Promise<LoadedFile<T>> {
  const content = await readFile(path, 'utf8')
  return { path, revision: revisionOf(content), value: parse(content) }
}

async function searchFolder(folder: string, found: string[]): Promise<void> {
  const entries = await readdir(folder, { withFileTypes: true })
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (found.length >= maxFolderFiles) return
    const path = join(folder, entry.name)
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && !skippedFolders.has(entry.name)) {
        await searchFolder(path, found)
      }
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) {
      found.push(path)
    }
  }
}

async function writeIfUnchanged(path: string, revision: string, content: string): Promise<void> {
  const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`)
  let renamed = false
  try {
    const permissions = (await stat(path)).mode & 0o777
    await writeFile(temporary, content, { encoding: 'utf8', mode: permissions })
    await chmod(temporary, permissions)
    if (revisionOf(await readFile(path, 'utf8')) !== revision) throw staleError(path)
    await rename(temporary, path)
    renamed = true
  } finally {
    if (!renamed) await unlink(temporary).catch(() => undefined)
  }
}

const staleError = (path: string) =>
  new Error(
    `${basename(path)} changed since it was read. Call get_request again and reapply the edit.`,
  )

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
