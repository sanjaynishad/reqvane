const { execFileSync } = require('node:child_process')
const { readFileSync, readdirSync, writeFileSync } = require('node:fs')
const { dirname, join, resolve } = require('node:path')

const root = resolve(__dirname, '..')
const pnpm = process.env.npm_execpath
if (!pnpm) throw new Error('Run the notice generator through pnpm.')
const [command, ...prefix] = /\.(?:cjs|mjs|js)$/i.test(pnpm) ? [process.execPath, pnpm] : [pnpm]

const [project] = JSON.parse(
  execFileSync(command, [...prefix, 'list', '--prod', '--depth', 'Infinity', '--json'], {
    cwd: root,
    encoding: 'utf8',
  }),
)
const packages = new Map()
const visited = new Set()

function visit(dependencies = {}) {
  for (const { path, dependencies: children, optionalDependencies } of Object.values(
    dependencies,
  )) {
    if (!path) throw new Error('An installed dependency is missing its package path.')
    const manifest = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))
    packages.set(`${manifest.name}@${manifest.version}`, { path, manifest })
    if (visited.has(path)) continue
    visited.add(path)
    visit(children)
    visit(optionalDependencies)
  }
}

visit(project.dependencies)
visit(project.optionalDependencies)
// Tailwind emits CSS at build time rather than appearing as a bundled JavaScript module.
visit({ tailwindcss: { path: dirname(require.resolve('tailwindcss/package.json')) } })

const sections = [
  'Reqvane third-party notices',
  'Electron and Chromium notices ship separately with the Electron runtime.',
  readFileSync(join(root, 'out', 'renderer', 'THIRD-PARTY-UI.md'), 'utf8').trim(),
  '# Runtime packages and generated styles',
]

for (const name of [...packages.keys()].sort()) {
  const { path, manifest } = packages.get(name)
  const notices = readdirSync(path, { withFileTypes: true })
    .filter(
      (file) => file.isFile() && /^(licen[cs]e|copying|copyright|notice)([._-]|$)/i.test(file.name),
    )
    .map((file) => file.name)
    .sort()
  sections.push(
    [
      `## ${name} (${manifest.license ?? 'see package documentation'})`,
      ...notices.map(
        (filename) => `${filename}\n${readFileSync(join(path, filename), 'utf8').trim()}`,
      ),
    ].join('\n\n'),
  )
}

writeFileSync(join(root, 'out', 'THIRD-PARTY-NOTICES.txt'), `${sections.join('\n\n')}\n`)
