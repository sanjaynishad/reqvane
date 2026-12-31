import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { RunEvent } from '../core/run'
import type { RunCollection } from './run'
import { createServer, type ServerOptions } from './server'
import { Workspace } from './workspace'

let folder: string

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'reqvane-mcp-'))
  await writeFile(
    join(folder, 'api.postman_collection.json'),
    JSON.stringify({
      info: {
        name: 'API',
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      },
      item: [
        {
          name: 'Me',
          request: {
            method: 'GET',
            url: '{{baseUrl}}/me',
            header: [
              { key: 'Authorization', value: 'Bearer literal' },
              { key: 'X-Api-Key', value: '{{apiKey}}' },
              { key: 'Accept', value: 'application/json' },
            ],
          },
        },
      ],
    }),
  )
  await writeFile(
    join(folder, 'local.postman_environment.json'),
    JSON.stringify({ name: 'Local', values: [{ key: 'apiKey', value: 'abc', enabled: true }] }),
  )
})

afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

const events: RunEvent[] = [
  {
    type: 'request',
    itemId: '1',
    name: 'Me',
    method: 'GET',
    url: 'http://localhost/me',
    status: 200,
    statusText: 'OK',
    responseTime: 5,
    responseSize: 10,
    requestHeaders: [{ key: 'X-Api-Key', value: 'abc' }],
    responseHeaders: [{ key: 'Content-Type', value: 'application/json' }],
    responseBody: '{"id":1}',
  } as RunEvent,
  { type: 'assertion', itemId: '1', name: 'has id', passed: false, skipped: false, error: 'no' },
  { type: 'done' },
]

async function connect(options: Partial<ServerOptions>) {
  const server = createServer({
    workspace: new Workspace({ collections: [folder], environments: [folder] }),
    version: '0.0.0',
    allowWrite: false,
    shareResponses: false,
    ...options,
  })
  const client = new Client({ name: 'test', version: '0.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args })
    const text = (result.content as { text: string }[])[0].text
    return result.isError ? { error: text } : JSON.parse(text)
  }
  return { client, call }
}

test('offers editing and running only when allowed', async () => {
  const names = async (options: Partial<ServerOptions>) =>
    (await (await connect(options)).client.listTools()).tools.map((tool) => tool.name).sort()

  expect(await names({})).toEqual([
    'get_request',
    'list_collections',
    'list_environments',
    'validate_script',
  ])
  expect(await names({ allowWrite: true, runCollection: vi.fn() })).toEqual([
    'get_last_run',
    'get_request',
    'list_collections',
    'list_environments',
    'run',
    'update_tests',
    'validate_script',
  ])
})

test('hides literal secret headers and environment values', async () => {
  const { call } = await connect({})

  const request = await call('get_request', { collection: 'API', requestId: '1' })
  expect(request.request.headers).toEqual([
    { key: 'Authorization', value: '(hidden)' },
    { key: 'X-Api-Key', value: '{{apiKey}}' },
    { key: 'Accept', value: 'application/json' },
  ])
  expect(JSON.stringify(await call('list_environments'))).not.toContain('abc')
})

test('summarizes runs without URLs, headers, or bodies unless responses are shared', async () => {
  const runCollection = vi.fn<RunCollection>().mockResolvedValue(events)
  const { call } = await connect({ runCollection })

  const summary = await call('run', { collection: 'API', environment: 'Local', requestId: '1' })

  expect(runCollection).toHaveBeenCalledWith(
    expect.objectContaining({
      itemId: '1',
      environment: expect.objectContaining({ name: 'Local' }),
    }),
    folder,
    expect.anything(),
  )
  expect(summary).toMatchObject({
    passed: false,
    totals: { requests: 1, failedRequests: 1, checks: 1, failedChecks: 1 },
    requests: [{ id: '1', status: 200, checks: [{ name: 'has id', passed: false, error: 'no' }] }],
  })
  const text = JSON.stringify(summary)
  expect(text).not.toContain('localhost')
  expect(text).not.toContain('abc')
  expect(text).not.toContain('"id\\":1')
  expect((await call('get_last_run', { collection: 'API' })).passed).toBe(false)

  const shared = await connect({ runCollection, shareResponses: true })
  expect((await shared.call('run', { collection: 'API' })).requests[0].response).toEqual({
    contentType: 'application/json',
    body: '{"id":1}',
    truncated: false,
  })
})
