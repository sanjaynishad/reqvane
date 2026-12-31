/** Format-specific fields that aren't represented in the shared model. */
export interface SourceFields {
  format: string
  fields: Record<string, unknown>
}

export interface Variable {
  key?: string
  value?: unknown
  enabled: boolean
  source?: SourceFields
}

export type EnvironmentColor = 'green' | 'amber' | 'red'

export interface Environment {
  id: string
  name: string
  variables: Variable[]
  color?: EnvironmentColor
  /** Reqvane-only: don't verify TLS certificates for runs in this environment. */
  skipTls?: boolean
  /** Reqvane-only: extra CA certificate (PEM) to trust for runs in this environment. */
  caFile?: string
  source?: SourceFields
}

export interface Project {
  id: string
  name: string
  collections: Collection[]
  environments: Environment[]
  activeEnvironmentId?: string
  /** Holds collections and environments that are not in a project; never shown as one. */
  ungrouped?: boolean
}

export interface RequestDefinition {
  method?: string
  url?: string
  /** Query parameters, including disabled ones and descriptions that the URL can't hold. */
  params?: RequestHeader[]
  headers?: RequestHeader[]
  auth?: RequestAuth
  body?: RequestBody
}

export interface RequestHeader {
  key: string
  value: string
  disabled?: boolean
  description?: string
  /** Form-data only: `value` is the file path that is exported. */
  file?: boolean
  /** Copy of a chosen file, relative to the runner's working directory. */
  upload?: string
}

export type RequestAuth =
  | { type: 'inherit' }
  | { type: 'none' }
  | { type: 'bearer'; token: string }
  | { type: 'basic'; username: string; password: string }
  | { type: 'apikey'; key: string; value: string; in: 'header' | 'query' }

export type RequestBody =
  | { mode: 'none' }
  | { mode: 'raw'; raw: string }
  | { mode: 'urlencoded' | 'formdata'; fields: RequestHeader[] }
  | { mode: 'graphql'; query: string; variables: string }

/** Numbers may be `{{variables}}`, so they are also allowed as strings. */
export type SimpleCheck =
  | { type: 'status'; status: number | string }
  | { type: 'success-status' }
  | { type: 'response-time'; maxMs: number | string }
  | { type: 'body-contains'; text: string }
  | { type: 'json-equals'; path: string; value: unknown }
  | { type: 'header'; name: string; value: string }

interface NamedItem {
  id: string
  name: string
  source?: SourceFields
}

export interface Scripts {
  pre?: string
  post?: string
}

export interface RequestItem extends NamedItem {
  kind: 'request'
  request: RequestDefinition
  checks?: SimpleCheck[]
  /** Edited scripts; they replace the imported `event` entries of the same kind. */
  scripts?: Scripts
}

export interface Folder extends NamedItem {
  kind: 'folder'
  items: CollectionItem[]
}

export type CollectionItem = Folder | RequestItem

export interface Collection extends NamedItem {
  items: CollectionItem[]
  variables?: Variable[]
  sample?: boolean
}

export type IdFactory = () => string
