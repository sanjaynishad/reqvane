import { javascriptLanguage } from '@codemirror/lang-javascript'
import type { Collection, Environment, RequestAuth, RequestDefinition } from './model'
import { previewVariables } from './variables'

/** Names that scripts set, so a `{{name}}` they provide isn't reported as missing. */
export function scriptVariableNames(scripts: string[]): string[] {
  const pattern =
    /^pm\.(?:variables|environment|collectionVariables|globals)\.set\(\s*['"`]([^'"`]+)['"`]/
  const names: string[] = []
  for (const script of scripts) {
    javascriptLanguage.parser.parse(script).iterate({
      enter({ name, from, to }) {
        if (name !== 'CallExpression') return
        const match = pattern.exec(script.slice(from, to))
        if (match) names.push(match[1])
      },
    })
  }
  return names
}

/** The `{{names}}` a request uses that neither the environment nor the collection defines. */
export function unresolvedVariables(
  request: RequestDefinition,
  auth: RequestAuth | undefined,
  options: {
    environment?: Pick<Environment, 'variables'>
    collection?: Pick<Collection, 'variables'>
    scripts?: string[]
  },
): string[] {
  const enabled = (rows: { key: string; value: string; disabled?: boolean }[] = []) =>
    rows.filter((row) => !row.disabled).flatMap((row) => [row.key, row.value])
  const body = request.body
  const text = [
    request.url ?? '',
    ...enabled(request.headers),
    ...(body?.mode === 'raw' ? [body.raw] : []),
    ...(body?.mode === 'graphql' ? [body.query, body.variables] : []),
    ...(body?.mode === 'urlencoded' || body?.mode === 'formdata' ? enabled(body.fields) : []),
    ...(auth ? Object.values(auth) : []),
  ].join('\n')
  const provided = new Set(scriptVariableNames(options.scripts ?? []))
  return previewVariables(text, options).unresolved.filter((name) => !provided.has(name))
}
