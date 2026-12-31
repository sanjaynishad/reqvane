export type RunErrorKind = 'network' | 'tls' | 'other'

const tlsCodes = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|ERR_TLS|ERR_SSL|EPROTO/i
const networkCodes =
  /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ESOCKETTIMEDOUT|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|ECONNABORTED|EADDRNOTAVAIL/i

/** Sorts a request error so the UI can offer the matching fix. */
export function classifyRunError(message: string, code?: string): RunErrorKind {
  const text = `${code ?? ''} ${message}`
  if (tlsCodes.test(text) || /self[- ]signed|certificate/i.test(message)) return 'tls'
  if (networkCodes.test(text) || /socket hang up|timed out|Invalid URI/i.test(message))
    return 'network'
  return 'other'
}

export interface Cookie {
  name: string
  value: string
  path: string
  flags: string
}

/** Reads the cookies a response set, from its `set-cookie` headers. */
export function responseCookies(headers: { key: string; value: string }[] = []): Cookie[] {
  return headers
    .filter((header) => header.key.toLowerCase() === 'set-cookie')
    .map((header) => {
      const [pair, ...attributes] = header.value.split(';').map((part) => part.trim())
      const equals = pair.indexOf('=')
      let path = '/'
      const flags: string[] = []
      for (const attribute of attributes) {
        const [name, ...rest] = attribute.split('=')
        if (name.toLowerCase() === 'path') path = rest.join('=')
        else if (/^(httponly|secure|samesite|partitioned)$/i.test(name)) flags.push(attribute)
      }
      return {
        name: equals < 0 ? pair : pair.slice(0, equals),
        value: equals < 0 ? '' : pair.slice(equals + 1),
        path,
        flags: flags.join(', '),
      }
    })
}
