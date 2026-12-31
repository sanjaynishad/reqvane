import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { initialAppState, type AppState } from '../core/state'
import { StateStore } from './state-store'

const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function createStore(debounceMs = 20): { directory: string; path: string; store: StateStore } {
  const directory = mkdtempSync(join(tmpdir(), 'reqvane-state-test-'))
  directories.push(directory)
  const path = join(directory, 'state.json')
  return { directory, path, store: new StateStore(path, debounceMs) }
}

function stateWithProject(id: string): AppState {
  return {
    version: 1,
    projects: [{ id, name: id, collections: [], environments: [] }],
  }
}

test('debounces saves to the latest state and flushes pending data', async () => {
  const { path, store } = createStore(60_000)
  const firstSave = store.save(stateWithProject('first'))
  const secondSave = store.save(stateWithProject('latest'))

  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(existsSync(path)).toBe(false)

  await store.flush()
  await Promise.all([firstSave, secondSave])

  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(stateWithProject('latest'))

  const updatedSave = store.save(stateWithProject('updated'))
  await store.flush()
  await updatedSave
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(stateWithProject('updated'))
  expect(await store.load()).toEqual({ state: stateWithProject('updated') })
})

test('retains the failed snapshot and retries it on the next flush', async () => {
  const { path, store } = createStore(60_000)
  expect(await store.load()).toHaveProperty('firstRun', true)
  mkdirSync(path)
  const state = stateWithProject('unsaved')
  const save = expect(store.save(state)).rejects.toThrow()
  await expect(store.flush()).rejects.toThrow()
  await save
  await expect(store.flush()).rejects.toThrow()
  rmSync(path, { recursive: true })
  await store.flush()
  expect(await store.load()).toEqual({ state })
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(state)
})

test('recovers from invalid persisted data while preserving a backup', async () => {
  const { directory, path, store } = createStore()
  writeFileSync(path, '{not json')

  const result = await store.load()

  expect(result.state).toEqual(initialAppState)
  expect(result.recoveryWarning).toContain('preserved')
  expect(readdirSync(directory).some((name) => name.startsWith('state.corrupt-'))).toBe(true)
})

test('loads a valid state and reports missing state as a fresh install', async () => {
  const { path, store } = createStore()
  const savedState = stateWithProject('saved')
  writeFileSync(path, JSON.stringify(savedState))

  expect(await store.load()).toEqual({ state: savedState })
  expect(await createStore().store.load()).toEqual({ state: initialAppState, firstRun: true })
})
