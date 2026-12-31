// Captures the website screenshots from the built app, using a fresh profile with only the
// built-in sample data and a made-up collection. Run through `pnpm site:screenshots`.
import { _electron, expect } from '@playwright/test'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const output = resolve('website/src/assets/screenshots')
const size = { width: 1280, height: 800 }
const demoPort = 8080
const baseUrl = `http://localhost:${demoPort}`
const collectionName = 'orders.collection.json'
const environmentName = 'orders.environment.json'
const demoUser = { id: '42', name: 'Sam Moreno', role: 'member' }
const demoResponses = {
  'GET /get': { args: { userId: demoUser.id }, user: demoUser },
  'POST /post': { json: demoUser },
  'DELETE /delete': { deleted: true },
  'GET /basic-auth': { authenticated: true },
  'GET /status/200': { ok: true },
  'GET /orders': { orders: [{ id: '1001' }] },
  'POST /orders': { id: '1002' },
  'GET /orders/1001': { id: '1001', status: 'shipped' },
}

function serveDemo(request, response) {
  const { pathname, searchParams } = new URL(request.url, baseUrl)
  const data =
    request.method === 'GET' && pathname === '/get' && !searchParams.has('userId')
      ? { users: [demoUser] }
      : demoResponses[`${request.method} ${pathname}`]
  response.writeHead(data ? 200 : 404, { 'content-type': 'application/json' })
  response.end(JSON.stringify(data ?? { error: 'No demo response for this request' }))
}

const demoServers = ['127.0.0.1', '::1'].map((host) => ({ host, server: createServer(serveDemo) }))

const request = (name, method, url, test) => ({
  name,
  request: { method, url: `{{baseUrl}}${url}` },
  event: [{ listen: 'test', script: { exec: test } }],
})

// The second request expects 201 from an endpoint that returns 200, to show a failure.
const orders = {
  info: {
    name: 'Orders API',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  item: [
    request('List orders', 'GET', '/orders', [
      "pm.test('returns the list', () => pm.response.to.have.status(200))",
    ]),
    request('Create an order', 'POST', '/orders', [
      "pm.test('returns 201 Created', () => pm.response.to.have.status(201))",
    ]),
    request('Track an order', 'GET', '/orders/1001', [
      "pm.test('finds the order', () => pm.expect(pm.response.json().id).to.eql('1001'))",
    ]),
  ],
}

const profile = await mkdtemp(join(tmpdir(), 'reqvane-shots-'))
let app

try {
  for (const { host, server } of demoServers) {
    const listening = once(server, 'listening')
    server.listen(demoPort, host)
    try {
      await listening
    } catch (error) {
      // Some hosts have only IPv4 loopback.
      if (host !== '::1' || !['EAFNOSUPPORT', 'EADDRNOTAVAIL'].includes(error.code)) throw error
    }
  }
  const demoUserUrl = `${baseUrl}/get?userId=${demoUser.id}`

  const env = { ...process.env }
  for (const name of Object.keys(env)) {
    if (/^(?:(?:all|https?|no)_proxy|electron_run_as_node|electron_renderer_url)$/i.test(name)) {
      delete env[name]
    }
  }
  app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: ['.', `--user-data-dir=${profile}`, '--no-proxy-server'],
    env,
  })

  await mkdir(output, { recursive: true })
  const page = await app.firstWindow()
  const session = await page.context().newCDPSession(page)
  const emulate = () =>
    session.send('Emulation.setDeviceMetricsOverride', {
      ...size,
      deviceScaleFactor: 2,
      mobile: false,
    })
  const shot = async (name, theme) => {
    await page.mouse.move(size.width - 1, size.height - 1)
    // Let toasts and transitions finish.
    await expect(page.locator('.toast')).toHaveCount(0, { timeout: 10_000 })
    await page.waitForTimeout(400)
    const { data } = await session.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(output, `${name}-${theme}.png`), Buffer.from(data, 'base64'))
    console.log(`${name}-${theme}.png`)
  }
  const useTheme = async (theme) => {
    if ((await page.locator('html').getAttribute('data-theme')) !== theme) {
      await page.getByRole('button', { name: 'Toggle light or dark theme' }).click()
    }
  }
  const dialog = page.getByRole('dialog', { name: 'Import' })
  // Import a real file through the file picker, so it behaves like a linked import.
  const file = join(profile, collectionName)
  await writeFile(file, JSON.stringify(orders, null, 2))
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, file)
  const openImport = async () => {
    await page.keyboard.press('ControlOrMeta+o')
    await dialog.getByLabel('Project').selectOption({ label: 'Project Alpha' })
  }

  const openEnvironment = (project, name) =>
    page
      .getByRole('complementary')
      .getByRole('region', { name: project, exact: true })
      .getByText(name, { exact: true })
      .click()
  const baseUrlField = page.getByLabel('Value 1', { exact: true })

  await emulate()
  await expect(page.getByLabel('Request URL')).toBeVisible()
  await page.getByRole('button', { name: 'Environments', exact: true }).click()
  for (const [project, names] of [
    ['Project Beta', ['Development']],
    ['Project Alpha', ['Development', 'Staging', 'Production']],
  ]) {
    for (const name of names) {
      await openEnvironment(project, name)
      await expect(page.getByLabel('Variable 1', { exact: true })).toHaveValue('baseUrl')
      await baseUrlField.fill(baseUrl)
      await page
        .getByRole('tab', { selected: true })
        .getByRole('button', { name: 'Close tab' })
        .click()
    }
  }
  await page.getByRole('button', { name: 'Collections', exact: true }).click()

  for (const theme of ['light', 'dark']) {
    await useTheme(theme)
    await openImport()
    await shot('import', theme)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
  }
  await openImport()
  await dialog.getByRole('button', { name: /^Import/ }).click()
  await expect(page.getByRole('status')).toContainText('Imported')

  for (const theme of ['light', 'dark']) {
    await useTheme(theme)
    await page.getByRole('button', { name: 'Collections', exact: true }).click()
    await page.getByText('Get a user', { exact: true }).first().click()
    await expect(page.getByText(demoUserUrl, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const response = page.getByRole('region', { name: 'Response' })
    await expect(response).toContainText('All 3 checks passed', {
      timeout: 60_000,
    })
    await expect(response.getByLabel('Response body')).toContainText(demoUser.name)
    await shot('request', theme)

    await page.getByRole('button', { name: 'Runs', exact: true }).click()
    await page.getByRole('button', { name: 'New run' }).click()
    await page.getByRole('button', { name: 'Clear' }).first().click()
    await page.getByRole('checkbox', { name: 'Users API' }).check()
    await page.getByRole('checkbox', { name: 'Orders API' }).check()
    await page.getByRole('button', { name: /^Run \d+ requests/ }).click()
    const report = page.getByRole('region', { name: 'Run results' })
    await expect(report).toContainText('1 of 9 requests failed', { timeout: 60_000 })
    await expect(report).toContainText('expected response to have status code 201 but got 200')
    await shot('run', theme)

    await page.getByRole('button', { name: 'Environments', exact: true }).click()
    await openEnvironment('Project Alpha', 'Production')
    await expect(baseUrlField).toHaveValue(baseUrl)
    await shot('environments', theme)

    await page.getByRole('button', { name: 'Collections', exact: true }).click()
    await page.getByText('Create a user', { exact: true }).first().click()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: 'Search requests and actions' }).fill('user')
    await shot('palette', theme)
    await page.keyboard.press('Escape')
  }

  const environment = join(profile, environmentName)
  await writeFile(
    environment,
    JSON.stringify({
      name: 'Orders staging',
      values: [{ key: 'baseUrl', value: baseUrl, enabled: true }],
    }),
  )
  await app.evaluate(
    ({ dialog, ipcMain }, { environment, collectionName, environmentName }) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [environment] })
      // The real configuration holds paths from this computer, which must not be published.
      const folder = 'C:\\Users\\you\\Documents\\api-tests\\'
      ipcMain.removeHandler('mcp:launch')
      ipcMain.handle('mcp:launch', () => ({
        command: 'C:\\Users\\you\\AppData\\Local\\Programs\\Reqvane\\Reqvane.exe',
        args: [
          'C:\\Users\\you\\AppData\\Local\\Programs\\Reqvane\\resources\\app.asar\\out\\main\\mcp.js',
          '--collection',
          `${folder}${collectionName}`,
          '--environment',
          `${folder}${environmentName}`,
          '--allow-write',
          '--allow-run',
        ],
        env: { ELECTRON_RUN_AS_NODE: '1' },
      }))
    },
    { environment, collectionName, environmentName },
  )
  await openImport()
  await dialog.getByRole('button', { name: /^Import/ }).click()
  await expect(page.getByRole('status')).toContainText('Imported')

  const aiTools = page.getByRole('dialog', { name: 'Connect AI tools' })
  for (const theme of ['light', 'dark']) {
    await useTheme(theme)
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: 'Search requests and actions' }).fill('Connect AI')
    await page.keyboard.press('Enter')
    const config = aiTools.getByLabel('AI tool configuration')
    await expect(config).toContainText(collectionName)
    await expect(config).toContainText(environmentName)
    await shot('ai-tools', theme)
    await aiTools.getByRole('button', { name: 'Close' }).last().click()
    await expect(aiTools).toBeHidden()
  }
} finally {
  try {
    await app?.close()
  } finally {
    await Promise.all([
      ...demoServers
        .filter(({ server }) => server.listening)
        .map(({ server }) => server[Symbol.asyncDispose]()),
      rm(profile, { recursive: true, force: true, maxRetries: 5 }),
    ])
  }
}
