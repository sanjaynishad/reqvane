import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { importCollection, importEnvironment, toPostmanCollection } from '../core/postman'
import type { RunEvent, RunJob } from '../core/run'
import { createDraftRunJob } from '../core/request-job'
import { runCollection, runJobs } from './newman'

const schema = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
let server: Server
let baseUrl: string
let root: string
let workingDir: string
let received: { url: string; headers: IncomingMessage['headers']; body: string }[] = []
let responseBody = '{"ok":true}'

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'reqvane-test-'))
  workingDir = join(root, 'files')
  mkdirSync(workingDir)
  server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      received.push({ url: request.url!, headers: request.headers, body })
      response.setHeader('content-type', 'application/json')
      response.end(responseBody)
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

beforeEach(() => {
  received = []
  responseBody = '{"ok":true}'
})

afterAll(() => {
  server.close()
  rmSync(root, { recursive: true, force: true })
})

function run(job: RunJob): Promise<RunEvent[]> {
  const events: RunEvent[] = []
  return new Promise((resolve) => {
    runCollection(job, workingDir, (event) => {
      events.push(event)
      if (event.type === 'done') resolve(events)
    })
  })
}

function runMany(jobs: RunJob[]): Promise<RunEvent[]> {
  const events: RunEvent[] = []
  return new Promise((resolve) => {
    runJobs(jobs, workingDir, (event) => {
      events.push(event)
      if (event.type === 'done') resolve(events)
    })
  })
}

const script = (listen: 'prerequest' | 'test', ...exec: string[]) => ({ listen, script: { exec } })

test('running one request by ID keeps the scripts and auth of its parents', async () => {
  const ids = ['collection', 'folder', 'wanted', 'other'].values()
  const events = await run({
    itemId: 'wanted',
    collection: importCollection(
      {
        info: { name: 'c', schema },
        auth: { type: 'bearer', bearer: [{ key: 'token', value: 'abc' }] },
        event: [
          script(
            'prerequest',
            "const moment = require('moment')",
            "pm.variables.set('year', moment('2001-02-03').format('YYYY'))",
          ),
        ],
        item: [
          {
            name: 'folder',
            event: [
              script('test', "pm.test('folder test', () => pm.response.to.have.status(200))"),
            ],
            item: [
              { id: 'wanted', name: 'wanted', request: { url: `${baseUrl}/wanted?y={{year}}` } },
              { id: 'other', name: 'other', request: { url: `${baseUrl}/other` } },
            ],
          },
        ],
      },
      () => {
        const next = ids.next()
        if (next.done) throw new Error('Ran out of test IDs')
        return next.value
      },
    ),
  })

  expect(received.map((r) => r.url)).toEqual(['/wanted?y=2001'])
  expect(received[0].headers.authorization).toBe('Bearer abc')
  expect(events).toMatchObject([
    { type: 'request', itemId: 'wanted', status: 200 },
    { type: 'assertion', itemId: 'wanted', name: 'folder test', passed: true },
    { type: 'done', error: undefined },
  ])
})

test('runs selected collections sequentially and emits one combined completion', async () => {
  const collection = (name: string, path: string) =>
    importCollection({
      info: { name, schema },
      item: [{ name, request: { url: `${baseUrl}/${path}` } }],
    })

  const jobs = [collection('First', 'first'), collection('Second', 'second')].map((collection) => ({
    collection,
  }))

  const events = await runMany(jobs)

  expect(received.map((request) => request.url)).toEqual(['/first', '/second'])
  expect(events.filter((event) => event.type === 'request')).toHaveLength(2)
  expect(events.filter((event) => event.type === 'done')).toEqual([
    { type: 'done', error: undefined },
  ])
})

test('a terminal error in a bailed job prevents later jobs from sending requests', async () => {
  const makeJob = (name: string, url: string): RunJob => ({
    collection: importCollection({
      info: { name, schema },
      item: [{ name, request: { url } }],
    }),
  })
  const jobs = [
    { ...makeJob('Invalid timeout', `${baseUrl}/must-not-send`), timeoutRequestMs: 0, bail: true },
    makeJob('Next', `${baseUrl}/also-must-not-send`),
  ]

  const events = await runMany(jobs)

  expect(received).toHaveLength(0)
  expect(events[events.length - 1]).toMatchObject({
    type: 'done',
    error: expect.stringContaining('timeouts'),
  })
})

test('preserves URL userinfo when a structured query is required', async () => {
  const collection = importCollection({
    info: { name: 'Credentials', schema },
    item: [
      {
        name: 'Authenticated',
        request: {
          url: `${baseUrl.replace('127.0.0.1', 'alice:secret@127.0.0.1')}/private`,
          header: [],
        },
      },
    ],
  })
  const item = collection.items[0]
  if (item.kind !== 'request') throw new Error('Expected request')
  item.request.params = [{ key: 'unused', value: '', disabled: true }]

  const events = await run({ collection })

  expect(received[0].url).toBe('/private')
  expect(received[0].headers.authorization).toBe(
    `Basic ${Buffer.from('alice:secret').toString('base64')}`,
  )
  expect(events).toContainEqual(expect.objectContaining({ type: 'request', status: 200 }))
})

test('runs only requests in the selected folder', async () => {
  const collection = importCollection({
    info: { name: 'Folders', schema },
    item: [
      {
        name: 'Chosen',
        item: [{ name: 'included', request: { url: `${baseUrl}/included` } }],
      },
      { name: 'Other', item: [{ name: 'excluded', request: { url: `${baseUrl}/excluded` } }] },
    ],
  })
  const chosenFolder = collection.items[0]
  if (chosenFolder.kind !== 'folder') throw new Error('Expected folder')

  const events = await run({ collection, itemId: chosenFolder.id })

  expect(received.map((request) => request.url)).toEqual(['/included'])
  expect(events.filter((event) => event.type === 'request')).toHaveLength(1)
})

test('sends an unsaved request with inherited scripts, auth, and environment values', async () => {
  const collection = importCollection({
    info: { name: 'c', schema },
    auth: { type: 'bearer', bearer: [{ key: 'token', value: 'collection-token' }] },
    event: [
      script('prerequest', "pm.variables.set('path', pm.environment.get('segment'))"),
      script('test', "pm.test('parent test', () => pm.response.to.have.status(200))"),
    ],
    item: [
      {
        name: 'Parent',
        item: [],
        event: [script('test', "pm.test('folder test', () => pm.response.to.have.status(200))")],
      },
    ],
  })
  const job = createDraftRunJob(
    collection,
    { name: 'unsaved', request: { url: `${baseUrl}/{{path}}` } },
    {
      parentId: collection.items[0].id,
      environment: importEnvironment({
        name: 'local',
        values: [{ key: 'segment', value: 'draft' }],
      }),
    },
    () => 'draft-request',
  )

  const events = await run(job)

  expect(received.map((request) => request.url)).toEqual(['/draft'])
  expect(received[0].headers.authorization).toBe('Bearer collection-token')
  expect(events).toContainEqual(
    expect.objectContaining({ type: 'assertion', name: 'parent test', passed: true }),
  )
  expect(events).toContainEqual(
    expect.objectContaining({ type: 'assertion', name: 'folder test', passed: true }),
  )
})

test('reports failed assertions and script errors', async () => {
  const collection = importCollection({
    info: { name: 'c', schema },
    item: [
      {
        id: 'a',
        name: 'a',
        request: { url: baseUrl },
        event: [script('test', "pm.test('is created', () => pm.response.to.have.status(201))")],
      },
      {
        id: 'b',
        name: 'b',
        request: { url: baseUrl },
        event: [script('test', 'missingFunction()')],
      },
    ],
  })
  const events = await run({ collection })

  expect(events).toContainEqual(
    expect.objectContaining({ type: 'assertion', name: 'is created', passed: false }),
  )
  expect(events).toContainEqual(
    expect.objectContaining({
      type: 'script-error',
      itemId: collection.items[1].id,
      message: expect.stringContaining('missingFunction'),
    }),
  )
})

test('sends edited headers and body and reports response content', async () => {
  const collection = importCollection({
    info: { name: 'Request editor', schema },
    item: [
      {
        name: 'submit',
        request: {
          method: 'POST',
          url: baseUrl,
          header: [{ key: 'x-reqvane-test', value: 'editor' }],
          auth: { type: 'bearer', bearer: [{ key: 'token', value: 'local-token' }] },
          body: { mode: 'raw', raw: '{"from":"editor"}' },
        },
      },
    ],
  })
  const events = await run({ collection })
  const responseEvent = events.find((event) => event.type === 'request')

  expect(received[0]).toMatchObject({
    headers: { 'x-reqvane-test': 'editor', authorization: 'Bearer local-token' },
    body: '{"from":"editor"}',
  })
  expect(responseEvent).toMatchObject({
    type: 'request',
    status: 200,
    responseSize: Buffer.byteLength('{"ok":true}'),
    responseBody: '{"ok":true}',
    responseHeaders: expect.arrayContaining([{ key: 'content-type', value: 'application/json' }]),
  })
})

test('caps large response content while retaining its full byte size', async () => {
  responseBody = 'x'.repeat(1_000_001)
  const collection = importCollection({
    info: { name: 'Large response', schema },
    item: [{ name: 'large', request: { url: baseUrl } }],
  })

  const events = await run({ collection })
  const responseEvent = events.find((event) => event.type === 'request')

  expect(responseEvent).toMatchObject({
    responseSize: 1_000_001,
    responseBody: 'x'.repeat(1_000_000),
    responseBodyTruncated: true,
  })
})

test('does not upload files outside the working directory', async () => {
  const secret = join(root, 'secret.txt')
  writeFileSync(secret, 'TOP-SECRET')
  writeFileSync(join(workingDir, 'allowed.txt'), 'ALLOWED')
  const upload = (src: string) => ({
    name: src,
    request: { method: 'POST', url: baseUrl, body: { mode: 'file', file: { src } } },
  })
  const form = (src: string) => ({
    name: src,
    request: {
      method: 'POST',
      url: baseUrl,
      body: { mode: 'formdata', formdata: [{ key: 'f', type: 'file', src }] },
    },
  })

  await run({
    collection: importCollection({
      info: { name: 'c', schema },
      item: [
        upload(secret),
        upload('../secret.txt'),
        form(secret),
        form('../secret.txt'),
        upload('allowed.txt'),
      ],
    }),
  })

  const bodies = received.map((r) => r.body).join('\n')
  expect(bodies).not.toContain('TOP-SECRET')
  expect(bodies).toContain('ALLOWED')
})

test('rejects invalid timeouts before running a job', async () => {
  expect(
    await run({ collection: { id: 'c', name: 'Example', items: [] }, timeoutRequestMs: 0 }),
  ).toEqual([{ type: 'done', error: 'Request and script timeouts must be positive integers' }])
})

test('simple checks pass and fail with readable reasons', async () => {
  responseBody = '{"items":[{"title":"Weekly"}],"status":"pending"}'
  const events = await run({
    environment: importEnvironment({ name: 'e', values: [{ key: 'title', value: 'Weekly' }] }),
    collection: {
      id: 'c',
      name: 'c',
      items: [
        {
          kind: 'request',
          id: 'r',
          name: 'r',
          request: { url: baseUrl },
          checks: [
            { type: 'status', status: '200' },
            { type: 'response-time', maxMs: 10_000 },
            { type: 'body-contains', text: '{{title}}' },
            { type: 'json-equals', path: 'items[0].title', value: '{{title}}' },
            { type: 'header', name: 'content-type', value: 'json' },
            { type: 'status', status: 204 },
            { type: 'json-equals', path: 'status', value: 'assigned' },
            { type: 'header', name: 'x-none', value: '1' },
          ],
        },
      ],
    },
  })
  const results = events.flatMap((event) =>
    event.type === 'assertion' ? [[event.name, event.passed, event.error]] : [],
  )

  expect(results.slice(0, 5).every(([, passed]) => passed)).toBe(true)
  expect(results.slice(5)).toEqual([
    ['Status code is 204', false, 'Expected status 204, got 200 OK'],
    ['status equals “assigned”', false, 'Expected “assigned”, got “pending”'],
    ['Header x-none contains “1”', false, 'Header “x-none” is missing'],
  ])
})

test('sends edited query parameters, scripts, and chosen upload files', async () => {
  mkdirSync(join(workingDir, 'uploads'), { recursive: true })
  writeFileSync(join(workingDir, 'uploads', 'avatar.txt'), 'CHOSEN-FILE')
  const collection = importCollection({
    info: { name: 'c', schema },
    item: [
      {
        name: 'r',
        event: [script('prerequest', "pm.variables.set('who', 'stale')")],
        request: {
          method: 'POST',
          url: {
            raw: `${baseUrl}/search?q={{who}}`,
            query: [
              { key: 'q', value: '{{who}}' },
              { key: 'off', value: '1', disabled: true },
            ],
          },
          body: {
            mode: 'formdata',
            formdata: [{ key: 'file', type: 'file', src: '/elsewhere/avatar.txt' }],
          },
        },
      },
    ],
  })
  const item = collection.items[0]
  if (item.kind !== 'request' || item.request.body?.mode !== 'formdata') {
    throw new Error('Expected a form-data request')
  }
  item.scripts = { pre: "pm.variables.set('who', 'edited')" }
  item.request.url = `${baseUrl}/search?q={{who}}`
  item.request.params = [
    { key: 'q', value: '{{who}}' },
    { key: 'off', value: '1', disabled: true },
    { key: 'new', value: '2', disabled: true },
  ]
  item.request.body.fields[0].upload = 'uploads/avatar.txt'

  await run({ collection })

  expect(received[0].url).toBe('/search?q=edited')
  expect(received[0].body).toContain('CHOSEN-FILE')
  const exported = toPostmanCollection(collection).item[0]
  expect(exported.request).toMatchObject({
    url: { query: [{ key: 'q' }, { key: 'off', disabled: true }, { key: 'new' }] },
    body: { formdata: [{ key: 'file', type: 'file', src: '/elsewhere/avatar.txt' }] },
  })
  expect(exported.event).toMatchObject([
    { listen: 'prerequest', script: { exec: ["pm.variables.set('who', 'edited')"] } },
  ])
})

test('runs a hand-written URL object that has no host or path parts', async () => {
  const events = await run({
    collection: importCollection({
      info: { name: 'c', schema },
      item: [{ name: 'r', request: { url: { raw: `${baseUrl}/raw-only?a=1` } } }],
    }),
  })

  expect(received.map((request) => request.url)).toEqual(['/raw-only?a=1'])
  expect(events).toContainEqual(expect.objectContaining({ type: 'request', status: 200 }))
})

test('stop at the first failure skips the rest of the batch', async () => {
  const collection = (name: string) =>
    importCollection({
      info: { name, schema },
      item: [
        {
          name,
          request: { url: `${baseUrl}/${name}` },
          event: [script('test', "pm.test('fails', () => pm.response.to.have.status(201))")],
        },
      ],
    })

  const events = await runMany([
    { collection: collection('first'), bail: true },
    { collection: collection('second'), bail: true },
  ])

  expect(received.map((request) => request.url)).toEqual(['/first'])
  expect(events.at(-1)).toEqual({ type: 'done', error: undefined })
})
