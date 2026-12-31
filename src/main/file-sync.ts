import { createHash, randomUUID } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { chmod, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Collection, Environment } from '../core/model'
import {
  canonicalPostman,
  detectPostmanFormat,
  formatPostman,
  type FileSyncStatus,
  type ImportCandidate,
  type LinkedFileKind,
  type PostmanFormat,
  type SyncEvent,
} from '../core/file-sync'
import { exportPostman, importCollection, importEnvironment } from '../core/postman'
import type { AppState } from '../core/state'
import { parseAppState } from '../core/state'

interface Link {
  entityId: string
  path: string
  kind: LinkedFileKind
  hash: string
  baseline: string
  localEdit?: string
  format: PostmanFormat
  status: FileSyncStatus
}

interface PendingImport {
  path: string
  hash: string
}

const hash = (content: string) => createHash('sha256').update(content).digest('hex')

function parseEntity(content: string, kind: LinkedFileKind): Collection | Environment {
  const parsed: unknown = JSON.parse(content.replace(/^\uFEFF/, ''))
  return kind === 'collection' ? importCollection(parsed) : importEnvironment(parsed)
}

function toPostman(entity: Collection | Environment): unknown {
  return JSON.parse(exportPostman(entity, true))
}

function entityInState(
  state: AppState,
  entityId: string,
  kind: LinkedFileKind,
): Collection | Environment | undefined {
  for (const project of state.projects) {
    if (kind === 'collection') {
      const collection = project.collections.find((item) => item.id === entityId)
      if (collection) return collection
    } else {
      const environment = project.environments.find((item) => item.id === entityId)
      if (environment) return environment
    }
  }
}

export class FileSyncService {
  private readonly links = new Map<string, Link>()
  private readonly candidates = new Map<string, PendingImport>()
  private readonly watchers = new Map<string, FSWatcher>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly writeQueues = new Map<string, Promise<void>>()
  private readonly activeWrites = new Set<Promise<void>>()
  /** Baselines replaced by disk changes that the renderer has not echoed back yet. */
  private readonly superseded = new Map<string, Set<string>>()
  private state?: AppState
  private persistQueue: Promise<void> = Promise.resolve()

  constructor(
    private readonly metadataPath: string,
    private readonly onEvent: (event: SyncEvent) => void,
  ) {}

  async load(state: AppState): Promise<void> {
    this.state = state
    try {
      const saved = JSON.parse(await readFile(this.metadataPath, 'utf8')) as Link[]
      for (const link of saved) {
        if (
          link &&
          typeof link.entityId === 'string' &&
          typeof link.path === 'string' &&
          (link.kind === 'collection' || link.kind === 'environment') &&
          typeof link.hash === 'string' &&
          typeof link.baseline === 'string'
        ) {
          const entity = entityInState(state, link.entityId, link.kind)
          const current = entity && canonicalPostman(toPostman(entity))
          const localEdit =
            current !== undefined && current !== link.baseline && hash(current) === link.localEdit
              ? link.localEdit
              : undefined
          const loaded: Link = { ...link, localEdit, status: localEdit ? 'pending' : 'synced' }
          this.links.set(loaded.entityId, loaded)
          this.watchLink(loaded)
        }
      }
    } catch (error) {
      if (!isMissing(error)) throw error
    }
  }

  async choose(path: string, content: string): Promise<ImportCandidate> {
    const diskContent = await readFile(path, 'utf8')
    if (hash(diskContent) !== hash(content)) {
      throw new Error(`“${basename(path)}” changed while it was being imported. Please try again.`)
    }
    const token = randomUUID()
    this.candidates.set(token, { path, hash: hash(diskContent) })
    return { name: basename(path), content, token }
  }

  async register(
    registrations: { token: string; entityId: string; kind: LinkedFileKind }[],
  ): Promise<void> {
    if (!Array.isArray(registrations)) throw new Error('Invalid linked file registration.')
    for (const registration of registrations) {
      if (
        !registration ||
        typeof registration.token !== 'string' ||
        typeof registration.entityId !== 'string' ||
        (registration.kind !== 'collection' && registration.kind !== 'environment')
      ) {
        throw new Error('Invalid linked file registration.')
      }
      const candidate = this.candidates.get(registration.token)
      if (!candidate) throw new Error('The imported file is no longer available to link.')
      this.candidates.delete(registration.token)
      const info = await stat(candidate.path)
      if (!info.isFile()) throw new Error('Only regular files can be linked.')
      const content = await readFile(candidate.path, 'utf8')
      if (hash(content) !== candidate.hash) {
        throw new Error(`${basename(candidate.path)} changed before it could be linked.`)
      }
      const parsed = parseEntity(content, registration.kind)
      const link: Link = {
        entityId: registration.entityId,
        path: candidate.path,
        kind: registration.kind,
        hash: candidate.hash,
        baseline: canonicalPostman(JSON.parse(exportPostman(parsed, true))),
        format: detectPostmanFormat(content),
        status: 'synced',
      }
      this.unwatch(registration.entityId)
      this.links.set(registration.entityId, link)
      this.watchLink(link)
      this.emit(link)
    }
    await this.persistLinks()
  }

  async saveState(input: AppState): Promise<void> {
    const state = parseAppState(input)
    const previous = this.state
    this.state = state
    for (const link of this.links.values()) {
      const entity = entityInState(state, link.entityId, link.kind)
      if (!entity) {
        clearTimeout(this.timers.get(link.entityId))
        this.timers.delete(link.entityId)
        this.unwatch(link.entityId)
        this.links.delete(link.entityId)
        this.superseded.delete(link.entityId)
        void this.persistLinks().catch((error: unknown) =>
          this.onEvent({
            entityId: link.entityId,
            status: 'invalid',
            message: `Could not persist linked-file metadata: ${errorMessage(error)}`,
          }),
        )
        continue
      }
      const postman = toPostman(entity)
      const current = canonicalPostman(postman)
      if (current === link.baseline) {
        this.superseded.delete(link.entityId)
        clearTimeout(this.timers.get(link.entityId))
        this.timers.delete(link.entityId)
        if (link.localEdit) {
          link.localEdit = undefined
          if (link.status === 'pending') this.setStatus(link, 'synced')
          else void this.readDisk(link, true)
        }
        continue
      }
      if (this.superseded.get(link.entityId)?.has(current)) continue
      const before = previous && entityInState(previous, link.entityId, link.kind)
      if (!before || canonicalPostman(toPostman(before)) === current) continue
      link.localEdit = hash(current)
      if (link.status === 'conflict' || link.status === 'invalid' || link.status === 'missing') {
        this.setStatus(link, link.status)
        continue
      }
      this.scheduleWrite(link, postman, current)
    }
  }

  statuses(): Record<string, FileSyncStatus> {
    return Object.fromEntries([...this.links].map(([entityId, link]) => [entityId, link.status]))
  }

  pathFor(entityId: string): string | undefined {
    return this.links.get(entityId)?.path
  }

  linkedFile(entityId: string): { path: string; kind: LinkedFileKind } | undefined {
    const link = this.links.get(entityId)
    return link && { path: link.path, kind: link.kind }
  }

  async relocate(entityId: string, path: string): Promise<SyncEvent | undefined> {
    const link = this.links.get(entityId)
    if (!link) throw new Error('This item is not linked to a file.')
    const content = await readFile(path, 'utf8')
    const parsed = parseEntity(content, link.kind)
    const nextBaseline = canonicalPostman(toPostman(parsed))
    const local = this.state && entityInState(this.state, entityId, link.kind)
    const localCanonical = local && canonicalPostman(toPostman(local))
    this.unwatch(entityId)
    link.path = path
    link.hash = hash(content)
    link.format = detectPostmanFormat(content)
    this.watchLink(link)
    if (link.localEdit && localCanonical !== nextBaseline) {
      this.setStatus(link, 'conflict', 'The relocated file and the Reqvane copy differ.')
      await this.persistLinks()
      return {
        entityId,
        status: 'conflict',
        message: 'The relocated file and the Reqvane copy differ.',
      }
    }
    this.acceptDisk(link, content, nextBaseline, localCanonical)
    await this.persistLinks()
    return { entityId, status: 'synced', content }
  }

  async unlink(entityId: string): Promise<void> {
    const link = this.links.get(entityId)
    if (!link) return
    clearTimeout(this.timers.get(entityId))
    this.timers.delete(entityId)
    this.unwatch(entityId)
    this.links.delete(entityId)
    this.superseded.delete(entityId)
    await this.persistLinks()
  }

  async refresh(): Promise<Record<string, FileSyncStatus>> {
    await Promise.all([...this.links.values()].map((link) => this.readDisk(link, true)))
    await this.persistQueue
    return this.statuses()
  }

  async resolve(entityId: string, choice: 'mine' | 'disk', input: AppState): Promise<SyncEvent> {
    const link = this.links.get(entityId)
    if (!link) throw new Error('This item is not linked to a file.')
    clearTimeout(this.timers.get(entityId))
    this.timers.delete(entityId)
    const state = parseAppState(input)
    this.state = state
    if (choice === 'disk') {
      const content = await readFile(link.path, 'utf8')
      const parsed = parseEntity(content, link.kind)
      const local = entityInState(state, entityId, link.kind)
      this.acceptDisk(
        link,
        content,
        canonicalPostman(toPostman(parsed)),
        local && canonicalPostman(toPostman(local)),
        false,
      )
      await this.persistLinks()
      return { entityId, status: 'synced', content }
    }
    const entity = entityInState(state, entityId, link.kind)
    if (!entity) throw new Error('The linked item no longer exists.')
    const postman = toPostman(entity)
    const current = canonicalPostman(postman)
    await this.write(link, postman, current, true)
    return { entityId, status: 'synced' }
  }

  async flush(): Promise<void> {
    const pending = [...this.timers.keys()]
    for (const entityId of pending) {
      const link = this.links.get(entityId)
      const entity = this.state && link && entityInState(this.state, entityId, link.kind)
      if (!link || !entity) continue
      clearTimeout(this.timers.get(entityId))
      this.timers.delete(entityId)
      const postman = toPostman(entity)
      this.queueWrite(link, postman, canonicalPostman(postman))
    }
    await Promise.all(this.activeWrites)
    await this.persistQueue
  }

  close(): void {
    for (const watcher of this.watchers.values()) watcher.close()
    this.watchers.clear()
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }

  private watchLink(link: Link): void {
    try {
      const watcher = watch(dirname(link.path), (_event, filename) => {
        if (filename && filename.toString() !== basename(link.path)) return
        setTimeout(() => {
          if (this.watchers.get(link.entityId) === watcher) void this.readDisk(link)
        }, 100)
      })
      watcher.on('error', (error) => this.setStatus(link, 'missing', error.message))
      this.watchers.set(link.entityId, watcher)
    } catch (error) {
      this.setStatus(link, 'missing', errorMessage(error))
    }
  }

  private unwatch(entityId: string): void {
    this.watchers.get(entityId)?.close()
    this.watchers.delete(entityId)
  }

  private acceptDisk(
    link: Link,
    content: string,
    external: string,
    local: string | undefined,
    notify = true,
  ): void {
    const superseded = this.superseded.get(link.entityId) ?? new Set<string>()
    if (link.baseline !== external) superseded.add(link.baseline)
    if (local !== undefined && local !== external) superseded.add(local)
    if (superseded.size) this.superseded.set(link.entityId, superseded)
    link.hash = hash(content)
    link.baseline = external
    link.format = detectPostmanFormat(content)
    link.localEdit = undefined
    clearTimeout(this.timers.get(link.entityId))
    this.timers.delete(link.entityId)
    this.setStatus(link, 'synced', undefined, notify ? content : undefined)
  }

  private async readDisk(link: Link, refresh = false): Promise<void> {
    const { path, hash: previousHash } = link
    try {
      const content = await readFile(path, 'utf8')
      if (this.links.get(link.entityId) !== link || path !== link.path) return
      if (link.hash !== previousHash) return this.readDisk(link, refresh)
      const currentHash = hash(content)
      const local = this.state && entityInState(this.state, link.entityId, link.kind)
      const localCanonical = local && canonicalPostman(toPostman(local))
      const unchanged = currentHash === link.hash
      if (unchanged && !refresh && (link.status === 'synced' || link.status === 'pending')) return
      const external = canonicalPostman(toPostman(parseEntity(content, link.kind)))
      if (
        link.localEdit &&
        localCanonical !== external &&
        (external !== link.baseline || (link.status === 'conflict' && unchanged))
      ) {
        if (link.status === 'conflict') return
        this.setStatus(link, 'conflict', 'The file and the Reqvane copy both changed.')
        return
      }
      if (link.localEdit && local && localCanonical !== undefined && localCanonical !== external) {
        link.hash = currentHash
        link.format = detectPostmanFormat(content)
        this.scheduleWrite(link, toPostman(local), localCanonical)
      } else if (
        !unchanged ||
        link.status !== 'synced' ||
        (refresh && localCanonical !== external)
      ) {
        const awaitingRenderer = this.superseded.has(link.entityId)
        this.acceptDisk(
          link,
          content,
          external,
          localCanonical,
          awaitingRenderer || localCanonical !== external,
        )
      }
    } catch (error) {
      if (this.links.get(link.entityId) !== link || path !== link.path) return
      if (isMissing(error)) this.setStatus(link, 'missing', 'The linked file is missing.')
      else this.setStatus(link, 'invalid', errorMessage(error))
    }
  }

  private async write(link: Link, postman: unknown, current: string, force = false): Promise<void> {
    const path = link.path
    const expectedHash = link.hash
    const edit = hash(current)
    const canWrite = () =>
      this.links.get(link.entityId) === link &&
      path === link.path &&
      (force || (link.status === 'pending' && link.localEdit === edit))
    if (!canWrite()) return
    const text = formatPostman(postman, link.format)
    const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`)
    let renamed = false
    try {
      const permissions = (await stat(path)).mode & 0o777
      await writeFile(temporary, text, { encoding: 'utf8', mode: permissions })
      await chmod(temporary, permissions)
      const disk = await readFile(path, 'utf8')
      if (!canWrite()) return
      if (!force && (hash(disk) !== expectedHash || link.hash !== expectedHash)) {
        await this.readDisk(link, true)
        return
      }
      await rename(temporary, path)
      renamed = true
    } finally {
      if (!renamed) await unlink(temporary)
    }
    link.hash = hash(text)
    link.baseline = current
    if (link.localEdit === edit || force) link.localEdit = undefined
    this.superseded.delete(link.entityId)
    this.setStatus(link, link.localEdit ? 'pending' : 'synced')
    await this.persistLinks()
  }

  private scheduleWrite(link: Link, postman: unknown, current: string): void {
    this.setStatus(link, 'pending')
    clearTimeout(this.timers.get(link.entityId))
    this.timers.set(
      link.entityId,
      setTimeout(() => {
        this.timers.delete(link.entityId)
        this.queueWrite(link, postman, current)
      }, 300),
    )
  }

  private queueWrite(link: Link, postman: unknown, current: string): void {
    const previous = this.writeQueues.get(link.entityId) ?? Promise.resolve()
    const operation = previous
      .catch(() => undefined)
      .then(async () => {
        if (link.status === 'conflict' || link.status === 'invalid' || link.status === 'missing')
          return
        await this.write(link, postman, current)
      })
      .catch((error: unknown) => {
        this.setStatus(link, isMissing(error) ? 'missing' : 'invalid', errorMessage(error))
      })
    this.writeQueues.set(link.entityId, operation)
    this.activeWrites.add(operation)
    void operation.finally(() => {
      this.activeWrites.delete(operation)
      if (this.writeQueues.get(link.entityId) === operation) this.writeQueues.delete(link.entityId)
    })
  }

  private setStatus(link: Link, status: FileSyncStatus, message?: string, content?: string): void {
    link.status = status
    this.emit(link, message, content)
    void this.persistLinks().catch((error: unknown) =>
      this.onEvent({
        entityId: link.entityId,
        status: 'invalid',
        message: `Could not persist linked-file metadata: ${errorMessage(error)}`,
      }),
    )
  }

  private emit(link: Link, message?: string, content?: string): void {
    this.onEvent({ entityId: link.entityId, status: link.status, message, content })
  }

  private async persistLinks(): Promise<void> {
    const snapshot = `${JSON.stringify([...this.links.values()], null, 2)}\n`
    const write = this.persistQueue
      .catch(() => undefined)
      .then(async () => {
        const temporary = `${this.metadataPath}.${randomUUID()}.tmp`
        await writeFile(temporary, snapshot, 'utf8')
        await rename(temporary, this.metadataPath)
      })
    this.persistQueue = write
    return write
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
