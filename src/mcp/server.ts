import { dirname } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import type { CollectionItem, RequestItem } from '../core/model'
import { itemScripts, sourceAuthType } from '../core/postman'
import { summarizeRun, type RunCollection, type RunSummary } from './run'
import { errorMessage, findItem, walkRequests, checkScript, type Workspace } from './workspace'

export interface ServerOptions {
  workspace: Workspace
  version: string
  allowWrite: boolean
  /** Runs need a runner; without one the `run` tool is not offered. */
  runCollection?: RunCollection
  shareResponses: boolean
}

const instructions = `Reqvane shares Postman v2.1 collection files so you can review, run, and fix their tests.
Workflow: list_collections → get_request → run → read failing checks → update_tests with the revision from get_request → run again.
Request IDs come from list_collections and follow the item's position, such as "2.1".
Tests are Postman scripts: use pm.test, pm.expect, and pm.response.
Environment values are not returned directly. Run results omit resolved URLs, but check and error messages can contain values.`

const sensitiveHeader = /authorization|cookie|token|secret|password|api[-_]?key|signature/i
const onlyVariable = /^\s*\{\{[^{}]+\}\}\s*$/

function json(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
}

function tool<T>(handler: (input: T, signal: AbortSignal) => Promise<unknown>) {
  return async (input: T, extra: { signal: AbortSignal }): Promise<CallToolResult> => {
    try {
      return json(await handler(input, extra.signal))
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: errorMessage(error) }] }
    }
  }
}

function folderList(items: CollectionItem[], parents: string[] = []) {
  return items.flatMap((item): { id: string; name: string; folders: string[] }[] =>
    item.kind === 'folder'
      ? [
          { id: item.id, name: item.name, folders: parents },
          ...folderList(item.items, [...parents, item.name]),
        ]
      : [],
  )
}

function requestDetails(item: RequestItem) {
  const { request } = item
  const body = request.body
  return {
    method: request.method ?? 'GET',
    url: request.url ?? '',
    params: request.params?.map(({ key, value, disabled }) => ({ key, value, disabled })),
    headers: request.headers?.map(({ key, value, disabled }) => ({
      key,
      value: sensitiveHeader.test(key) && !onlyVariable.test(value) ? '(hidden)' : value,
      ...(disabled ? { disabled } : {}),
    })),
    auth: request.auth?.type ?? sourceAuthType(item, true) ?? 'inherit',
    body:
      !body || body.mode === 'none'
        ? undefined
        : body.mode === 'raw'
          ? { mode: body.mode, raw: body.raw }
          : body.mode === 'graphql'
            ? { mode: body.mode, query: body.query, variables: body.variables }
            : { mode: body.mode, keys: body.fields.map((field) => field.key) },
  }
}

export function createServer(options: ServerOptions): McpServer {
  const { workspace } = options
  const lastRuns = new Map<string, RunSummary>()
  const server = new McpServer(
    { name: 'reqvane', title: 'Reqvane', version: options.version },
    { instructions },
  )

  server.registerTool(
    'list_collections',
    {
      title: 'List collections',
      description:
        'Lists the shared Postman collections with their folders and requests. Returns each collection file path and revision.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    tool(async () => {
      const { files, errors } = await workspace.collections()
      return {
        collections: files.map(({ path, revision, value }) => {
          const requests: object[] = []
          walkRequests(value.items, (item, folders) =>
            requests.push({
              id: item.id,
              name: item.name,
              folders,
              method: item.request.method ?? 'GET',
              url: item.request.url ?? '',
            }),
          )
          return { name: value.name, path, revision, folders: folderList(value.items), requests }
        }),
        ...(errors.length ? { errors } : {}),
        permissions: {
          editTests: options.allowWrite,
          run: !!options.runCollection,
          responseBodies: options.shareResponses,
        },
      }
    }),
  )

  server.registerTool(
    'list_environments',
    {
      title: 'List environments',
      description:
        'Lists the shared Postman environments and their variable names. Values are not shared.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    tool(async () => {
      const { files, errors } = await workspace.environments()
      return {
        environments: files.map(({ path, value }) => ({
          name: value.name,
          path,
          variables: value.variables
            .filter((variable) => variable.key)
            .map((variable) => ({ key: variable.key, enabled: variable.enabled })),
        })),
        ...(errors.length ? { errors } : {}),
      }
    }),
  )

  server.registerTool(
    'get_request',
    {
      title: 'Get request',
      description:
        'Shows one request with its test script, pre-request script, and the scripts it inherits from its collection and folders. Returns the revision that update_tests needs.',
      inputSchema: {
        collection: z.string().describe('Collection path, file name, or name'),
        requestId: z.string().describe('Request ID from list_collections, such as "2.1"'),
      },
      annotations: { readOnlyHint: true },
    },
    tool(async ({ collection, requestId }: { collection: string; requestId: string }) => {
      const loaded = await workspace.collection(collection)
      const found = findItem(loaded.value.items, requestId)
      if (found?.item.kind !== 'request') {
        throw new Error(`No request with ID “${requestId}” in ${loaded.value.name}.`)
      }
      const scripts = itemScripts(found.item)
      const inherited = [
        { level: 'collection', name: loaded.value.name, ...itemScripts(loaded.value) },
      ]
      const parts = requestId.split('.')
      for (let depth = 1; depth < parts.length; depth++) {
        const folder = findItem(loaded.value.items, parts.slice(0, depth).join('.'))?.item
        if (folder) inherited.push({ level: 'folder', name: folder.name, ...itemScripts(folder) })
      }
      return {
        collection: loaded.value.name,
        path: loaded.path,
        revision: loaded.revision,
        request: {
          id: found.item.id,
          name: found.item.name,
          folders: found.folders,
          ...requestDetails(found.item),
          preRequestScript: scripts.pre,
          testScript: scripts.post,
        },
        inheritedScripts: inherited
          .filter((entry) => entry.pre || entry.post)
          .map(({ level, name, pre, post }) => ({
            level,
            name,
            preRequestScript: pre,
            testScript: post,
          })),
        collectionVariables: (loaded.value.variables ?? [])
          .filter((variable) => variable.key)
          .map((variable) => variable.key),
      }
    }),
  )

  server.registerTool(
    'validate_script',
    {
      title: 'Validate script',
      description: 'Checks a Postman script for syntax errors without running it.',
      inputSchema: { script: z.string() },
      annotations: { readOnlyHint: true },
    },
    tool(async ({ script }: { script: string }) => checkScript(script)),
  )

  if (options.allowWrite) {
    server.registerTool(
      'update_tests',
      {
        title: 'Update tests',
        description:
          'Replaces the test (post-response) script of a request and saves the collection file. Pass the revision from get_request; the edit is refused if the file changed since. Returns the new revision.',
        inputSchema: {
          collection: z.string().describe('Collection path, file name, or name'),
          requestId: z.string().describe('Request ID from list_collections'),
          revision: z.string().describe('Revision returned by get_request or list_collections'),
          script: z.string().describe('The complete new test script'),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      },
      tool(
        async (input: {
          collection: string
          requestId: string
          revision: string
          script: string
        }) =>
          workspace.setTestScript(input.collection, input.requestId, input.revision, input.script),
      ),
    )
  }

  const runCollection = options.runCollection
  if (runCollection) {
    server.registerTool(
      'run',
      {
        title: 'Run',
        description:
          'Runs a collection, folder, or request with Newman, including its scripts, and returns check results. Sends real HTTP requests.',
        inputSchema: {
          collection: z.string().describe('Collection path, file name, or name'),
          requestId: z
            .string()
            .optional()
            .describe('Request or folder ID to run; omit to run the whole collection'),
          environment: z
            .string()
            .optional()
            .describe('Environment path, file name, or name from list_environments'),
          bail: z.boolean().optional().describe('Stop at the first failure'),
          timeoutMs: z
            .number()
            .int()
            .positive()
            .max(600_000)
            .optional()
            .describe('Timeout for each request in milliseconds (default 30000)'),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      },
      tool(
        async (
          input: {
            collection: string
            requestId?: string
            environment?: string
            bail?: boolean
            timeoutMs?: number
          },
          signal,
        ) => {
          const loaded = await workspace.collection(input.collection)
          if (input.requestId && !findItem(loaded.value.items, input.requestId)) {
            throw new Error(`No request or folder with ID “${input.requestId}”.`)
          }
          const environment = input.environment
            ? await workspace.environment(input.environment)
            : undefined
          const events = await runCollection(
            {
              collection: loaded.value,
              environment: environment?.value,
              itemId: input.requestId,
              bail: input.bail,
              timeoutRequestMs: input.timeoutMs,
            },
            dirname(loaded.path),
            signal,
          )
          const summary = summarizeRun(
            events,
            {
              collection: loaded.value.name,
              path: loaded.path,
              environment: environment?.value.name,
              requestId: input.requestId,
            },
            options.shareResponses,
          )
          lastRuns.set(loaded.path, summary)
          return summary
        },
      ),
    )

    server.registerTool(
      'get_last_run',
      {
        title: 'Get last run',
        description: 'Returns the results of the latest run of each collection in this session.',
        inputSchema: {
          collection: z.string().optional().describe('Collection path, file name, or name'),
        },
        annotations: { readOnlyHint: true },
      },
      tool(async ({ collection }: { collection?: string }) => {
        if (!collection) return { runs: [...lastRuns.values()] }
        const { path } = await workspace.collection(collection)
        const run = lastRuns.get(path)
        if (!run) throw new Error('This collection has not been run in this session.')
        return run
      }),
    )
  }

  return server
}
