import { z } from 'zod'
import type {
  Collection,
  CollectionItem,
  Environment,
  Project,
  RequestItem,
  SourceFields,
  Variable,
} from './model'

const sourceFieldsSchema: z.ZodType<SourceFields> = z.object({
  format: z.string(),
  fields: z.record(z.string(), z.unknown()),
})

const variableSchema: z.ZodType<Variable> = z.object({
  key: z.string().optional(),
  value: z.unknown().optional(),
  enabled: z.boolean(),
  source: sourceFieldsSchema.optional(),
})

const checkSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('status'), status: z.union([z.number(), z.string()]) }),
  z.object({ type: z.literal('success-status') }),
  z.object({ type: z.literal('response-time'), maxMs: z.union([z.number(), z.string()]) }),
  z.object({ type: z.literal('body-contains'), text: z.string() }),
  z.object({ type: z.literal('json-equals'), path: z.string(), value: z.unknown() }),
  z.object({ type: z.literal('header'), name: z.string(), value: z.string() }),
])

const requestHeaderSchema = z.object({
  key: z.string(),
  value: z.string(),
  disabled: z.boolean().optional(),
  description: z.string().optional(),
  file: z.boolean().optional(),
  upload: z.string().optional(),
})

const requestAuthSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('inherit') }),
  z.object({ type: z.literal('none') }),
  z.object({ type: z.literal('bearer'), token: z.string() }),
  z.object({ type: z.literal('basic'), username: z.string(), password: z.string() }),
  z.object({
    type: z.literal('apikey'),
    key: z.string(),
    value: z.string(),
    in: z.enum(['header', 'query']),
  }),
])

const requestBodySchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('none') }),
  z.object({ mode: z.literal('raw'), raw: z.string() }),
  z.object({
    mode: z.enum(['urlencoded', 'formdata']),
    fields: z.array(requestHeaderSchema),
  }),
  z.object({ mode: z.literal('graphql'), query: z.string(), variables: z.string() }),
])

const requestItemSchema = z.object({
  kind: z.literal('request'),
  id: z.string(),
  name: z.string(),
  request: z.object({
    method: z.string().optional(),
    url: z.string().optional(),
    params: z.array(requestHeaderSchema).optional(),
    headers: z.array(requestHeaderSchema).optional(),
    auth: requestAuthSchema.optional(),
    body: requestBodySchema.optional(),
  }),
  checks: z.array(checkSchema).optional(),
  scripts: z.object({ pre: z.string().optional(), post: z.string().optional() }).optional(),
  source: sourceFieldsSchema.optional(),
})

const collectionItemSchema: z.ZodType<CollectionItem> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    requestItemSchema,
    z.object({
      kind: z.literal('folder'),
      id: z.string(),
      name: z.string(),
      items: z.array(collectionItemSchema),
      source: sourceFieldsSchema.optional(),
    }),
  ]),
)

const collectionSchema: z.ZodType<Collection> = z.object({
  id: z.string(),
  name: z.string(),
  items: z.array(collectionItemSchema),
  variables: z.array(variableSchema).optional(),
  sample: z.boolean().optional(),
  source: sourceFieldsSchema.optional(),
})

const environmentSchema: z.ZodType<Environment> = z.object({
  id: z.string(),
  name: z.string(),
  variables: z.array(variableSchema),
  color: z.enum(['green', 'amber', 'red']).optional(),
  skipTls: z.boolean().optional(),
  caFile: z.string().optional(),
  source: sourceFieldsSchema.optional(),
})

const projectSchema: z.ZodType<Project> = z.object({
  id: z.string(),
  name: z.string(),
  collections: z.array(collectionSchema),
  environments: z.array(environmentSchema),
  activeEnvironmentId: z.string().optional(),
  ungrouped: z.boolean().optional(),
})

/** A request that isn't saved to a collection yet. */
export interface Draft {
  projectId: string
  request: RequestItem
}

export interface AppState {
  version: 1
  projects: Project[]
  activeProjectId?: string
  drafts?: Draft[]
}

const appStateSchema = z
  .object({
    version: z.literal(1),
    projects: z.array(projectSchema),
    activeProjectId: z.string().optional(),
    drafts: z.array(z.object({ projectId: z.string(), request: requestItemSchema })).optional(),
  })
  .superRefine((state, context) => {
    if (
      state.activeProjectId !== undefined &&
      !state.projects.some((project) => project.id === state.activeProjectId)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['activeProjectId'],
        message: 'must refer to an existing project',
      })
    }

    state.projects.forEach((project, index) => {
      if (
        project.activeEnvironmentId !== undefined &&
        !project.environments.some((environment) => environment.id === project.activeEnvironmentId)
      ) {
        context.addIssue({
          code: 'custom',
          path: ['projects', index, 'activeEnvironmentId'],
          message: 'must refer to an environment in the same project',
        })
      }
    })
  })

export interface StateLoadResult {
  state: AppState
  firstRun?: boolean
  recoveryWarning?: string
}

export const initialAppState: AppState = { version: 1, projects: [] }

export function parseAppState(input: unknown): AppState {
  return appStateSchema.parse(input)
}
