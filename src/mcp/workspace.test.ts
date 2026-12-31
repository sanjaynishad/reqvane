import { chmod, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { checkScript, revisionOf, Workspace } from './workspace'

let folder: string

const collection = {
  info: {
    _postman_id: 'c1',
    name: 'Shop',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  item: [
    {
      name: 'Orders',
      item: [
        {
          name: 'List orders',
          event: [
            {
              listen: 'test',
              script: { type: 'text/javascript', exec: ["pm.test('ok', () => {})"] },
            },
          ],
          request: { method: 'GET', url: '{{baseUrl}}/orders' },
          response: [],
        },
      ],
    },
    { name: 'Health', request: { method: 'GET', url: '{{baseUrl}}/health' } },
  ],
  variable: [{ key: 'baseUrl', value: 'http://localhost' }],
}

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'reqvane-mcp-'))
})

afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

async function writeCollection(name = 'shop.postman_collection.json', content?: string) {
  const path = join(folder, name)
  await writeFile(path, content ?? `${JSON.stringify(collection, null, '\t')}\n`)
  return path
}

test('finds collections in folders and numbers items by position', async () => {
  await mkdir(join(folder, 'nested'))
  await mkdir(join(folder, 'node_modules'))
  await writeCollection(join('nested', 'shop.postman_collection.json'))
  await writeCollection(join('node_modules', 'skipped.json'))
  await writeFile(join(folder, 'package.json'), '{"name":"not-postman"}')
  const workspace = new Workspace({ collections: [folder], environments: [] })

  const { files, errors } = await workspace.collections()

  expect(errors).toEqual([])
  expect(files.map((file) => file.value.name)).toEqual(['Shop'])
  const [orders, health] = files[0].value.items
  expect([orders.id, orders.kind === 'folder' && orders.items[0].id, health.id]).toEqual([
    '1',
    '1.1',
    '2',
  ])
})

test('reports invalid files only when they were shared by name', async () => {
  const path = await writeCollection('broken.json', '{')
  const workspace = new Workspace({ collections: [path], environments: [] })

  expect((await workspace.collections()).errors).toEqual([{ path, error: expect.any(String) }])
})

test('updates one test script and keeps the rest of the file as it was', async () => {
  const path = await writeCollection()
  const before = await readFile(path, 'utf8')
  const workspace = new Workspace({ collections: [folder], environments: [] })

  const result = await workspace.setTestScript(
    'Shop',
    '1.1',
    revisionOf(before),
    "pm.test('status', () => {\r\n  pm.response.to.have.status(200)\r\n})",
  )

  const after = await readFile(path, 'utf8')
  expect(result).toEqual({ path, revision: revisionOf(after), changed: true })
  const indent = '\t'.repeat(9)
  expect(after).toBe(
    before.replace(
      `${indent}"pm.test('ok', () => {})"`,
      [
        `${indent}"pm.test('status', () => {",`,
        `${indent}"  pm.response.to.have.status(200)",`,
        `${indent}"})"`,
      ].join('\n'),
    ),
  )
})

test('preserves restrictive permissions when updating a collection', async () => {
  if (process.platform === 'win32') return
  const path = await writeCollection()
  await chmod(path, 0o600)
  const before = await readFile(path, 'utf8')
  const workspace = new Workspace({ collections: [path], environments: [] })
  await workspace.setTestScript(path, '1.1', revisionOf(before), '// updated')
  expect((await stat(path)).mode & 0o777).toBe(0o600)
})

test('refuses one of two concurrent edits based on the same file revision', async () => {
  const path = await writeCollection()
  const workspace = new Workspace({ collections: [path], environments: [] })
  const { revision } = await workspace.collection(path)
  const results = await Promise.allSettled([
    workspace.setTestScript(path, '1.1', revision, '// orders edit'),
    workspace.setTestScript(path, '2', revision, '// health edit'),
  ])
  expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
  expect(results).toContainEqual({
    status: 'rejected',
    reason: expect.objectContaining({ message: expect.stringContaining('changed since') }),
  })
})

test('refuses stale revisions, syntax errors, unknown requests, and unshared files', async () => {
  const path = await writeCollection()
  const revision = revisionOf(await readFile(path, 'utf8'))
  const other = join(await mkdtemp(join(tmpdir(), 'reqvane-other-')), 'other.json')
  await writeFile(other, JSON.stringify(collection))
  const workspace = new Workspace({ collections: [path], environments: [] })

  await expect(workspace.setTestScript(path, '1.1', 'old', '// ok')).rejects.toThrow(
    /changed since it was read/,
  )
  await expect(workspace.setTestScript(path, '1.1', revision, 'pm.test(')).rejects.toThrow(
    /syntax error/,
  )
  await expect(workspace.setTestScript(path, '1', revision, '// ok')).rejects.toThrow(
    /No request with ID/,
  )
  await expect(workspace.collection(other)).rejects.toThrow(/is not shared|No collection/)
  expect(revisionOf(await readFile(path, 'utf8'))).toBe(revision)
  await rm(join(other, '..'), { recursive: true, force: true })
})

test('asks for a path when a name matches more than one collection', async () => {
  await writeCollection('a.json')
  await writeCollection('b.json')
  const workspace = new Workspace({ collections: [folder], environments: [] })

  await expect(workspace.collection('Shop')).rejects.toThrow(/More than one/)
  expect((await workspace.collection('b.json')).path).toBe(join(folder, 'b.json'))
})

test('reports script syntax errors with the script line', () => {
  expect(checkScript('const a = 1\nreturn await Promise.resolve(a)')).toEqual({ ok: true })
  expect(checkScript('const a = 1\nconst = 2')).toEqual({
    ok: false,
    error: expect.stringMatching(/^Line 2: /),
  })
  expect(checkScript('pm.test(')).toEqual({
    ok: false,
    error: expect.stringMatching(/^End of script: /),
  })
})
