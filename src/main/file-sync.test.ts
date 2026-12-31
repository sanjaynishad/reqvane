import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { importCollection } from '../core/postman'
import type { SyncEvent } from '../core/file-sync'
import type { AppState } from '../core/state'
import { FileSyncService } from './file-sync'

const directories: string[] = []
const services: FileSyncService[] = []

afterEach(() => {
  for (const service of services.splice(0)) service.close()
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

const collectionJson = (name: string, url = 'https://example.com') => ({
  info: {
    _postman_id: 'external-collection',
    name,
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  item: [
    {
      id: 'external-request',
      name: 'Request',
      request: { method: 'GET', header: [], url },
    },
  ],
})

async function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'reqvane-file-sync-test-'))
  directories.push(directory)
  const path = join(directory, 'collection.postman_collection.json')
  const source = `\uFEFF${JSON.stringify(collectionJson('Initial'), null, '\t').replace(/\n/g, '\r\n')}\r\n`
  writeFileSync(path, source, 'utf8')
  const imported = importCollection(JSON.parse(source.slice(1)))
  const state: AppState = {
    version: 1,
    projects: [{ id: 'project', name: 'Project', collections: [imported], environments: [] }],
  }
  const events: SyncEvent[] = []
  const service = new FileSyncService(join(directory, 'links.json'), (event) => events.push(event))
  services.push(service)
  await service.load(state)
  const candidate = await service.choose(path, source)
  await service.register([{ token: candidate.token, entityId: imported.id, kind: 'collection' }])
  return { directory, path, source, imported, state, service, events }
}

test('does not rewrite an unchanged imported file', async () => {
  const { path, source, state, service } = await setup()
  await service.saveState(state)
  await service.flush()
  expect(readFileSync(path, 'utf8')).toBe(source)
})

test('writes changed collections in place while preserving their original JSON formatting', async () => {
  const { path, state, service, source } = await setup()
  const changed: AppState = {
    ...state,
    projects: state.projects.map((project) => ({
      ...project,
      collections: project.collections.map((collection) => ({
        ...collection,
        name: 'Edited',
      })),
    })),
  }

  await service.saveState(changed)
  await service.flush()
  const result = readFileSync(path, 'utf8')
  expect(result.startsWith('\uFEFF')).toBe(true)
  expect(result.includes('\r\n\t')).toBe(true)
  expect(JSON.parse(result.slice(1)).info.name).toBe('Edited')
  expect(result).not.toBe(source)
})

test('preserves restrictive file permissions when replacing a linked collection', async () => {
  if (process.platform === 'win32') return
  const { path, state, service } = await setup()
  chmodSync(path, 0o600)
  await service.saveState(renamed(state, 'Permission test'))
  await service.flush()
  expect(statSync(path).mode & 0o777).toBe(0o600)
})

test('does not overwrite an external edit when local changes are pending', async () => {
  const { path, state, service, imported, events } = await setup()
  const external = JSON.stringify(collectionJson('Disk edit'))
  writeFileSync(path, external, 'utf8')
  const changed: AppState = {
    ...state,
    projects: state.projects.map((project) => ({
      ...project,
      collections: project.collections.map((collection) => ({
        ...collection,
        name: 'Local edit',
      })),
    })),
  }

  await service.saveState(changed)
  await service.flush()

  expect(JSON.parse(readFileSync(path, 'utf8')).info.name).toBe('Disk edit')
  expect(service.statuses()[imported.id]).toBe('conflict')
  expect(
    events.some((event) => event.entityId === imported.id && event.status === 'conflict'),
  ).toBe(true)
})

test('refreshes changed files from disk and accepts an explicit disk resolution', async () => {
  const { path, state, service, imported } = await setup()
  const external = JSON.stringify(collectionJson('Disk edit'))
  writeFileSync(path, external, 'utf8')

  const statuses = await service.refresh()
  expect(statuses[imported.id]).toBe('synced')
  const event = await service.resolve(imported.id, 'disk', state)
  expect(event.content).toBe(external)

  const fromDisk: AppState = {
    ...state,
    projects: state.projects.map((project) => ({
      ...project,
      collections: project.collections.map((collection) => ({
        ...collection,
        name: 'Disk edit',
      })),
    })),
  }
  await service.saveState(fromDisk)
  await service.flush()
  expect(readFileSync(path, 'utf8')).toBe(external)
})

const renamed = (state: AppState, name: string): AppState => ({
  ...state,
  projects: state.projects.map((project) => ({
    ...project,
    collections: project.collections.map((collection) => ({ ...collection, name })),
  })),
})

async function waitFor(check: () => boolean) {
  for (let attempt = 0; attempt < 100 && !check(); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  expect(check()).toBe(true)
}

test('keeps picking up external edits after the app restarts', async () => {
  const { directory, path, state, service, imported } = await setup()
  service.close()
  const events: SyncEvent[] = []
  const restarted = new FileSyncService(join(directory, 'links.json'), (event) =>
    events.push(event),
  )
  services.push(restarted)
  await restarted.load(state)

  for (const name of ['First disk edit', 'Second disk edit']) {
    const external = JSON.stringify(collectionJson(name))
    writeFileSync(path, external, 'utf8')
    await waitFor(() => events.some((event) => event.content === external))
    await restarted.saveState(renamed(state, name))
    await restarted.flush()
    expect(restarted.statuses()[imported.id]).toBe('synced')
    expect(readFileSync(path, 'utf8')).toBe(external)
  }
})

test('loads consecutive external edits before the renderer echoes the first one', async () => {
  const { path, state, service, imported, events } = await setup()
  await service.saveState(state)
  const first = JSON.stringify(collectionJson('First disk edit'))
  writeFileSync(path, first, 'utf8')
  await service.refresh()
  const second = JSON.stringify(collectionJson('Second disk edit'))
  writeFileSync(path, second, 'utf8')
  await service.refresh()
  expect(service.statuses()[imported.id]).toBe('synced')
  expect(events.some((event) => event.content === second)).toBe(true)

  // A stale save of the first disk edit must not be written back over the second.
  await service.saveState(renamed(state, 'First disk edit'))
  await service.flush()
  expect(readFileSync(path, 'utf8')).toBe(second)
})

test('reloads an external revert even if it matches the last saved workspace snapshot', async () => {
  const { path, source, state, service, events } = await setup()
  const changed = JSON.stringify(collectionJson('Temporary disk edit'))
  writeFileSync(path, changed)
  await service.refresh()
  writeFileSync(path, source)
  await service.refresh()

  expect(events.flatMap((event) => event.content ?? [])).toEqual([changed, source])
  await service.saveState(renamed(state, 'Temporary disk edit'))
  await service.flush()
  expect(readFileSync(path, 'utf8')).toBe(source)
})

test('reloads disk after restart when the saved workspace snapshot is behind link metadata', async () => {
  const { directory, path, state, service, imported } = await setup()
  const external = JSON.stringify(collectionJson('Latest on disk'))
  writeFileSync(path, external)
  await service.refresh()
  service.close()

  const events: SyncEvent[] = []
  const restarted = new FileSyncService(join(directory, 'links.json'), (event) =>
    events.push(event),
  )
  services.push(restarted)
  await restarted.load(state)
  await restarted.saveState({ ...state, activeProjectId: 'project' })
  await restarted.flush()
  expect(readFileSync(path, 'utf8')).toBe(external)
  await restarted.refresh()
  expect(events).toContainEqual(
    expect.objectContaining({ entityId: imported.id, content: external }),
  )
  expect(events.some((event) => event.status === 'conflict')).toBe(false)
})

test('uses the new disk formatting without conflicting with a pending Reqvane edit', async () => {
  const { path, state, service, events } = await setup()
  await service.saveState(renamed(state, 'Edited in Reqvane'))
  const reformatted = JSON.stringify(collectionJson('Initial'))
  writeFileSync(path, reformatted)
  await service.flush()
  await waitFor(() => readFileSync(path, 'utf8') !== reformatted)
  await service.flush()

  const saved = readFileSync(path, 'utf8')
  expect(JSON.parse(saved)).toEqual(collectionJson('Edited in Reqvane'))
  expect(saved).toBe(JSON.stringify(JSON.parse(saved)))
  expect(events.some((event) => event.status === 'conflict')).toBe(false)
})

test('preserves a genuine unresolved edit across restart', async () => {
  const { directory, path, state, service, imported } = await setup()
  const local = renamed(state, 'Local edit')
  await service.saveState(local)
  const external = JSON.stringify(collectionJson('Disk edit'))
  writeFileSync(path, external)
  await service.refresh()
  service.close()

  const restarted = new FileSyncService(join(directory, 'links.json'), () => {})
  services.push(restarted)
  await restarted.load(local)
  expect((await restarted.refresh())[imported.id]).toBe('conflict')
  await restarted.flush()
  expect(readFileSync(path, 'utf8')).toBe(external)
})
