import type { Environment, EnvironmentColor, RequestItem, SimpleCheck } from './model'
import { importCollection } from './postman'
import type { AppState } from './state'
import { postmanUrl } from './url'

const schema = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'

const json = (value: unknown) => JSON.stringify(value, null, 2)
const status = (value: number): SimpleCheck => ({ type: 'status', status: value })
const equals = (path: string, value: string): SimpleCheck => ({ type: 'json-equals', path, value })

const bearer = { type: 'bearer', bearer: [{ key: 'token', value: '{{apiToken}}', type: 'string' }] }
const script = (listen: 'prerequest' | 'test', ...exec: string[]) => ({
  listen,
  script: { type: 'text/javascript', exec },
})

interface SampleRequest {
  name: string
  method?: string
  url: unknown
  checks: SimpleCheck[]
  request?: Record<string, unknown>
  event?: unknown[]
}

const item = ({ name, method = 'GET', url, request, event }: SampleRequest) => ({
  name,
  request: { method, url, header: [{ key: 'Accept', value: 'application/json' }], ...request },
  ...(event ? { event } : {}),
})

/** Imports a made-up Postman collection and adds Reqvane checks by request name. */
function collection(
  name: string,
  entries: (SampleRequest | { folder: string; items: SampleRequest[] })[],
) {
  const checks = new Map<string, SimpleCheck[]>()
  const requests = (list: SampleRequest[]) =>
    list.map((entry) => {
      checks.set(entry.name, entry.checks)
      return item(entry)
    })
  const imported = importCollection({
    info: { name, schema },
    auth: bearer,
    item: entries.map((entry) =>
      'folder' in entry
        ? { name: entry.folder, item: requests(entry.items) }
        : requests([entry])[0],
    ),
  })
  const addChecks = (request: RequestItem) => {
    request.checks = checks.get(request.name)
  }
  for (const entry of imported.items) {
    if (entry.kind === 'request') addChecks(entry)
    else entry.items.forEach((child) => child.kind === 'request' && addChecks(child))
  }
  return { ...imported, sample: true }
}

function environment(name: string, color: EnvironmentColor, userId: string): Environment {
  const plain = (key: string, value: string) => ({ key, value, enabled: true })
  return {
    id: crypto.randomUUID(),
    name,
    color,
    variables: [
      plain('baseUrl', 'https://postman-echo.com'),
      {
        ...plain('apiToken', `sample-${name.toLowerCase()}-token`),
        source: { format: 'postman', fields: { type: 'secret' } },
      },
      plain('userId', userId),
    ],
  }
}

const usersRequests: SampleRequest[] = [
  {
    name: 'List users',
    url: postmanUrl('{{baseUrl}}/get?limit=20&sort=name', [
      { key: 'limit', value: '20', description: 'Page size' },
      { key: 'sort', value: 'name' },
      { key: 'active', value: 'true', description: 'Only active users', disabled: true },
    ]),
    checks: [
      status(200),
      { type: 'response-time', maxMs: 5000 },
      { type: 'header', name: 'content-type', value: 'application/json' },
    ],
  },
  {
    name: 'Get a user',
    url: '{{baseUrl}}/get?userId={{userId}}',
    checks: [status(200), equals('args.userId', '{{userId}}')],
    event: [
      script(
        'test',
        "pm.test('the server echoes the id', () => {",
        "  pm.expect(pm.response.json().args.userId).to.eql(pm.variables.get('userId'))",
        '})',
      ),
    ],
  },
  {
    name: 'Create a user',
    method: 'POST',
    url: '{{baseUrl}}/post',
    request: {
      header: [{ key: 'Content-Type', value: 'application/json' }],
      body: { mode: 'raw', raw: json({ name: 'Sam Moreno', requestedAt: '{{requestedAt}}' }) },
    },
    checks: [status(200), equals('json.name', 'Sam Moreno')],
    event: [
      script(
        'prerequest',
        '// Runs before the request is sent',
        "pm.variables.set('requestedAt', new Date().toISOString())",
      ),
    ],
  },
  {
    name: 'Delete a user',
    method: 'DELETE',
    url: '{{baseUrl}}/delete?userId={{userId}}',
    checks: [status(200)],
  },
  {
    name: 'Sign in',
    url: '{{baseUrl}}/basic-auth',
    request: {
      auth: {
        type: 'basic',
        basic: [
          // Postman Echo's published test credentials.
          { key: 'username', value: 'postman', type: 'string' },
          { key: 'password', value: 'password', type: 'string' },
        ],
      },
    },
    checks: [status(200), { type: 'body-contains', text: 'authenticated' }],
  },
  {
    name: 'Health check',
    url: '{{baseUrl}}/status/200',
    request: { auth: { type: 'noauth' } },
    checks: [],
  },
]

const reportsRequests: (SampleRequest | { folder: string; items: SampleRequest[] })[] = [
  { name: 'List reports', url: '{{baseUrl}}/get?type=reports', checks: [status(200)] },
  {
    folder: 'Archive',
    items: [
      {
        name: 'Archive a report',
        method: 'PUT',
        url: '{{baseUrl}}/put',
        request: { body: { mode: 'urlencoded', urlencoded: [{ key: 'id', value: '7' }] } },
        checks: [status(200), equals('form.id', '7')],
      },
    ],
  },
]

export function createSampleState(): AppState {
  const alphaEnvironments = [
    environment('Development', 'green', '42'),
    environment('Staging', 'amber', '43'),
    environment('Production', 'red', '1'),
  ]
  const betaEnvironments = [environment('Development', 'green', '7')]
  const alpha = {
    id: crypto.randomUUID(),
    name: 'Project Alpha',
    collections: [collection('Users API', usersRequests)],
    environments: alphaEnvironments,
    activeEnvironmentId: alphaEnvironments[0].id,
  }
  const beta = {
    id: crypto.randomUUID(),
    name: 'Project Beta',
    collections: [collection('Reports API', reportsRequests)],
    environments: betaEnvironments,
    activeEnvironmentId: betaEnvironments[0].id,
  }
  return { version: 1, activeProjectId: alpha.id, projects: [alpha, beta] }
}
