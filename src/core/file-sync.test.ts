import { expect, test } from 'vitest'
import type { Collection } from './model'
import {
  canonicalPostman,
  detectPostmanFormat,
  formatPostman,
  reconcileCollection,
} from './file-sync'

test('preserves Postman formatting, BOM, line endings, and final newline', () => {
  const source = '\uFEFF{\r\n\t"name": "Example"\r\n}\r\n'
  const format = detectPostmanFormat(source)
  expect(formatPostman(JSON.parse(source.slice(1)), format)).toBe(source)
})

test('keeps originally minified Postman JSON minified', () => {
  const format = detectPostmanFormat('{"name":"Before"}')
  expect(formatPostman({ name: 'After' }, format)).toBe('{"name":"After"}')
})

test('canonical comparison ignores object key ordering but preserves array order', () => {
  expect(canonicalPostman({ b: 2, a: { y: 1, x: 0 } })).toBe(
    canonicalPostman({ a: { x: 0, y: 1 }, b: 2 }),
  )
  expect(canonicalPostman([1, 2])).not.toBe(canonicalPostman([2, 1]))
})

test('reconciliation preserves ids for Postman ids across renames and reordering', () => {
  const previous: Collection = {
    id: 'local-collection',
    name: 'Before',
    items: [
      {
        id: 'local-a',
        kind: 'request',
        name: 'First',
        request: {},
        source: { format: 'postman', fields: { id: 'external-a' } },
      },
      {
        id: 'local-b',
        kind: 'request',
        name: 'Second',
        request: {},
        source: { format: 'postman', fields: { id: 'external-b' } },
      },
    ],
  }
  const next: Collection = {
    id: 'new-collection',
    name: 'After',
    items: [
      {
        id: 'new-b',
        kind: 'request',
        name: 'Second renamed',
        request: {},
        source: { format: 'postman', fields: { id: 'external-b' } },
      },
      {
        id: 'new-a',
        kind: 'request',
        name: 'First',
        request: {},
        source: { format: 'postman', fields: { id: 'external-a' } },
      },
      { id: 'new-c', kind: 'request', name: 'Added', request: {} },
    ],
  }

  const result = reconcileCollection(previous, next)
  expect(result.id).toBe('local-collection')
  expect(result.name).toBe('After')
  expect(result.items.map((item) => item.id)).toEqual(['local-b', 'local-a', 'new-c'])
})
