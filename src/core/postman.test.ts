import { expect, test } from 'vitest'
import { exportPostman, importCollection, importEnvironment, toPostmanCollection } from './postman'

const collection = {
  info: {
    name: 'Example',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    customInfo: { retained: true },
  },
  customField: 'retained',
  variable: [
    { id: 'internal', value: 'no key' },
    { key: 'off', disabled: true },
  ],
  item: [
    {
      name: 'Folder',
      id: 'original-folder',
      description: 'retained',
      item: [
        {
          name: 'Request',
          id: 'original-request',
          request: {
            method: 'POST',
            url: { raw: 'http://localhost', host: ['localhost'], customUrl: true },
            body: { mode: 'raw', raw: 'hello' },
          },
          customRequest: true,
        },
        { request: 'http://localhost/unnamed' },
      ],
    },
  ],
}

test('imports losslessly and assigns fresh IDs to collection, folders, and requests', () => {
  let nextId = 0
  const first = importCollection(JSON.stringify(collection), () => `id-${++nextId}`)
  const second = importCollection(collection, () => `other-${++nextId}`)

  expect(first).toMatchObject({
    id: 'id-1',
    name: 'Example',
    items: [
      {
        id: 'id-2',
        kind: 'folder',
        items: [
          { id: 'id-3', kind: 'request', request: { method: 'POST', url: 'http://localhost' } },
          { id: 'id-4', kind: 'request', request: { url: 'http://localhost/unnamed' } },
        ],
      },
    ],
  })
  expect(second.id).not.toBe(first.id)
  expect(second.items[0].id).not.toBe(first.items[0].id)
  expect(JSON.parse(exportPostman(JSON.parse(JSON.stringify(first))))).toEqual(collection)
  expect(toPostmanCollection(first, true).item).toMatchObject([
    { id: 'id-2', item: [{ id: 'id-3' }, { id: 'id-4' }] },
  ])
})

test('validates environments and retains unknown Postman fields', () => {
  const original = {
    id: 'source-id',
    name: 'Local',
    values: [{ key: 'host', value: 'localhost', enabled: true, extra: 1 }],
    metadata: 'retained',
  }
  const environment = importEnvironment(original)

  expect(environment.id).not.toBe(original.id)
  expect(environment.variables[0]).toMatchObject({ key: 'host', enabled: true })
  expect(JSON.parse(exportPostman(environment))).toEqual(original)
  environment.variables[0].enabled = false
  expect(JSON.parse(exportPostman(environment)).values[0]).toEqual({
    ...original.values[0],
    enabled: false,
  })
})

test('exports edited shared fields without restoring stale source request data', () => {
  const imported = importCollection(collection)
  const folder = imported.items[0]
  if (folder.kind !== 'folder') throw new Error('Expected folder')
  const request = folder.items[0]
  if (request.kind !== 'request') throw new Error('Expected request')
  request.name = 'Renamed'
  request.request.url = 'http://localhost/updated'
  expect(JSON.parse(exportPostman(imported)).item[0].item[0]).toEqual({
    ...collection.item[0].item[0],
    name: 'Renamed',
    request: {
      method: 'POST',
      url: 'http://localhost/updated',
      body: { mode: 'raw', raw: 'hello' },
    },
  })
})

test('imports and exports editable request headers, auth, and body', () => {
  const imported = importCollection({
    info: {
      name: 'Editable request',
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    item: [
      {
        name: 'Send',
        request: {
          method: 'POST',
          url: 'http://localhost',
          header: [{ key: 'x-test', value: 'before', type: 'text' }],
          auth: { type: 'bearer', bearer: [{ key: 'token', value: 'before', type: 'string' }] },
          body: { mode: 'raw', raw: 'before' },
        },
      },
    ],
  })
  const item = imported.items[0]
  if (item.kind !== 'request') throw new Error('Expected request')
  item.request.headers![0].value = 'after'
  if (item.request.auth?.type !== 'bearer') throw new Error('Expected bearer auth')
  item.request.auth.token = 'updated-token'
  if (item.request.body?.mode !== 'raw') throw new Error('Expected raw body')
  item.request.body.raw = 'after'

  const exported = JSON.parse(exportPostman(imported))
  expect(exported.item[0].request).toMatchObject({
    header: [{ key: 'x-test', value: 'after', type: 'text' }],
    auth: { type: 'bearer', bearer: [{ key: 'token', value: 'updated-token', type: 'string' }] },
    body: { mode: 'raw', raw: 'after' },
  })
})

test('imports structured URLs without raw and retains path variables when edited', () => {
  const url = {
    protocol: 'http',
    host: ['localhost'],
    port: '8080',
    path: ['users', ':id'],
    query: [{ key: 'search', value: 'a&b' }],
    variable: [{ key: 'id', value: '42' }],
  }
  const original = { info: collection.info, item: [{ name: 'Users', request: { url } }] }
  const imported = importCollection(original)
  const request = imported.items[0]
  if (request.kind !== 'request') throw new Error('Expected request')
  expect(request.request.url).toBe('http://localhost:8080/users/:id?search=a%26b')
  expect(JSON.parse(exportPostman(imported))).toEqual(original)
  request.request.url = 'http://localhost:8080/team/:id'
  expect(JSON.parse(exportPostman(imported)).item[0].request.url).toMatchObject({
    path: ['team', ':id'],
    variable: url.variable,
  })
})

test.each(['formdata', 'urlencoded'] as const)(
  'does not inherit disabled flags when deleting a header or %s field',
  (mode) => {
    const rows = [
      { key: 'off', value: 'off', disabled: true },
      { key: 'on', value: 'on' },
    ]
    const imported = importCollection({
      info: collection.info,
      item: [{ request: { header: rows, body: { mode, [mode]: rows } } }],
    })
    const item = imported.items[0]
    if (item.kind !== 'request' || item.request.body?.mode !== mode) {
      throw new Error('Expected a request with form fields')
    }
    item.request.headers?.shift()
    item.request.body.fields.shift()
    const result = JSON.parse(exportPostman(imported)).item[0].request
    expect(result.header[0]).not.toHaveProperty('disabled')
    expect(result.body[mode][0]).not.toHaveProperty('disabled')
  },
)

test('reports malformed JSON and Postman validation errors clearly', () => {
  expect(() => importCollection('{')).toThrow('Invalid Postman collection JSON:')
  expect(() => importCollection({ info: { name: 7 }, item: [] })).toThrow(
    'Invalid Postman collection: info.name',
  )
  expect(() => importEnvironment({ name: 'bad', values: [{ key: 1 }] })).toThrow(
    'Invalid Postman environment: values.0.key',
  )
})

test('rejects unsupported source metadata instead of silently dropping it', () => {
  expect(() =>
    exportPostman({ id: 'c', name: 'Example', items: [], source: { format: 'other', fields: {} } }),
  ).toThrow('Cannot convert other source fields to Postman')
})
