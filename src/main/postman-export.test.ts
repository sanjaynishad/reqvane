import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { importCollection, importEnvironment } from '../core/postman'
import { exportFileName, prepareExport, writeExportFolder } from './postman-export'

test('redacts marked secrets without changing source data and supports explicit opt-in', () => {
  const collection = importCollection({
    info: {
      name: 'Example',
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    variable: [{ key: 'token', type: 'secret', value: 'sample-token' }],
    item: [
      {
        name: 'Nested',
        item: [],
        variable: [{ key: 'nested', type: 'secret', value: 'sample-nested' }],
      },
    ],
  })
  const environment = importEnvironment({
    name: 'Local',
    values: [
      { key: 'token', type: 'secret', value: 'sample-token', enabled: false },
      { key: 'host', value: 'localhost' },
    ],
  })
  const projects = [
    { id: 'project', name: 'Example', collections: [collection], environments: [environment] },
  ]
  const [collectionFile, environmentFile] = prepareExport({ projects, includeSecrets: false }).files
  expect(JSON.parse(collectionFile.content)).toMatchObject({
    variable: [{ key: 'token', type: 'secret', value: '' }],
    item: [{ variable: [{ key: 'nested', type: 'secret', value: '' }] }],
  })
  expect(JSON.parse(environmentFile.content).values).toEqual([
    { key: 'token', type: 'secret', value: '', enabled: false },
    { key: 'host', value: 'localhost' },
  ])
  const included = prepareExport({ projects, includeSecrets: true }).files
  expect(JSON.parse(included[1].content).values[0].value).toBe('sample-token')
  expect(JSON.parse(included[0].content).item[0].variable[0].value).toBe('sample-nested')
})

test('writes collections outside a project into the chosen folder without overwriting', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reqvane-export-'))
  try {
    await writeFile(join(root, 'Dev.postman_environment.json'), 'keep')
    const { groups } = prepareExport({
      projects: [
        {
          id: 'loose',
          name: 'Not in a project',
          ungrouped: true,
          collections: [],
          environments: [importEnvironment({ name: 'Dev', values: [] })],
        },
      ],
      includeSecrets: false,
    })
    await writeExportFolder(root, groups)
    expect((await readdir(root)).sort()).toEqual([
      'Dev (2).postman_environment.json',
      'Dev.postman_environment.json',
    ])
    expect(await readFile(join(root, 'Dev.postman_environment.json'), 'utf8')).toBe('keep')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('exports duplicate names into a new project folder without overwriting existing files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reqvane-export-'))
  try {
    await mkdir(join(root, 'Project'))
    const environments = ['../dev', '../DEV', 'CON'].map((name) =>
      importEnvironment({ name, values: [] }),
    )
    const { groups, files } = prepareExport({
      projects: [{ id: 'project', name: '..', collections: [], environments }],
      includeSecrets: false,
    })
    expect(exportFileName(files[2])).toBe('_CON.postman_environment.json')
    await writeExportFolder(root, groups)
    expect(await readdir(join(root, 'Project'))).toEqual([])
    const folder = join(root, 'Project (2)')
    expect((await readdir(folder)).sort()).toEqual([
      '.._DEV (2).postman_environment.json',
      '.._dev.postman_environment.json',
      '_CON.postman_environment.json',
    ])
    expect(
      JSON.parse(await readFile(join(folder, '.._dev.postman_environment.json'), 'utf8')).name,
    ).toBe('../dev')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
