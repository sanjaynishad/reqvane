import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exportPostman } from '../core/postman'
import type { ExportSelection } from '../core/run'
import { parseAppState } from '../core/state'

function safeName(name: string, fallback: string): string {
  const trimmed = name
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, '_')
    .slice(0, 100)
    .trim()
  const stem = trimmed.replace(/[. ]+$/, '') || fallback
  return /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(stem) ? `_${stem}` : stem
}

export function prepareExport(selection: ExportSelection) {
  if (typeof selection?.includeSecrets !== 'boolean') throw new Error('Invalid export options.')
  const { projects } = parseAppState({ version: 1, projects: selection.projects })
  const groups = projects.map((project) => ({
    /** `null` writes into the chosen folder itself. */
    name: project.ungrouped ? null : safeName(project.name, 'Project'),
    files: [...project.collections, ...project.environments].map((item) => ({
      name: safeName(item.name, 'Untitled'),
      suffix: 'items' in item ? '.postman_collection.json' : '.postman_environment.json',
      content: `${exportPostman(item, selection.includeSecrets)}\n`,
    })),
  }))
  const files = groups.flatMap((group) => group.files)
  if (!files.length) throw new Error('Select at least one collection or environment to export.')
  return { groups, files }
}

export function exportFileName(file: ReturnType<typeof prepareExport>['files'][number]) {
  return file.name + file.suffix
}

const exists = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 'EEXIST'

async function createFolder(root: string, name: string): Promise<string> {
  for (let index = 1; ; index++) {
    const directory = join(root, index === 1 ? name : `${name} (${index})`)
    try {
      await mkdir(directory)
      return directory
    } catch (error) {
      if (!exists(error)) throw error
    }
  }
}

export async function writeExportFolder(
  root: string,
  groups: ReturnType<typeof prepareExport>['groups'],
) {
  for (const { name, files } of groups) {
    if (!files.length) continue
    const directory = name === null ? root : await createFolder(root, name)
    const names = new Set<string>()
    for (const file of files) {
      let filename = exportFileName(file)
      for (let index = 2; ; index++) {
        if (!names.has(filename.toLowerCase())) {
          try {
            await writeFile(join(directory, filename), file.content, { flag: 'wx' })
            break
          } catch (error) {
            if (!exists(error)) throw error
          }
        }
        filename = `${file.name} (${index})${file.suffix}`
      }
      names.add(filename.toLowerCase())
    }
  }
}
