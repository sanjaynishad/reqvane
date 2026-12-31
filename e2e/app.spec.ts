// Smoke tests against the packaged app. Run `pnpm package` first.
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { importCollection } from '../src/core/postman'
import type { AppState } from '../src/core/state'
import type { RunEvent, RunJob } from '../src/core/run'

const schema = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'

function executablePath(): string {
  const candidates = {
    win32: ['win-unpacked/Reqvane.exe'],
    darwin: ['mac-arm64', 'mac'].map((dir) => `${dir}/Reqvane.app/Contents/MacOS/Reqvane`),
    linux: ['linux-unpacked/reqvane'],
  }[process.platform as 'win32' | 'darwin' | 'linux']
  const found = candidates.map((path) => resolve('release', path)).find(existsSync)
  if (!found) throw new Error('Packaged app not found. Run `pnpm package` first.')
  return found
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function launch(
  options: { args?: string[]; userData?: string; env?: Record<string, string> } = {},
) {
  // Playwright's output folder is cleared on each run, so profiles do not pile up.
  const userData = options.userData ?? test.info().outputPath('user-data')
  const env = { ...process.env, ...options.env } as Record<string, string>
  for (const name of Object.keys(env)) {
    if (/^(https?|no)_proxy$/i.test(name) || name === 'ELECTRON_RUN_AS_NODE') delete env[name]
  }
  const app: ElectronApplication = await _electron.launch({
    executablePath: executablePath(),
    args: [`--user-data-dir=${userData}`, ...(options.args ?? [])],
    env,
    timeout: 20_000,
  })
  const page = await app.firstWindow()
  return { app, page, userData, close: () => app.close() }
}

/** Runs a job through the preload API. With `stopAfterRequest`, presses Stop mid-run. */
function run(page: Page, job: RunJob, stopAfterRequest = false): Promise<RunEvent[]> {
  return page.evaluate(
    ({ job, stopAfterRequest }) =>
      new Promise<RunEvent[]>((done) => {
        const id = crypto.randomUUID()
        const events: RunEvent[] = []
        const off = window.reqvane.onRunEvent((runId, event) => {
          if (runId !== id) return
          events.push(event)
          if (stopAfterRequest && event.type === 'request') void window.reqvane.stop(id)
          if (event.type === 'done') {
            off()
            done(events)
          }
        })
        void window.reqvane.run(id, job)
      }),
    { job, stopAfterRequest },
  )
}

const server = createServer((_request, response) => {
  response.setHeader('content-type', 'application/json')
  response.end('{"ok":true}')
})
let baseUrl: string

test.beforeAll(async () => {
  baseUrl = await listen(server)
})

test.afterAll(() => {
  server.close()
})

test('sends a request with passing checks and clears the console without losing the response', async () => {
  const app = await launch()
  const { page } = app
  try {
    await expect(page.getByRole('img', { name: 'Reqvane' })).toBeVisible()
    const requestUrl = page.getByLabel('Request URL')
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await requestUrl.fill(`${baseUrl}/first`)
    await send.click()

    const results = page.getByRole('region', { name: 'Response' })
    await expect(results).toContainText('All 3 checks passed')
    await expect(results).toContainText('200 OK')

    const toggle = page.getByRole('button', { name: /^Console/ })
    await expect(toggle).toHaveText('Console (1)')
    await toggle.click()
    const log = page.getByRole('log', { name: 'Console' })
    await expect(log).toContainText(`${baseUrl}/first`)
    const clear = page.getByRole('button', { name: 'Clear console' })
    await clear.click()
    await expect(log).toHaveText('Requests you send are logged here.')
    await expect(toggle).toHaveText('Console')
    await expect(clear).toBeDisabled()
    await expect(results).toContainText('All 3 checks passed')

    await requestUrl.fill(`${baseUrl}/second`)
    await send.click()
    await expect(log).toContainText(`${baseUrl}/second`)
    await expect(log).not.toContainText(`${baseUrl}/first`)
    await expect(toggle).toHaveText('Console (1)')
  } finally {
    await app.close()
  }
})

/** Drops files onto the window, as dragging them from a file manager would. */
function dropFiles(page: Page, files: string[]) {
  return page.evaluate((contents) => {
    const transfer = new DataTransfer()
    contents.forEach((content, index) =>
      transfer.items.add(new File([content], `${index}.json`, { type: 'application/json' })),
    )
    const event = new DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
    })
    document.querySelector('.reqvane-app')?.dispatchEvent(event)
    return { fileCount: transfer.files.length, defaultPrevented: event.defaultPrevented }
  }, files)
}

test('runs selected collections, shows what failed and why, and opens the failed request', async () => {
  const app = await launch()
  const { page } = app
  const collection = (name: string, items: unknown[]) =>
    JSON.stringify({ info: { name, schema }, item: items })
  const request = (name: string, path: string, expected: number) => ({
    name,
    request: { url: `${baseUrl}/${path}` },
    event: [
      {
        listen: 'test',
        script: {
          exec: [`pm.test('has status', () => pm.response.to.have.status(${expected}))`],
        },
      },
    ],
  })
  try {
    await expect(page.getByLabel('Request URL')).toBeVisible()
    const dropped = await dropFiles(page, [
      collection('First selected collection', [
        request('Passing request', 'pass', 200),
        request('Failing request', 'fail', 201),
      ]),
      collection('Second selected collection', [request('Passing again', 'pass', 200)]),
    ])
    expect(dropped).toEqual({ fileCount: 2, defaultPrevented: true })
    const dialog = page.getByRole('dialog', { name: 'Import' })
    await expect(dialog).toContainText('2 collections and 0 environments found.')
    await dialog.getByRole('button', { name: 'Import 2' }).click()
    await expect(page.getByRole('status')).toContainText('Imported 2 files')

    await page.getByRole('button', { name: 'Runs', exact: true }).click()
    await page.getByRole('button', { name: 'Clear' }).click()
    await page.getByRole('checkbox', { name: 'First selected collection' }).check()
    await page.getByRole('checkbox', { name: 'Second selected collection' }).check()
    await page.getByRole('button', { name: 'Run 3 requests' }).click()

    const report = page.getByRole('region', { name: 'Run results' })
    await expect(report).toContainText('1 of 3 requests failed')
    const failures = report.getByRole('region', { name: 'What failed, and why' })
    await expect(failures).toContainText('expected response to have status code 201 but got 200')
    await report
      .getByRole('group', { name: 'Filter run results' })
      .getByRole('button', { name: /Failed/ })
      .click()
    await expect(report.locator('.result-row')).toHaveCount(1)
    await failures.getByRole('button', { name: 'Open request' }).click()
    await expect(page.getByLabel('Request URL')).toHaveValue(`${baseUrl}/fail`)
    await expect(page.getByRole('region', { name: 'Response' })).toContainText(
      '1 of 1 checks failed',
    )
  } finally {
    await app.close()
  }
})

test('opens export through the keyboard palette and saves single and grouped Postman files', async () => {
  const { app, page, userData, close } = await launch()
  try {
    await expect(page.getByLabel('Request URL')).toBeVisible()
    const single = resolve(userData, 'chosen.json')
    await app.evaluate(
      ({ dialog }, { single, root }) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: single })
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] })
      },
      { single, root: userData },
    )
    await page.keyboard.press('ControlOrMeta+k')
    const search = page.getByRole('combobox', { name: 'Search requests and actions' })
    await search.fill('export')
    await expect(page.getByRole('option', { name: /Export collections/ })).toBeVisible()
    await search.press('Enter')

    const exporter = page.getByRole('dialog', { name: 'Export' })
    const alpha = exporter.locator('.export-group').first()
    await exporter.getByRole('button', { name: 'Clear' }).click()
    await alpha.getByRole('checkbox', { name: 'Environment: Development' }).check()
    await expect(
      exporter.getByRole('checkbox', { name: 'Include secret values' }),
    ).not.toBeChecked()
    await exporter.getByRole('button', { name: 'Export 1' }).click()
    await expect(page.getByRole('status')).toContainText(
      'Exported Development.postman_environment.json',
    )
    expect(JSON.parse(await readFile(single, 'utf8'))).toMatchObject({
      name: 'Development',
      values: [{ key: 'baseUrl' }, { key: 'apiToken', value: '' }, { key: 'userId' }],
    })

    await page.keyboard.press('ControlOrMeta+Shift+e')
    await alpha.getByRole('checkbox', { name: 'Environment: Development' }).check()
    await exporter.getByRole('button', { name: 'Export 2' }).click()
    await expect(page.getByRole('status')).toContainText('Exported 2 files')
    expect(
      JSON.parse(
        await readFile(
          resolve(userData, 'Project Alpha', 'Users API.postman_collection.json'),
          'utf8',
        ),
      ),
    ).toMatchObject({ info: { name: 'Users API', schema } })
    expect(
      JSON.parse(
        await readFile(
          resolve(userData, 'Project Alpha', 'Development.postman_environment.json'),
          'utf8',
        ),
      ),
    ).toMatchObject({ name: 'Development' })
  } finally {
    await close()
  }
})

test('a request draft can be configured, sent, inspected, and saved', async () => {
  const app = await launch()
  const { page } = app
  try {
    await expect(page.getByLabel('Request URL')).toBeVisible()
    await page.getByRole('button', { name: 'New request' }).click()
    await page.getByLabel('Method').selectOption('POST')
    await page.getByLabel('Request URL').fill(baseUrl)
    const requestTabs = page.getByRole('tablist', { name: 'Request details' })

    await requestTabs.getByRole('tab', { name: 'Headers' }).click()
    await page.getByLabel('Key 1').fill('x-reqvane-e2e')
    await page.getByLabel('Value 1').fill('builder')

    await requestTabs.getByRole('tab', { name: 'Body' }).click()
    await page.getByRole('radio', { name: 'Raw' }).check()
    await page.getByRole('textbox', { name: 'Request body' }).fill('from request builder')

    await requestTabs.getByRole('tab', { name: /Checks/ }).click()
    await page.getByRole('button', { name: 'Status code is' }).click()
    await page.getByRole('button', { name: 'JSON value equals' }).click()
    await page.getByLabel('path, e.g. items[0].title').fill('ok')
    await page.getByLabel('Expected value').last().fill('true')
    await page.getByRole('button', { name: 'Send', exact: true }).click()

    const response = page.getByRole('region', { name: 'Response' })
    await expect(response).toContainText('All 2 checks passed')
    await expect(response).toContainText('"ok": true')
    await response.getByRole('button', { name: 'Raw' }).click()
    await expect(response).toContainText('{"ok":true}')
    await response.getByRole('tab', { name: 'Headers' }).click()
    await expect(response).toContainText('application/json')

    await page.getByRole('button', { name: /Save to collection/ }).click()
    const save = page.getByRole('dialog', { name: 'Save to collection' })
    await save.getByLabel('Request name').fill('Saved from draft')
    await save.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByRole('treeitem', { name: /Saved from draft/ })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('variable warnings ignore commented-out pre-request code', async () => {
  const { page, close } = await launch()
  try {
    const url = `${baseUrl}/?color={{shade}}&size={{dimension}}`
    await page.getByLabel('Request URL').fill(url)
    await page.getByRole('tab', { name: 'Scripts' }).click()
    const missing = page.locator('.url-highlight .var.missing')
    const request = page.getByRole('region', { name: 'Request', exact: true })
    const script = page.getByLabel('Pre-request script')
    const setter = "pm.variables.set('shade', 'blue')"
    await expect(missing).toHaveText(['{{shade}}', '{{dimension}}'])

    await script.fill(setter)
    await expect(missing).toHaveText(['{{dimension}}'])
    await expect(page.locator('.url-highlight .var')).toHaveText(['{{shade}}', '{{dimension}}'])
    await expect(page.getByLabel('Request URL')).toHaveValue(url)

    await script.fill(`// ${setter}`)
    await expect(missing).toHaveText(['{{shade}}', '{{dimension}}'])
    await expect(request.getByText(/Not defined in/)).toContainText('{{shade}}')
  } finally {
    await close()
  }
})

test('missing variables are explained, environments switch, and delete can be undone', async () => {
  const app = await launch()
  const { page } = app
  try {
    await expect(page.getByLabel('Request URL')).toBeVisible()
    await page.getByRole('button', { name: /^Environment for Project Alpha/ }).click()
    await page.getByRole('menuitem', { name: 'No environment' }).click()
    const request = page.getByRole('region', { name: 'Request', exact: true })
    await expect(request).toContainText('Not defined in No environment')
    await request.getByRole('button', { name: 'Choose environment' }).click()
    await page.getByRole('menuitem', { name: 'Staging' }).click()
    await expect(request).not.toContainText('Not defined in')

    const row = page.getByRole('treeitem', { name: /Health check/ })
    await row.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await expect(row).toHaveCount(0)
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(row).toBeVisible()
  } finally {
    await app.close()
  }
})

test('Explorer selects visible rows and deletes a mixed selection with one undo', async () => {
  const { page, close } = await launch()
  try {
    const tree = page.getByRole('tree', { name: 'Collections' })
    const selection = page.getByRole('group', { name: 'Explorer selection' })
    const row = (name: RegExp) => tree.getByRole('treeitem', { name })
    const list = row(/List users/)
    const user = row(/Get a user/)
    const create = row(/Create a user/)
    const health = row(/Health check/)
    const archive = row(/^Archive\b/i).filter({ has: page.getByText('Archive', { exact: true }) })
    const nested = row(/Archive a report/)

    await row(/Project Beta/).click()
    const order = await tree.locator('.name').allTextContents()
    await list.click()
    await create.click({ modifiers: ['ControlOrMeta'] })
    await expect(selection).toContainText('2 selected')
    await expect(create).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByLabel('Request URL')).toHaveValue('{{baseUrl}}/get?limit=20&sort=name')
    await create.click({ modifiers: ['ControlOrMeta'] })
    await expect(create).toHaveAttribute('aria-selected', 'false')

    await list.click()
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+ArrowDown')
    await expect(create).toBeFocused()
    await expect(selection).toContainText('3 selected')
    await page.keyboard.press('Shift+ArrowUp')
    await expect(user).toBeFocused()
    await expect(selection).toContainText('2 selected')
    await expect(create).toHaveAttribute('aria-selected', 'false')
    await health.click({ modifiers: ['Shift'] })
    await expect(selection).toContainText('6 selected')

    const filter = page.getByRole('textbox', { name: 'Filter requests' })
    await filter.fill('Get a user')
    await expect(user).toHaveAttribute('aria-selected', 'true')
    await expect(selection).toHaveCount(0)
    await user.focus()
    await page.keyboard.press('ControlOrMeta+a')
    await expect(selection).toContainText('3 selected')
    await page.keyboard.press('Escape')
    await expect(selection).toHaveCount(0)
    await filter.clear()
    await expect(list).toHaveAttribute('aria-selected', 'false')

    await health.click()
    await archive.click({ modifiers: ['ControlOrMeta'] })
    await nested.click({ modifiers: ['ControlOrMeta'] })
    await page.keyboard.press('Space')
    await expect(nested).toHaveAttribute('aria-selected', 'false')
    await page.keyboard.press('Space')
    await expect(selection).toContainText('3 selected')
    await expect(
      selection.getByRole('button', { name: 'Move selected collections' }),
    ).toBeDisabled()
    await page.keyboard.press('Delete')
    const confirm = page.getByRole('dialog', { name: 'Delete 2 items?' })
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(nested).toBeVisible()
    await expect(selection).toContainText('3 selected')

    await archive.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete selection…' }).click()
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(health).toHaveCount(0)
    await expect(archive).toHaveCount(0)
    await expect(page.getByRole('tab', { name: /Health check/ })).toHaveCount(0)
    await expect(list).toBeVisible()
    await expect(selection).toHaveCount(0)
    const deleted = page.locator('.toast').filter({ hasText: 'Deleted 2 items' })
    await deleted.getByRole('button', { name: 'Undo' }).click()
    await expect(nested).toBeVisible()
    await expect.poll(() => tree.locator('.name').allTextContents()).toEqual(order)

    const beta = row(/Project Beta/)
    const reports = row(/Reports API/)
    const users = row(/Users API/)
    for (const item of [beta, reports, users]) await item.click({ modifiers: ['ControlOrMeta'] })
    await selection.getByRole('button', { name: 'Delete' }).click()
    await expect(confirm).toContainText('Project Beta, Users API')
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(beta).toHaveCount(0)
    await expect(users).toHaveCount(0)
    await deleted.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => tree.locator('.name').allTextContents()).toEqual(order)
  } finally {
    await close()
  }
})

test('Explorer moves selected linked collections between projects without breaking file sync', async () => {
  const { app, page, userData, close } = await launch()
  const paths = ['linked-a', 'linked-b'].map((name) => resolve(userData, `${name}.json`))
  const contents = ['Library A', 'Library B'].map((name) =>
    JSON.stringify({ info: { name, schema }, item: [] }),
  )
  try {
    await expect(page.getByLabel('Request URL')).toBeVisible()
    await Promise.all(paths.map((path, index) => writeFile(path, contents[index])))
    await app.evaluate(({ dialog }, filePaths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths })
    }, paths)
    await page.keyboard.press('ControlOrMeta+o')
    const importer = page.getByRole('dialog', { name: 'Import' })
    await importer
      .getByRole('combobox', { name: 'Project' })
      .selectOption({ label: 'Project Alpha' })
    await importer.getByRole('button', { name: 'Import 2' }).click()

    const tree = page.getByRole('tree', { name: 'Collections' })
    const a = tree.getByRole('treeitem', { name: /^Library A/ })
    const b = tree.getByRole('treeitem', { name: /^Library B/ })
    const selection = page.getByRole('group', { name: 'Explorer selection' })
    await expect(a.getByRole('img', { name: 'Linked file is in sync' })).toBeVisible()
    await expect(b.getByRole('img', { name: 'Linked file is in sync' })).toBeVisible()
    const projectContents = async () => {
      const state: AppState = JSON.parse(await readFile(resolve(userData, 'state.json'), 'utf8'))
      return state.projects.map((project) => ({
        name: project.name,
        collections: project.collections.map(({ name }) => name),
      }))
    }

    await a.click({ modifiers: ['ControlOrMeta'] })
    await b.click({ modifiers: ['ControlOrMeta'] })
    await expect(selection).toContainText('2 selected')
    await selection.getByRole('button', { name: 'Move selected collections' }).click()
    const mover = page.getByRole('dialog', { name: 'Move 2 collections' })
    await mover.getByRole('combobox', { name: 'Project' }).selectOption({ label: 'No project' })
    await mover.getByRole('button', { name: 'Move', exact: true }).click()
    await expect(tree.getByText('Not in a project', { exact: true })).toBeVisible()
    await expect.poll(projectContents).toEqual([
      { name: 'Project Alpha', collections: ['Users API'] },
      { name: 'Project Beta', collections: ['Reports API'] },
      { name: 'Not in a project', collections: ['Library A', 'Library B'] },
    ])

    await a.dragTo(tree.getByRole('treeitem', { name: /^Project Beta/ }))
    await expect.poll(projectContents).toEqual([
      { name: 'Project Alpha', collections: ['Users API'] },
      { name: 'Project Beta', collections: ['Reports API', 'Library A', 'Library B'] },
      { name: 'Not in a project', collections: [] },
    ])
    await expect(b.getByRole('img', { name: 'Linked file is in sync' })).toBeVisible()
    await page
      .locator('.toast')
      .filter({ hasText: 'Moved 2 collections to Project Beta' })
      .getByRole('button', { name: 'Undo' })
      .click()
    await expect.poll(projectContents).toContainEqual({
      name: 'Not in a project',
      collections: ['Library A', 'Library B'],
    })
    expect(await Promise.all(paths.map((path) => readFile(path, 'utf8')))).toEqual(contents)

    await selection.getByRole('button', { name: 'Clear selection' }).click()
    await b.click({ modifiers: ['ControlOrMeta'] })
    await tree.getByRole('treeitem', { name: /^Users API/ }).click({ modifiers: ['ControlOrMeta'] })
    await selection.getByRole('button', { name: 'Move selected collections' }).click()
    await expect(mover.getByRole('button', { name: 'Move', exact: true })).toBeDisabled()
    await mover.getByRole('combobox', { name: 'Project' }).selectOption({ label: 'New project…' })
    await mover.getByRole('textbox', { name: 'Project name' }).fill('Shared API')
    await mover.getByRole('button', { name: 'Move', exact: true }).click()
    await expect.poll(projectContents).toContainEqual({
      name: 'Shared API',
      collections: ['Users API', 'Library B'],
    })
    await writeFile(paths[1], contents[1].replace('Library B', 'Library B on disk'))
    await expect(tree.getByRole('treeitem', { name: /^Library B on disk/ })).toBeVisible()
  } finally {
    await close()
  }
})

test('first launch shows the sample project and shell controls work', async () => {
  const app = await launch()
  try {
    await expect(app.page.getByLabel('Request URL')).toHaveValue(
      '{{baseUrl}}/get?limit=20&sort=name',
    )
    await expect(
      app.page.getByRole('button', { name: 'Environment for Project Alpha: Development' }),
    ).toBeVisible()
    const shell = app.page.locator('.reqvane-app')
    const theme = await shell.getAttribute('data-theme')
    await app.page.getByRole('button', { name: 'Toggle light or dark theme' }).click()
    await expect(shell).toHaveAttribute('data-theme', theme === 'dark' ? 'light' : 'dark')

    const sidebarResizer = app.page.getByRole('separator', { name: 'Resize sidebar' })
    await sidebarResizer.focus()
    await app.page.keyboard.press('ArrowRight')
    await expect(sidebarResizer).toHaveAttribute('aria-valuenow', '312')
  } finally {
    await app.close()
  }
})

test('dragging a Postman collection into the shell imports it', async () => {
  const app = await launch()
  const collection = {
    info: { name: 'Imported smoke collection', schema },
    item: [{ name: 'Ping', request: { method: 'GET', url: 'http://127.0.0.1/ping' } }],
  }
  try {
    await expect(app.page.getByLabel('Request URL')).toBeVisible()
    const dropped = await dropFiles(app.page, [JSON.stringify(collection)])
    expect(dropped).toEqual({ fileCount: 1, defaultPrevented: true })
    await app.page
      .getByRole('dialog', { name: 'Import' })
      .getByRole('button', { name: 'Import 1' })
      .click()
    await expect(app.page.getByRole('treeitem', { name: /GET Ping/ })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('linked collection edits are written back to the imported file', async () => {
  const { app, page, userData, close } = await launch()
  const linkedPath = resolve(userData, 'linked.postman_collection.json')
  const contents = (name: string) =>
    JSON.stringify({ info: { name, schema }, item: [] }, null, '\t')
  await writeFile(linkedPath, contents('Linked collection'))
  try {
    await expect(page.getByLabel('Request URL')).toBeVisible()
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, linkedPath)
    await page.keyboard.press('ControlOrMeta+o')
    const dialog = page.getByRole('dialog', { name: 'Import' })
    await expect(dialog.getByLabel('Keep imported files in sync on disk')).toBeChecked()
    await dialog.getByRole('button', { name: 'Import 1' }).click()
    const row = (name: string) => page.locator('.tree-row.collection').filter({ hasText: name })
    const linkedRow = row('Linked collection')
    await expect(linkedRow).toBeVisible()
    await expect(linkedRow.getByRole('img', { name: 'Linked file is in sync' })).toBeVisible()
    await linkedRow.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    const rename = page.getByRole('dialog', { name: 'Rename' })
    await rename.getByLabel('Name').fill('Edited in Reqvane')
    await rename.getByRole('button', { name: 'Rename', exact: true }).click()
    await expect
      .poll(async () => JSON.parse(await readFile(linkedPath, 'utf8')).info.name)
      .toBe('Edited in Reqvane')

    await writeFile(linkedPath, contents('Edited on disk'))
    await expect(row('Edited on disk')).toBeVisible()
    await writeFile(linkedPath, contents('Edited again on disk'))
    await expect(row('Edited again on disk')).toBeVisible()

    await row('Edited again on disk').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    const conflictRename = page.getByRole('dialog', { name: 'Rename' })
    await conflictRename.getByLabel('Name').fill('Local conflict')
    await conflictRename.getByRole('button', { name: 'Rename', exact: true }).click()
    await writeFile(linkedPath, contents('Disk conflict'))
    const conflictRow = row('Local conflict')
    await expect(conflictRow.getByRole('img', { name: /Linked file conflict/ })).toBeVisible()
    expect(JSON.parse(await readFile(linkedPath, 'utf8')).info.name).toBe('Disk conflict')
    await conflictRow.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Load changes from disk' }).click()
    await expect(row('Disk conflict')).toBeVisible()
  } finally {
    await close()
  }
})

test('Connect AI tools shares linked files through a working MCP configuration', async () => {
  const codexHome = test.info().outputPath('codex')
  const copilotHome = test.info().outputPath('copilot')
  await mkdir(codexHome, { recursive: true })
  await writeFile(resolve(codexHome, 'config.toml'), 'model = "o3"\n')
  const { app, page, userData, close } = await launch({
    env: { CODEX_HOME: codexHome, COPILOT_HOME: copilotHome },
  })
  const linkedPath = resolve(userData, 'shared.postman_collection.json')
  await writeFile(
    linkedPath,
    JSON.stringify({
      info: { name: 'Shared', schema },
      item: [{ name: 'Ping', request: { method: 'GET', url: 'http://127.0.0.1:9/ping' } }],
    }),
  )
  try {
    await expect(page.getByLabel('Request URL')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByLabel('Search requests and actions').fill('Connect AI')
    await page.keyboard.press('Enter')
    let dialog = page.getByRole('dialog', { name: 'Connect AI tools' })
    await expect(dialog.getByText(/Only collections kept in sync/)).toBeVisible()
    await page.keyboard.press('Escape')

    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, linkedPath)
    await page.keyboard.press('ControlOrMeta+o')
    await page
      .getByRole('dialog', { name: 'Import' })
      .getByRole('button', { name: 'Import 1' })
      .click()
    await expect(page.locator('.tree-row.collection').filter({ hasText: 'Shared' })).toBeVisible()

    await page.keyboard.press('ControlOrMeta+k')
    await page.getByLabel('Search requests and actions').fill('Connect AI')
    await page.keyboard.press('Enter')
    dialog = page.getByRole('dialog', { name: 'Connect AI tools' })
    await expect(dialog.getByLabel('Collection: Shared')).toBeChecked()
    await expect(dialog.getByLabel('Edit tests')).not.toBeChecked()
    await expect(dialog.getByLabel('Send requests')).not.toBeChecked()
    await dialog.getByLabel('Edit tests').check()
    await dialog.getByLabel('Send requests').uncheck()
    await dialog.getByRole('button', { name: 'Codex', exact: true }).click()
    await expect(dialog.getByLabel('AI tool configuration')).toContainText('[mcp_servers.reqvane]')
    await dialog.getByRole('button', { name: 'Add to Codex' }).click()
    await expect(page.getByText(/Added Reqvane to Codex/)).toBeVisible()
    const codexConfig = await readFile(resolve(codexHome, 'config.toml'), 'utf8')
    expect(codexConfig).toMatch(/^model = "o3"\n\n\[mcp_servers\.reqvane\]/)
    expect(codexConfig).toContain(JSON.stringify(linkedPath))

    await dialog.getByRole('button', { name: 'Copilot CLI', exact: true }).click()
    await dialog.getByRole('button', { name: 'Add to Copilot CLI' }).click()
    await expect(page.getByText(/Added Reqvane to Copilot CLI/)).toBeVisible()
    const copilotConfig = JSON.parse(
      await readFile(resolve(copilotHome, 'mcp-config.json'), 'utf8'),
    ) as { mcpServers: { reqvane: { args: string[] } } }
    expect(copilotConfig.mcpServers.reqvane.args).toContain(linkedPath)

    await app.evaluate(({ shell }) => {
      const opened: string[] = []
      ;(globalThis as { opened?: string[] }).opened = opened
      shell.openExternal = async (url: string) => void opened.push(url)
    })
    await dialog.getByRole('button', { name: 'VS Code', exact: true }).click()
    await dialog.getByRole('button', { name: 'Add to VS Code' }).click()
    await expect(page.getByText('Opened VS Code')).toBeVisible()
    const opened = await app.evaluate(() => (globalThis as { opened?: string[] }).opened ?? [])
    expect(opened).toHaveLength(1)
    expect(opened[0]).toMatch(/^vscode:mcp\/install\?/)
    const installed = JSON.parse(decodeURIComponent(opened[0].split('?')[1])) as { args: string[] }
    expect(installed.args).toContain(linkedPath)
    const config = JSON.parse(
      (await dialog.getByLabel('AI tool configuration').textContent()) ?? '',
    ) as { servers: { reqvane: { command: string; args: string[]; env: Record<string, string> } } }
    const server = config.servers.reqvane
    expect(server.args).toContain(linkedPath)
    expect(server.args).toContain('--allow-write')
    expect(server.args).not.toContain('--allow-run')

    const client = new Client({ name: 'e2e', version: '0.0.0' })
    await client.connect(
      new StdioClientTransport({
        command: server.command,
        args: server.args,
        env: { ...(process.env as Record<string, string>), ...server.env },
        stderr: 'ignore',
      }),
    )
    try {
      const tools = (await client.listTools()).tools.map((tool) => tool.name)
      expect(tools).toContain('update_tests')
      expect(tools).not.toContain('run')
      const result = await client.callTool({ name: 'list_collections', arguments: {} })
      const listed = JSON.parse((result.content as { text: string }[])[0].text)
      expect(listed.collections[0]).toMatchObject({ name: 'Shared', path: linkedPath })
    } finally {
      await client.close()
    }
  } finally {
    await close()
  }
})

test('state saves through IPC and is available after restarting', async () => {
  const state: AppState = {
    version: 1,
    projects: [{ id: 'saved-project', name: 'Saved project', collections: [], environments: [] }],
  }
  const first = await launch()
  try {
    const loaded = await first.page.evaluate(() => window.reqvane.loadState())
    expect(loaded.state.projects[0].name).toBe('Project Alpha')
    await first.page.evaluate((nextState) => window.reqvane.saveState(nextState), state)
    expect(await first.page.evaluate(() => window.reqvane.loadState())).toEqual({ state })
  } finally {
    await first.close()
  }

  const restarted = await launch({ userData: first.userData })
  try {
    const loaded = await restarted.page.evaluate(() => window.reqvane.loadState())
    expect(loaded.state).toEqual(state)
  } finally {
    await restarted.close()
  }
})

test('Stop ends a script that never returns, and the next run still works', async () => {
  const app = await launch()
  const collection = (...exec: string[]) =>
    importCollection({
      info: { name: 'c', schema },
      item: [
        {
          id: 'only',
          name: 'only',
          request: { url: baseUrl },
          event: [{ listen: 'test', script: { exec } }],
        },
      ],
    })
  try {
    const stopped = await run(app.page, { collection: collection('while (true) {}') }, true)
    expect(stopped.at(-1)).toEqual({ type: 'done', error: 'Run stopped' })

    const nextCollection = collection(
      "const moment = require('moment')",
      "pm.test('moment loads', () => pm.expect(moment.utc(0).year()).to.equal(1970))",
    )
    const next = await run(app.page, {
      itemId: nextCollection.items[0].id,
      collection: nextCollection,
    })
    expect(next).toContainEqual(
      expect.objectContaining({ type: 'assertion', name: 'moment loads', passed: true }),
    )
  } finally {
    await app.close()
  }
})

test('requests go through the system proxy', async () => {
  const seen: string[] = []
  const proxy = createServer((request, response) => {
    seen.push(request.url!)
    response.end('via proxy')
  })
  const proxyUrl = await listen(proxy)
  const app = await launch({ args: [`--proxy-server=${proxyUrl}`] })
  try {
    const events = await run(app.page, {
      collection: {
        id: 'proxy-test',
        name: 'Proxy test',
        items: [
          {
            kind: 'request',
            id: 'proxied',
            name: 'proxied',
            request: { url: 'http://reqvane.invalid/ping' },
          },
        ],
      },
    })

    expect(events[0]).toMatchObject({ type: 'request', status: 200 })
    expect(seen).toContain('http://reqvane.invalid/ping')
  } finally {
    await app.close()
    proxy.close()
  }
})
