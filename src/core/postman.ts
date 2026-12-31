import { z } from 'zod'
import { withSimpleChecks } from './postman-checks'
import { postmanUrl, queryParameters, urlWithParameters } from './url'
import type {
  Collection,
  CollectionItem,
  Environment,
  IdFactory,
  RequestAuth,
  RequestBody,
  RequestHeader,
  RequestItem,
  Scripts,
  SourceFields,
  Variable,
} from './model'

const schemaUrl = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'

const variableSchema = z.looseObject({
  key: z.string().optional(),
  value: z.unknown().optional(),
  enabled: z.boolean().optional(),
  disabled: z.boolean().optional(),
})
const requestSchema = z.union([
  z.string(),
  z.looseObject({
    method: z.string().optional(),
    url: z.union([z.string(), z.looseObject({ raw: z.string().optional() })]).optional(),
  }),
])
const requestHeaderSchema = z.looseObject({
  key: z.string(),
  value: z.string().optional(),
  disabled: z.boolean().optional(),
  description: z.unknown().optional(),
})

const formFieldSchema = z.looseObject({
  key: z.string(),
  value: z.string().optional(),
  disabled: z.boolean().optional(),
  description: z.unknown().optional(),
  type: z.string().optional(),
  src: z.unknown().optional(),
})

interface PostmanItem extends Record<string, unknown> {
  name?: string
  item?: PostmanItem[]
  request?: z.infer<typeof requestSchema>
}

const itemSchema: z.ZodType<PostmanItem> = z.lazy(() =>
  z
    .looseObject({
      name: z.string().optional(),
      item: z.array(itemSchema).optional(),
      request: requestSchema.optional(),
    })
    .refine((item) => (item.item === undefined) !== (item.request === undefined), {
      message: 'expected either a request or a folder with items',
    }),
)

const collectionSchema = z.looseObject({
  info: z.looseObject({
    name: z.string(),
    schema: z.string().regex(/(?:^|\/)collection\/v2\.1\.0\/collection\.json(?:$|[?#])/, {
      message: 'must reference the Postman Collection v2.1 schema',
    }),
  }),
  item: z.array(itemSchema),
  variable: z.array(variableSchema).optional(),
})

const environmentSchema = z.looseObject({
  name: z.string(),
  values: z.array(variableSchema.extend({ key: z.string() })),
})

function parse<T>(schema: z.ZodType<T>, input: unknown, label: string): T {
  let json: unknown = input
  if (typeof input === 'string') {
    try {
      json = JSON.parse(input.replace(/^\uFEFF/, ''))
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`Invalid ${label} JSON: ${detail}`, { cause: error })
    }
  }
  const result = schema.safeParse(json)
  if (!result.success) {
    const detail = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('; ')
    throw new Error(`Invalid ${label}: ${detail}`)
  }
  return result.data
}

const source = (fields: Record<string, unknown>): SourceFields => ({ format: 'postman', fields })
function fieldsOf({ source }: { source?: SourceFields }): Record<string, unknown> {
  if (!source) return {}
  if (source.format !== 'postman') {
    throw new Error(`Cannot convert ${source.format} source fields to Postman`)
  }
  return source.fields
}
const createUuid = () => globalThis.crypto.randomUUID()

function importVariable(variable: z.infer<typeof variableSchema>): Variable {
  const { key, value, ...fields } = variable
  return {
    key,
    value,
    enabled: fields.enabled !== false && fields.disabled !== true,
    source: source(fields),
  }
}

function rawUrl(url: unknown): string | undefined {
  if (typeof url === 'string') return url
  if (!record(url)) return undefined
  if (typeof url.raw === 'string') return url.raw
  const host = typeof url.host === 'string' ? url.host : strings(url.host, '.')
  if (!host) return undefined
  const protocol = typeof url.protocol === 'string' ? `${url.protocol}://` : ''
  const auth = record(url.auth) ? url.auth : undefined
  const user =
    typeof auth?.user === 'string'
      ? `${encodeUrlComponent(auth.user)}${typeof auth.password === 'string' ? `:${encodeUrlComponent(auth.password)}` : ''}@`
      : ''
  const port = typeof url.port === 'string' ? `:${url.port}` : ''
  const path = typeof url.path === 'string' ? url.path : strings(url.path, '/')
  const hash = typeof url.hash === 'string' && url.hash ? `#${url.hash}` : ''
  return urlWithParameters(
    `${protocol}${user}${host}${port}${path === undefined ? '' : `/${path.replace(/^\//, '')}`}${hash}`,
    urlQuery(url) ?? [],
  )
}

function encodeUrlComponent(value: string): string {
  return value
    .split(/(\{\{[^{}]*\}\})/g)
    .map((part) => (part.startsWith('{{') && part.endsWith('}}') ? part : encodeURIComponent(part)))
    .join('')
}

function strings(value: unknown, separator: string): string | undefined {
  return Array.isArray(value) && value.every((part) => typeof part === 'string')
    ? value.join(separator)
    : undefined
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function authField(auth: Record<string, unknown>, key: string): string {
  const values = auth[auth.type as string]
  if (!Array.isArray(values)) return ''
  const field = values.find((value) => record(value) && value.key === key)
  return record(field) && typeof field.value === 'string' ? field.value : ''
}

function importAuth(value: unknown): RequestAuth | undefined {
  if (!record(value) || typeof value.type !== 'string') return undefined
  switch (value.type) {
    case 'noauth':
      return { type: 'none' }
    case 'bearer':
      return { type: 'bearer', token: authField(value, 'token') }
    case 'basic':
      return {
        type: 'basic',
        username: authField(value, 'username'),
        password: authField(value, 'password'),
      }
    case 'apikey':
      return {
        type: 'apikey',
        key: authField(value, 'key'),
        value: authField(value, 'value'),
        in: authField(value, 'in') === 'query' ? 'query' : 'header',
      }
    default:
      return undefined
  }
}

function field(entry: {
  key: string
  value?: string
  disabled?: boolean
  description?: unknown
}): RequestHeader {
  return {
    key: entry.key,
    value: entry.value ?? '',
    disabled: entry.disabled,
    ...(typeof entry.description === 'string' && entry.description
      ? { description: entry.description }
      : {}),
  }
}

/** Every query entry in a Postman URL object, including disabled ones. */
function urlQuery(url: unknown): RequestHeader[] | undefined {
  if (!record(url) || !Array.isArray(url.query)) return undefined
  return url.query.filter(record).map((entry) =>
    field({
      key: typeof entry.key === 'string' ? entry.key : '',
      value: typeof entry.value === 'string' ? entry.value : '',
      disabled: entry.disabled === true ? true : undefined,
      description: entry.description,
    }),
  )
}

/** The URL string alone can't express disabled parameters or descriptions. */
const needsQueryList = (params: RequestHeader[] | undefined): params is RequestHeader[] =>
  Boolean(params?.some((parameter) => parameter.disabled || parameter.description))

function importBody(value: unknown): RequestBody | undefined {
  if (!record(value)) return undefined
  if (value.mode === 'raw' && typeof value.raw === 'string') {
    return { mode: 'raw', raw: value.raw }
  }
  if (value.mode === 'urlencoded') {
    if (!Array.isArray(value.urlencoded)) return undefined
    return {
      mode: 'urlencoded',
      fields: z.array(requestHeaderSchema).parse(value.urlencoded).map(field),
    }
  }
  if (value.mode === 'formdata') {
    if (!Array.isArray(value.formdata)) return undefined
    const fields = z.array(formFieldSchema).parse(value.formdata)
    // Several files in one field can't be edited, so the body is kept as imported.
    if (fields.some((entry) => entry.type === 'file' && Array.isArray(entry.src))) return undefined
    return {
      mode: 'formdata',
      fields: fields.map((entry) =>
        entry.type === 'file'
          ? {
              ...field(entry),
              value: typeof entry.src === 'string' ? entry.src : '',
              file: true,
            }
          : field(entry),
      ),
    }
  }
  if (value.mode === 'graphql') {
    const graphql = record(value.graphql) ? value.graphql : undefined
    return {
      mode: 'graphql',
      query: typeof graphql?.query === 'string' ? graphql.query : '',
      variables: typeof graphql?.variables === 'string' ? graphql.variables : '',
    }
  }
  return undefined
}

function importHeaders(value: unknown): RequestHeader[] | undefined {
  if (!Array.isArray(value)) return undefined
  return z.array(requestHeaderSchema).parse(value).map(field)
}

function importRequest(request: z.infer<typeof requestSchema>) {
  if (typeof request === 'string') return { url: request }
  const params = urlQuery(request.url)
  return {
    method: request.method,
    url: rawUrl(request.url),
    ...(needsQueryList(params) ? { params } : {}),
    headers: importHeaders(request.header),
    auth: importAuth(request.auth),
    body: importBody(request.body),
  }
}

/** The auth type written in the source file, including types Reqvane can't edit. */
export function sourceAuthType(item: { source?: SourceFields }, isRequest = false) {
  const fields = item.source?.fields
  const holder = isRequest ? fields?.request : fields
  if (!record(holder) || !record(holder.auth)) return undefined
  return typeof holder.auth.type === 'string' ? holder.auth.type : undefined
}

/** Editable auth declared on a collection or folder. */
export function sourceAuth(item: { source?: SourceFields }): RequestAuth | undefined {
  return importAuth(item.source?.fields.auth)
}

const scriptKinds = { pre: 'prerequest', post: 'test' } as const

function scriptText(event: Record<string, unknown>): string {
  const exec = record(event.script) ? event.script.exec : undefined
  return Array.isArray(exec) ? exec.join('\n') : typeof exec === 'string' ? exec : ''
}

/** The pre-request and post-response scripts of a request, folder, or collection. */
export function itemScripts(item: Pick<RequestItem, 'scripts' | 'source'>): Required<Scripts> {
  const events = Array.isArray(item.source?.fields.event) ? item.source.fields.event : []
  const read = (listen: string) =>
    events
      .filter(record)
      .filter((event) => event.listen === listen && event.disabled !== true)
      .map(scriptText)
      .join('\n')
  return {
    pre: item.scripts?.pre ?? read(scriptKinds.pre),
    post: item.scripts?.post ?? read(scriptKinds.post),
  }
}

function withScripts(events: unknown[], scripts: Scripts): unknown[] {
  let result = events
  for (const [name, listen] of Object.entries(scriptKinds) as [keyof Scripts, string][]) {
    const text = scripts[name]
    if (text === undefined) continue
    const replaced = (event: unknown) =>
      record(event) && event.listen === listen && event.disabled !== true
    const index = result.findIndex(replaced)
    const original = index < 0 ? undefined : (result[index] as Record<string, unknown>)
    const kept = result.filter((event) => !replaced(event))
    if (text) {
      kept.splice(index < 0 ? kept.length : index, 0, {
        ...original,
        listen,
        script: {
          ...(record(original?.script) ? original.script : { type: 'text/javascript' }),
          exec: text.split('\n'),
        },
      })
    }
    result = kept
  }
  return result
}

function importItem(
  { name, item, request, ...fields }: PostmanItem,
  createId: IdFactory,
): CollectionItem {
  const id = createId()
  if (request !== undefined) {
    return {
      id,
      kind: 'request',
      name: name ?? '',
      request: importRequest(request),
      source: source({ ...fields, name, request }),
    }
  }
  if (!item) throw new Error('Invalid Postman folder: items are required')
  return {
    id,
    kind: 'folder',
    name: name ?? '',
    items: item.map((child) => importItem(child, createId)),
    source: source({ ...fields, name }),
  }
}

export function importCollection(input: unknown, createId: IdFactory = createUuid): Collection {
  const { info, item, variable, ...fields } = parse(collectionSchema, input, 'Postman collection')
  const { name, ...infoFields } = info
  return {
    id: createId(),
    name,
    items: item.map((child) => importItem(child, createId)),
    variables: variable?.map(importVariable),
    source: source({ ...fields, info: infoFields }),
  }
}

export function importEnvironment(input: unknown, createId: IdFactory = createUuid): Environment {
  const { name, values, ...fields } = parse(environmentSchema, input, 'Postman environment')
  return { id: createId(), name, variables: values.map(importVariable), source: source(fields) }
}

function toPostmanVariable(
  variable: Variable,
  disabledKey: 'enabled' | 'disabled',
  includeSecrets = true,
) {
  const fields = { ...fieldsOf(variable) }
  if (variable.enabled !== (fields.enabled !== false && fields.disabled !== true)) {
    delete fields.enabled
    delete fields.disabled
    fields[disabledKey] = disabledKey === 'disabled' ? !variable.enabled : variable.enabled
  }
  return {
    ...fields,
    key: variable.key,
    value: !includeSecrets && fields.type === 'secret' ? '' : variable.value,
  }
}

/** Keeps the source URL object unless the URL or its query list was changed. */
function exportUrl(
  original: unknown,
  url: string | undefined,
  params: RequestHeader[] | undefined,
  forRun: boolean,
): unknown {
  if (record(original) && rawUrl(original) === url) {
    const before = urlQuery(original)
    if (
      params === undefined ||
      (!needsQueryList(params) && !needsQueryList(before)) ||
      JSON.stringify(params) === JSON.stringify(before)
    ) {
      // Newman reads the parts, not `raw`, so hand-written URL objects need them filled in.
      return forRun && original.host === undefined && url !== undefined
        ? { ...original, ...postmanUrl(url, before ?? queryParameters(url)) }
        : original
    }
  }
  if (url === undefined) return url
  const variable = record(original) ? original.variable : undefined
  if (!needsQueryList(params) && variable === undefined) return url
  return {
    ...(variable === undefined ? {} : { variable }),
    ...postmanUrl(url, params ?? queryParameters(url)),
  }
}

function toPostmanItem(
  item: CollectionItem,
  forRun: boolean,
  includeSecrets: boolean,
): PostmanItem {
  const { name: originalName, request: originalRequest, ...fields } = fieldsOf(item)
  const name =
    !forRun && item.source && originalName === undefined && item.name === '' ? undefined : item.name
  const base: PostmanItem = { ...fields, ...(forRun ? { id: item.id } : {}), name }
  if (!includeSecrets && Array.isArray(fields.variable)) {
    base.variable = fields.variable.map((entry: unknown) =>
      record(entry) && entry.type === 'secret' ? { ...entry, value: '' } : entry,
    )
  }
  if (item.kind === 'folder') {
    return {
      ...base,
      item: item.items.map((child) => toPostmanItem(child, forRun, includeSecrets)),
    }
  }

  if (item.scripts || item.checks?.length) {
    let events = z.array(z.unknown()).parse(fields.event ?? [])
    if (item.scripts) events = withScripts(events, item.scripts)
    if (item.checks?.length) {
      events = [...events, { listen: 'test', script: { exec: withSimpleChecks([], item.checks) } }]
    }
    if (events.length) base.event = events
    else delete base.event
  }
  const original = requestSchema.safeParse(originalRequest)
  const originalObject =
    original.success && typeof original.data !== 'string' ? original.data : undefined
  const { method, url, params } = item.request
  if (
    original.success &&
    typeof original.data === 'string' &&
    original.data === url &&
    method === undefined &&
    params === undefined &&
    item.request.headers === undefined &&
    item.request.auth === undefined &&
    item.request.body === undefined
  ) {
    return { ...base, request: original.data }
  }
  const request: Record<string, unknown> = {
    ...originalObject,
    method,
    url: exportUrl(originalObject?.url, url, params, forRun),
  }
  if (item.request.headers !== undefined) {
    const existingHeaders = Array.isArray(originalObject?.header) ? originalObject.header : []
    request.header = item.request.headers
      .map((header, index) => ({
        ...(record(existingHeaders[index]) ? existingHeaders[index] : {}),
        key: header.key,
        value: header.value,
        disabled: header.disabled,
        ...(header.description === undefined ? {} : { description: header.description }),
      }))
      .filter((header) => header.key || header.value)
  }
  if (item.request.auth !== undefined) {
    if (item.request.auth.type === 'inherit') {
      delete request.auth
    } else if (item.request.auth.type === 'none') {
      request.auth = { type: 'noauth' }
    } else {
      const currentAuth = record(originalObject?.auth) ? originalObject.auth : undefined
      const authType = item.request.auth.type
      const oldFields = Array.isArray(currentAuth?.[authType]) ? currentAuth[authType] : []
      const field = (key: string, value: string) => {
        const old = oldFields.find((entry) => record(entry) && entry.key === key)
        return {
          ...(record(old) ? old : {}),
          key,
          value,
          type: 'string',
        }
      }
      const fields =
        item.request.auth.type === 'bearer'
          ? [field('token', item.request.auth.token)]
          : item.request.auth.type === 'basic'
            ? [
                field('username', item.request.auth.username),
                field('password', item.request.auth.password),
              ]
            : [
                field('key', item.request.auth.key),
                field('value', item.request.auth.value),
                field('in', item.request.auth.in),
              ]
      request.auth = { ...currentAuth, type: authType, [authType]: fields }
    }
  }
  if (item.request.body !== undefined) {
    if (item.request.body.mode === 'none') {
      delete request.body
    } else {
      const originalBody = record(originalObject?.body) ? originalObject.body : undefined
      const body: Record<string, unknown> = { ...originalBody, mode: item.request.body.mode }
      if (item.request.body.mode === 'raw') {
        body.raw = item.request.body.raw
      } else if (item.request.body.mode === 'graphql') {
        const originalGraphql = record(originalBody?.graphql) ? originalBody.graphql : undefined
        body.graphql = {
          ...originalGraphql,
          query: item.request.body.query,
          variables: item.request.body.variables,
        }
      } else {
        const existingFields = originalBody?.[item.request.body.mode]
        const originalFields: unknown[] = Array.isArray(existingFields) ? existingFields : []
        const fields = item.request.body.fields
        body[item.request.body.mode] = fields
          .map((field, index) => {
            const original = originalFields[index]
            const { value: oldValue, src: oldSrc, ...old } = record(original) ? original : {}
            const common = {
              ...old,
              key: field.key,
              disabled: field.disabled,
              ...(field.description === undefined ? {} : { description: field.description }),
            }
            if (!field.file) return { ...common, value: field.value, type: 'text' }
            // Keep the file path the source had (`null` when empty) unless it was changed.
            const src = oldValue === undefined && !field.value ? oldSrc : field.value
            return { ...common, type: 'file', src: forRun && field.upload ? field.upload : src }
          })
          // Drop blank editor rows.
          .filter((_, index) => fields[index].key || fields[index].value || fields[index].file)
      }
      request.body = body
    }
  }
  return { ...base, request }
}

/** Newman needs app-local IDs for selection and events; file exports keep the source IDs. */
export function toPostmanCollection(collection: Collection, forRun = false, includeSecrets = true) {
  const { info, ...fields } = fieldsOf(collection)
  return {
    ...fields,
    info: { schema: schemaUrl, ...z.looseObject({}).parse(info ?? {}), name: collection.name },
    item: collection.items.map((item) => toPostmanItem(item, forRun, includeSecrets)),
    variable: collection.variables?.map((variable) =>
      toPostmanVariable(variable, 'disabled', includeSecrets),
    ),
  }
}

export function toPostmanEnvironment(environment: Environment, includeSecrets = true) {
  return {
    ...fieldsOf(environment),
    name: environment.name,
    values: environment.variables.map((variable) =>
      toPostmanVariable(variable, 'enabled', includeSecrets),
    ),
  }
}

export function exportPostman(value: Collection | Environment, includeSecrets = true): string {
  return JSON.stringify(
    'items' in value
      ? toPostmanCollection(value, false, includeSecrets)
      : toPostmanEnvironment(value, includeSecrets),
    null,
    2,
  )
}
