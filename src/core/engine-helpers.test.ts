import { expect, test } from 'vitest'
import type { Collection } from './model'
import { withSimpleChecks } from './postman-checks'
import { createDraftRunJob } from './request-job'
import { unresolvedVariables } from './request-variables'
import { classifyRunError, responseCookies } from './response'
import { emptyRunResults, reduceRunEvent } from './results'
import { postmanUrl, syncParameters, urlWithParameters } from './url'
import { previewVariables } from './variables'

test('previews environment-over-collection variables and lists unresolved names once', () => {
  const result = previewVariables('{{host}}/{{id}}/{{missing}}/{{missing}}/{{disabled}}', {
    collection: {
      variables: [
        { key: 'host', value: 'collection.test', enabled: true },
        { key: 'id', value: '42', enabled: true },
      ],
    },
    environment: {
      variables: [
        { key: 'host', value: 'local.test', enabled: true },
        { key: 'disabled', value: 'ignore', enabled: false },
      ],
    },
  })

  expect(result).toEqual({
    value: 'local.test/42/{{missing}}/{{missing}}/{{disabled}}',
    unresolved: ['missing', 'disabled'],
  })
})

test('redacts secret environment overrides in the URL preview', () => {
  expect(
    previewVariables('http://localhost/{{token}}', {
      redactSecrets: true,
      collection: { variables: [{ key: 'token', enabled: true, value: 'public' }] },
      environment: {
        variables: [
          {
            key: 'token',
            enabled: true,
            value: 'private',
            source: { format: 'postman', fields: { type: 'secret' } },
          },
        ],
      },
    }),
  ).toEqual({ value: 'http://localhost/(hidden)', unresolved: [] })
})

test('adds and replaces only the generated simple-check block', () => {
  const original = ['pm.test("handwritten", () => pm.expect(true).to.eql(true))']
  const generated = withSimpleChecks(original, [
    { type: 'status', status: 201 },
    { type: 'json-equals', path: 'data.name', value: 'A "quoted" value' },
  ])
  const updated = withSimpleChecks(generated, [{ type: 'body-contains', text: 'ready' }])

  expect(updated[0]).toBe(original[0])
  expect(generated.join('\n')).toContain('pm.test("Status code is 201"')
  expect(generated.join('\n')).toContain('const expected = "A \\"quoted\\" value"')
  expect(updated.join('\n')).toContain('pm.test("Body contains “ready”"')
  expect(updated.join('\n')).not.toContain('Status code is 201')
  expect(() => withSimpleChecks(['// Reqvane checks begin'], [])).toThrow(
    'Malformed Reqvane checks block',
  )
})

test('keeps disabled and described query parameters while the URL is edited', () => {
  const stored = [
    { key: 'limit', value: '20', description: 'Page size' },
    { key: 'active', value: 'true', disabled: true },
  ]
  expect(syncParameters('http://x/?limit=5&sort=name', stored)).toEqual([
    { key: 'limit', value: '5', description: 'Page size' },
    { key: 'sort', value: 'name' },
    { key: 'active', value: 'true', disabled: true },
  ])
  expect(postmanUrl('{{base.url}}/users/{{id}}?a=1', [{ key: 'a', value: '1' }])).toMatchObject({
    host: ['{{base.url}}'],
    path: ['users', '{{id}}'],
    query: [{ key: 'a', value: '1' }],
  })
})

test('escapes query delimiters without encoding placeholders or existing escapes', () => {
  expect(
    urlWithParameters('http://localhost/path#fragment', [
      { key: 'a=b', value: 'x&y#z' },
      { key: 'next', value: '{{id}}%2F' },
    ]),
  ).toBe('http://localhost/path?a%3Db=x%26y%23z&next={{id}}%2F#fragment')
  expect(
    postmanUrl('http://[::1]:8080/path', [{ key: 'off', value: '', disabled: true }]),
  ).toMatchObject({ host: ['[::1]'], port: '8080', path: ['path'] })
  expect(
    postmanUrl('http://alice:secret@example.com:8080/path', [
      { key: 'off', value: '', disabled: true },
    ]),
  ).toMatchObject({
    host: ['example', 'com'],
    port: '8080',
    auth: { user: 'alice', password: 'secret' },
  })
})

test('does not report dynamic or script-provided variables as missing', () => {
  expect(
    unresolvedVariables(
      { url: '{{host}}/{{$guid}}/{{requestedAt}}/{{other}}' },
      { type: 'bearer', token: '{{token}}' },
      { scripts: ["pm.variables.set('requestedAt', 1)"] },
    ),
  ).toEqual(['host', 'other', 'token'])
})

test('ignores variable setters in JavaScript comments', () => {
  expect(
    unresolvedVariables({ url: '{{line}}/{{block}}/{{active}}' }, undefined, {
      scripts: [
        [
          "// pm.variables.set('line', 'ignored')",
          "/* pm.environment.set('block', 'ignored')",
          "*/ pm.variables.set('active', 'https://example.com')",
        ].join('\n'),
      ],
    }),
  ).toEqual(['line', 'block'])
})

test('warns about undefined GraphQL query and variables placeholders', () => {
  expect(
    unresolvedVariables(
      {
        body: {
          mode: 'graphql',
          query: 'query { user(id: "{{userId}}") }',
          variables: '{"id":"{{other}}"}',
        },
      },
      undefined,
      {},
    ),
  ).toEqual(['userId', 'other'])
})

test('classifies request errors and reads response cookies', () => {
  expect(classifyRunError('getaddrinfo ENOTFOUND nowhere.invalid')).toBe('network')
  expect(classifyRunError('self-signed certificate', 'DEPTH_ZERO_SELF_SIGNED_CERT')).toBe('tls')
  expect(classifyRunError('Script exploded')).toBe('other')
  expect(
    responseCookies([{ key: 'Set-Cookie', value: 'session=a=b; Path=/v1; HttpOnly; Secure' }]),
  ).toEqual([{ name: 'session', value: 'a=b', path: '/v1', flags: 'HttpOnly, Secure' }])
})

test('creates an unsaved request job under its parent with the original context', () => {
  const collection: Collection = {
    id: 'collection-id',
    name: 'Example',
    items: [
      {
        kind: 'folder',
        id: 'folder-id',
        name: 'Folder',
        items: [
          { kind: 'request', id: 'saved-id', name: 'Saved', request: { url: 'http://localhost' } },
        ],
      },
    ],
  }
  const environment = { id: 'env-id', name: 'Local', variables: [] }
  const job = createDraftRunJob(
    collection,
    { name: 'Draft', request: { method: 'GET', url: 'http://localhost/draft' } },
    { parentId: 'folder-id', environment },
    () => 'draft-id',
  )

  expect(job.itemId).toBe('draft-id')
  expect(job.environment).toBe(environment)
  expect(job.collection).toMatchObject({
    items: [
      {
        id: 'folder-id',
        items: [
          { id: 'saved-id' },
          { id: 'draft-id', name: 'Draft', request: { url: 'http://localhost/draft' } },
        ],
      },
    ],
  })
  expect(collection.items[0]).toMatchObject({ items: [{ id: 'saved-id' }] })
  expect(() =>
    createDraftRunJob(collection, { name: 'Draft', request: {} }, { parentId: 'missing' }),
  ).toThrow('Collection folder not found: missing')
})

test('reduces events into per-request results with failure reasons', () => {
  const events = [
    {
      type: 'request',
      itemId: 'request-1',
      name: 'Create item',
      method: 'POST',
      url: 'http://localhost/items',
      status: 200,
      responseTime: 12,
    },
    {
      type: 'assertion',
      itemId: 'request-1',
      name: 'created',
      passed: false,
      skipped: false,
      error: 'expected 201',
    },
    { type: 'script-error', itemId: 'request-1', message: 'Unexpected token' },
    { type: 'done' },
  ] as const
  const initialResults = emptyRunResults()
  const results = events.reduce(reduceRunEvent, initialResults)

  expect(results.done).toBe(true)
  expect(initialResults.requests).toEqual({})
  expect(results.requests['request-1']).toMatchObject({
    name: 'Create item',
    status: 200,
    failureReasons: ['expected 201', 'Unexpected token'],
  })
})
