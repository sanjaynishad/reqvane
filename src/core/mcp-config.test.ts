import { expect, test } from 'vitest'
import {
  mcpClientConfig,
  mcpLaunch,
  vscodeInstallUrl,
  withCodexServer,
  withCopilotServer,
  type McpLaunchInput,
} from './mcp-config'

const input: McpLaunchInput = {
  execPath: 'C:\\Program Files\\Reqvane\\Reqvane.exe',
  script: 'C:\\Program Files\\Reqvane\\resources\\app.asar\\out\\main\\mcp.js',
  files: [
    { kind: 'collection', path: 'C:\\work\\api "v2".postman_collection.json' },
    { kind: 'environment', path: 'C:\\work\\local.postman_environment.json' },
  ],
  allowWrite: true,
  allowRun: false,
  shareResponses: false,
}

test('launches the bundled server with the shared files and permissions', () => {
  expect(mcpLaunch(input)).toEqual({
    command: input.execPath,
    args: [
      input.script,
      '--collection',
      input.files[0].path,
      '--environment',
      input.files[1].path,
      '--allow-write',
    ],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  })
})

test('starts AppImages through their stable path', () => {
  const launch = mcpLaunch({ ...input, appImage: '/home/me/Reqvane.AppImage' })
  expect(launch.command).toBe('/home/me/Reqvane.AppImage')
  expect(launch.args[0]).toBe('-e')
  expect(launch.args[1]).toContain('process.resourcesPath')
  expect(launch.args.slice(2, 4)).toEqual(['--', '--collection'])
})

test('writes client configuration that round-trips Windows paths and quotes', () => {
  const launch = mcpLaunch(input)
  const vscode = JSON.parse(mcpClientConfig(launch, 'vscode'))
  expect(vscode.servers.reqvane).toEqual({ type: 'stdio', ...launch })
  expect(JSON.parse(mcpClientConfig(launch, 'other')).mcpServers.reqvane).toEqual(launch)

  const toml = mcpClientConfig(launch, 'codex')
  expect(toml).toContain('[mcp_servers.reqvane]')
  expect(toml).toContain('command = "C:\\\\Program Files\\\\Reqvane\\\\Reqvane.exe"')
  expect(toml).toContain('"C:\\\\work\\\\api \\"v2\\".postman_collection.json"')
  expect(toml).toContain('env = { ELECTRON_RUN_AS_NODE = "1" }')
})

test('VS Code install links carry the whole server definition', () => {
  const launch = mcpLaunch(input)
  const url = vscodeInstallUrl(launch)
  expect(url.startsWith('vscode:mcp/install?')).toBe(true)
  expect(JSON.parse(decodeURIComponent(url.slice(url.indexOf('?') + 1)))).toEqual({
    name: 'reqvane',
    type: 'stdio',
    ...launch,
  })
})

test('replaces only Reqvane in an existing Codex configuration', () => {
  const launch = mcpLaunch(input)
  const existing = [
    'model = "o3"',
    '',
    '[mcp_servers.reqvane]',
    'command = "old"',
    '',
    '[mcp_servers.reqvane.env]',
    'OLD = "1"',
    '',
    '[mcp_servers.other]',
    'command = "other"',
    '',
  ].join('\r\n')
  const next = withCodexServer(existing, launch)
  expect(next).toBe(
    `model = "o3"\n\n[mcp_servers.other]\ncommand = "other"\n\n${mcpClientConfig(launch, 'codex')}`,
  )
  expect(withCodexServer(next, launch)).toBe(next)
  expect(withCodexServer('', launch)).toBe(mcpClientConfig(launch, 'codex'))
})

test('replaces a quoted Reqvane table without removing unrelated tables', () => {
  const result = withCodexServer(
    `[mcp_servers.'reqvane']\ncommand = "old"\n\n["mcp_servers.reqvane"]\nvalue = "keep"\n`,
    mcpLaunch(input),
  )
  expect(result).not.toContain('command = "old"')
  expect(result).toContain('["mcp_servers.reqvane"]\nvalue = "keep"')
  expect(result).toContain('[mcp_servers.reqvane]')
})

test('refuses to rewrite apparent table headers inside multiline strings', () => {
  expect(() =>
    withCodexServer('notes = """\n[mcp_servers.reqvane]\nnotes\n"""\n', mcpLaunch(input)),
  ).toThrow(/left unchanged/)
})

test('adds Reqvane to Copilot configuration and keeps other servers', () => {
  const launch = mcpLaunch(input)
  const existing = JSON.stringify({ mcpServers: { other: { command: 'x' } }, extra: true })
  const next = JSON.parse(withCopilotServer(existing, launch))
  expect(next.extra).toBe(true)
  expect(next.mcpServers.other).toEqual({ command: 'x' })
  expect(next.mcpServers.reqvane).toEqual({ type: 'stdio', ...launch, tools: ['*'] })
  expect(JSON.parse(withCopilotServer('', launch)).mcpServers.reqvane.tools).toEqual(['*'])
  expect(() => withCopilotServer('{ not json', launch)).toThrow(/left unchanged/)
})
