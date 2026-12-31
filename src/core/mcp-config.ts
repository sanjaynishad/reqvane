import { parse as parseToml } from 'smol-toml'

/** How an AI tool starts Reqvane's MCP server. */
export interface McpLaunch {
  command: string
  args: string[]
  env: Record<string, string>
}

export interface McpPermissions {
  allowWrite: boolean
  allowRun: boolean
  shareResponses: boolean
}

export interface McpLaunchInput extends McpPermissions {
  /** The Reqvane executable. */
  execPath: string
  /** The bundled server script. */
  script: string
  /** Set on Linux when Reqvane runs from an AppImage, whose mounted files move on every launch. */
  appImage?: string
  files: { kind: 'collection' | 'environment'; path: string }[]
}

/** What the UI asks the main process for: linked items to share and their permissions. */
export interface McpLaunchRequest extends McpPermissions {
  entityIds: string[]
}

export type McpClient = 'vscode' | 'codex' | 'copilot' | 'other'

/** Clients Reqvane can add itself to, without the user pasting a configuration. */
export type McpInstallClient = Exclude<McpClient, 'other'>

export interface McpInstallRequest extends McpLaunchRequest {
  client: McpInstallClient
}

export const mcpServerName = 'reqvane'

export function mcpLaunch(input: McpLaunchInput): McpLaunch {
  const entry = input.appImage
    ? [
        '-e',
        "require(require('path').join(process.resourcesPath, 'app.asar', 'out', 'main', 'mcp.js'))",
        // Without it, Node reads the server's flags as its own.
        '--',
      ]
    : [input.script]
  return {
    command: input.appImage ?? input.execPath,
    args: [
      ...entry,
      ...input.files.flatMap((file) => [`--${file.kind}`, file.path]),
      ...(input.allowWrite ? ['--allow-write'] : []),
      ...(input.allowRun ? ['--allow-run'] : []),
      ...(input.shareResponses ? ['--share-responses'] : []),
    ],
    // Runs the Reqvane executable as plain Node.js, without opening a window.
    env: { ELECTRON_RUN_AS_NODE: '1' },
  }
}

/** JSON strings are valid TOML basic strings. */
const tomlString = (value: string) => JSON.stringify(value)

export function mcpClientConfig(launch: McpLaunch, client: McpClient): string {
  if (client === 'codex') return codexTable(launch)
  const server = { command: launch.command, args: launch.args, env: launch.env }
  const config =
    client === 'vscode'
      ? { servers: { [mcpServerName]: { type: 'stdio', ...server } } }
      : client === 'copilot'
        ? { mcpServers: { [mcpServerName]: copilotServer(launch) } }
        : { mcpServers: { [mcpServerName]: server } }
  return `${JSON.stringify(config, null, 2)}\n`
}

function codexTable(launch: McpLaunch): string {
  return [
    `[mcp_servers.${mcpServerName}]`,
    `command = ${tomlString(launch.command)}`,
    `args = [${launch.args.map(tomlString).join(', ')}]`,
    `env = { ${Object.entries(launch.env)
      .map(([key, value]) => `${key} = ${tomlString(value)}`)
      .join(', ')} }`,
    // Collection runs can take longer than Codex's 60-second default.
    'tool_timeout_sec = 600',
    '',
  ].join('\n')
}

function copilotServer(launch: McpLaunch) {
  return {
    type: 'stdio',
    command: launch.command,
    args: launch.args,
    env: launch.env,
    tools: ['*'],
  }
}

/** A link VS Code handles by offering to install the server. */
export function vscodeInstallUrl(launch: McpLaunch): string {
  const server = {
    name: mcpServerName,
    type: 'stdio',
    command: launch.command,
    args: launch.args,
    env: launch.env,
  }
  return `vscode:mcp/install?${encodeURIComponent(JSON.stringify(server))}`
}

/**
 * Adds or replaces Reqvane's server in Codex's config.toml, leaving everything else as written.
 * Declines multiline strings rather than interpreting their contents as table headers.
 */
export function withCodexServer(existing: string, launch: McpLaunch): string {
  const unsupported = () =>
    new Error(
      'The existing Codex MCP configuration could not be updated safely and was left unchanged. Use Copy configuration to add Reqvane manually.',
    )
  if (/"""|'''/.test(existing)) throw unsupported()
  const key = String.raw`(?:[A-Za-z0-9_-]+|"[^"\\]*"|'[^']*')`
  const table = new RegExp(
    String.raw`^\s*(?:\[(${key}(?:\s*\.\s*${key})*)\]|\[\[(${key}(?:\s*\.\s*${key})*)\]\])\s*(?:#.*)?$`,
  )
  let skipping = false
  const kept = existing.split(/\r?\n/).filter((line) => {
    if (/^\s*\[/.test(line)) {
      const header = table.exec(line)
      if (!header) throw unsupported()
      const names = (header[1] ?? header[2]).match(new RegExp(key, 'g'))
      skipping =
        names?.[0]?.replace(/^['"]|['"]$/g, '') === 'mcp_servers' &&
        names[1]?.replace(/^['"]|['"]$/g, '') === mcpServerName
    }
    return !skipping
  })
  const rest = kept.join('\n').replace(/\s+$/, '')
  const next = `${rest ? `${rest}\n\n` : ''}${codexTable(launch)}`
  try {
    parseToml(existing)
    parseToml(next)
  } catch (error) {
    throw new Error(unsupported().message, { cause: error })
  }
  return next
}

/** Adds or replaces Reqvane's server in Copilot's mcp-config.json. */
export function withCopilotServer(existing: string, launch: McpLaunch): string {
  let config: unknown = {}
  if (existing.trim()) {
    try {
      config = JSON.parse(existing)
    } catch {
      throw new Error(
        'The existing Copilot MCP configuration is not valid JSON, so it was left unchanged.',
      )
    }
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error(
      'The existing Copilot MCP configuration is not a JSON object, so it was left unchanged.',
    )
  }
  const record = config as Record<string, unknown>
  const servers = record.mcpServers
  if (
    servers !== undefined &&
    (!servers || typeof servers !== 'object' || Array.isArray(servers))
  ) {
    throw new Error(
      'The existing Copilot MCP configuration has an invalid mcpServers entry, so it was left unchanged.',
    )
  }
  const next = {
    ...record,
    mcpServers: { ...(servers as Record<string, unknown>), [mcpServerName]: copilotServer(launch) },
  }
  return `${JSON.stringify(next, null, 2)}\n`
}
