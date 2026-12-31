import type { SimpleCheck } from './model'

const markerStart = '// Reqvane checks begin'
const markerEnd = '// Reqvane checks end'

const show = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))

/** The test name Postman and Reqvane report for a check. */
export function checkName(check: SimpleCheck): string {
  switch (check.type) {
    case 'success-status':
      return 'Status is successful'
    case 'status':
      return `Status code is ${check.status}`
    case 'response-time':
      return `Responds within ${check.maxMs} ms`
    case 'body-contains':
      return `Body contains “${check.text}”`
    case 'json-equals':
      return `${check.path || 'value'} equals “${show(check.value)}”`
    case 'header':
      return `Header ${check.name || '?'} contains “${check.value}”`
  }
}

/** A JavaScript expression for a typed value, resolving `{{variables}}` when the script runs. */
function literal(value: unknown): string {
  const code = JSON.stringify(value) ?? 'undefined'
  return typeof value === 'string' && value.includes('{{')
    ? `pm.variables.replaceIn(${code})`
    : code
}

function checkBody(check: Exclude<SimpleCheck, { type: 'success-status' }>): string[] {
  switch (check.type) {
    case 'status':
      return [
        `const expected = ${literal(String(check.status))}`,
        'if (String(pm.response.code) !== String(expected))',
        '  pm.expect.fail(`Expected status ${expected}, got ${pm.response.code} ${pm.response.status}`)',
      ]
    case 'response-time':
      return [
        `const limit = ${literal(String(check.maxMs))}`,
        'if (!(pm.response.responseTime <= Number(limit)))',
        '  pm.expect.fail(`Took ${pm.response.responseTime} ms, limit is ${limit} ms`)',
      ]
    case 'body-contains':
      return [
        `const expected = ${literal(check.text)}`,
        'if (!pm.response.text().includes(expected))',
        '  pm.expect.fail(`“${expected}” was not found in the body`)',
      ]
    case 'header':
      return [
        `const name = ${literal(check.name)}`,
        `const expected = ${literal(check.value)}`,
        'const actual = pm.response.headers.get(name)',
        'if (actual === undefined) pm.expect.fail(`Header “${name}” is missing`)',
        'else if (!String(actual).includes(expected)) pm.expect.fail(`Header is “${actual}”`)',
      ]
    case 'json-equals':
      return [
        `const path = ${literal(check.path)}`,
        `const expected = ${literal(check.value)}`,
        "const actual = require('lodash').get(pm.response.json(), path)",
        "const text = typeof actual === 'object' ? JSON.stringify(actual) : String(actual)",
        'if (actual === undefined) pm.expect.fail(`“${path}” does not exist in the response`)',
        typeof check.value === 'string'
          ? 'else if (text !== String(expected)) pm.expect.fail(`Expected “${expected}”, got “${text}”`)'
          : "else if (!require('lodash').isEqual(actual, expected)) pm.expect.fail(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)",
      ]
  }
}

export function checkCode(check: SimpleCheck): string {
  const title = JSON.stringify(checkName(check))
  if (check.type === 'success-status') {
    return `pm.test(${title}, () => pm.response.to.be.success)`
  }
  return [`pm.test(${title}, () => {`, ...checkBody(check).map((line) => `  ${line}`), '})'].join(
    '\n',
  )
}

/** Adds or replaces the generated block while leaving all hand-written script lines intact. */
export function withSimpleChecks(existingExec: string[], checks: SimpleCheck[]): string[] {
  const source = existingExec.join('\n')
  const start = source.indexOf(markerStart)
  const end = source.indexOf(markerEnd)
  const duplicateStart =
    start !== -1 && source.indexOf(markerStart, start + markerStart.length) !== -1
  const duplicateEnd = end !== -1 && source.indexOf(markerEnd, end + markerEnd.length) !== -1
  if (
    (start === -1) !== (end === -1) ||
    (start !== -1 && end < start) ||
    duplicateStart ||
    duplicateEnd
  ) {
    throw new Error('Malformed Reqvane checks block')
  }

  const block =
    checks.length > 0 ? [markerStart, ...checks.map(checkCode), markerEnd].join('\n') : ''
  let updated: string
  if (start !== -1) {
    const afterEnd = end + markerEnd.length
    updated = `${source.slice(0, start)}${block}${source.slice(afterEnd)}`
  } else if (block) {
    updated = `${source}${source ? '\n' : ''}${block}`
  } else {
    updated = source
  }
  return updated ? updated.split('\n') : []
}
