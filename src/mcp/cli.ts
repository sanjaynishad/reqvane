import { parseArgs } from 'node:util'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { forkRunner } from './run'
import { createServer } from './server'
import { Workspace } from './workspace'

export interface CliOptions {
  collections: string[]
  environments: string[]
  allowWrite: boolean
  allowRun: boolean
  shareResponses: boolean
}

export const usage = `Usage: reqvane-mcp --collection <file or folder> [options]

Starts Reqvane's MCP server on stdin and stdout.

  --collection <path>   Postman collection file, or a folder to search (repeatable)
  --environment <path>  Postman environment file, or a folder to search (repeatable)
  --allow-write         Let the client edit test scripts
  --allow-run           Let the client run requests, including their scripts
  --share-responses     Include response bodies in run results
`

export function parseCliArgs(args: string[]): CliOptions {
  const { values } = parseArgs({
    args,
    strict: true,
    options: {
      collection: { type: 'string', multiple: true, default: [] },
      environment: { type: 'string', multiple: true, default: [] },
      'allow-write': { type: 'boolean', default: false },
      'allow-run': { type: 'boolean', default: false },
      'share-responses': { type: 'boolean', default: false },
    },
  })
  if (!values.collection.length) throw new Error('Share at least one --collection.')
  return {
    collections: values.collection,
    environments: values.environment,
    allowWrite: values['allow-write'],
    allowRun: values['allow-run'],
    shareResponses: values['share-responses'],
  }
}

/** Starts the server over stdio. `runnerPath` is the script that runs collections. */
export async function main(
  args: string[],
  { runnerPath, version }: { runnerPath: string; version: string },
): Promise<void> {
  let options: CliOptions
  try {
    options = parseCliArgs(args)
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n\n${usage}`)
    process.exitCode = 2
    return
  }
  // Stdout carries the protocol, so anything else that logs must go to stderr.
  console.log = console.error
  console.info = console.error
  const server = createServer({
    workspace: new Workspace(options),
    version,
    allowWrite: options.allowWrite,
    runCollection: options.allowRun ? forkRunner(runnerPath) : undefined,
    shareResponses: options.shareResponses,
  })
  await server.connect(new StdioServerTransport())
}
