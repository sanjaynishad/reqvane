import type { RequestHeader } from './model'

function splitUrl(url: string): { base: string; query: string; hash: string } {
  const hashIndex = url.indexOf('#')
  const hash = hashIndex < 0 ? '' : url.slice(hashIndex)
  const withoutHash = hashIndex < 0 ? url : url.slice(0, hashIndex)
  const queryIndex = withoutHash.indexOf('?')
  return queryIndex < 0
    ? { base: withoutHash, query: '', hash }
    : { base: withoutHash.slice(0, queryIndex), query: withoutHash.slice(queryIndex + 1), hash }
}

export function queryParameters(url: string): RequestHeader[] {
  return splitUrl(url)
    .query.split('&')
    .filter(Boolean)
    .map((pair) => {
      const equals = pair.indexOf('=')
      return {
        key: equals < 0 ? pair : pair.slice(0, equals),
        value: equals < 0 ? '' : pair.slice(equals + 1),
      }
    })
}

export function urlWithParameters(url: string, parameters: RequestHeader[]): string {
  const { base, hash } = splitUrl(url)
  const query = parameters
    .filter((parameter) => parameter.key && !parameter.disabled)
    .map(({ key, value }) => {
      const name = escapeQueryDelimiters(key, true)
      return value ? `${name}=${escapeQueryDelimiters(value, false)}` : name
    })
    .join('&')
  return `${base}${query ? `?${query}` : ''}${hash}`
}

function escapeQueryDelimiters(component: string, key: boolean): string {
  return component.replace(/\{\{[^{}]*\}\}|[&=#]/g, (part) =>
    part.length > 1 || (part === '=' && !key) ? part : encodeURIComponent(part),
  )
}

/** Updates stored parameters after the URL is edited, keeping disabled rows and descriptions. */
export function syncParameters(
  url: string,
  previous: RequestHeader[] | undefined,
): RequestHeader[] | undefined {
  if (!previous) return undefined
  const unused = previous.filter((parameter) => !parameter.disabled)
  const enabled = queryParameters(url).map((parameter) => {
    const index = unused.findIndex((item) => item.key === parameter.key)
    const description = index < 0 ? undefined : unused.splice(index, 1)[0].description
    return description ? { ...parameter, description } : parameter
  })
  return [...enabled, ...previous.filter((parameter) => parameter.disabled)]
}

/** Splits on separators that are outside `{{variables}}`. */
function splitOutsideBraces(text: string, separator: string): string[] {
  const parts = ['']
  let depth = 0
  for (const character of text) {
    if (character === '{') depth++
    else if (character === '}') depth = Math.max(0, depth - 1)
    if (character === separator && depth === 0) parts.push('')
    else parts[parts.length - 1] += character
  }
  return parts
}

/**
 * Builds a Postman URL object. Newman reads the parts rather than `raw`, so all of them are needed
 * when the query must be kept as a list.
 */
export function postmanUrl(url: string, parameters: RequestHeader[]): Record<string, unknown> {
  const { base, hash } = splitUrl(url)
  const protocolMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(base)
  const rest = protocolMatch ? base.slice(protocolMatch[0].length) : base
  const [authority, ...path] = splitOutsideBraces(rest, '/')
  const authorityParts = splitOutsideBraces(authority, '@')
  const userinfo = authorityParts.length > 1 ? authorityParts.slice(0, -1).join('@') : undefined
  const hostAuthority = authorityParts[authorityParts.length - 1]
  const ipv6 = /^(\[[^\]]+\])(?::(.*))?$/.exec(hostAuthority)
  const [hostPart, port] = ipv6 ? [ipv6[1], ipv6[2]] : splitOutsideBraces(hostAuthority, ':')
  const credentials = userinfo ? splitOutsideBraces(userinfo, ':') : []
  return {
    raw: url,
    ...(protocolMatch ? { protocol: protocolMatch[1] } : {}),
    host: ipv6 ? [hostPart] : splitOutsideBraces(hostPart, '.'),
    ...(port === undefined ? {} : { port }),
    ...(path.length ? { path } : {}),
    ...(userinfo
      ? {
          auth: {
            user: decodeUrlComponent(credentials[0] ?? ''),
            password: decodeUrlComponent(credentials.slice(1).join(':')),
          },
        }
      : {}),
    query: parameters
      .filter((parameter) => parameter.key || parameter.value)
      .map(({ key, value, disabled, description }) => ({
        key,
        value,
        ...(disabled ? { disabled } : {}),
        ...(description ? { description } : {}),
      })),
    ...(hash ? { hash: hash.slice(1) } : {}),
  }
}

function decodeUrlComponent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}
