/**
 * Converts a proxy auto-config result such as `PROXY host:8080; DIRECT` to a proxy URL.
 * Only the first choice is used; SOCKS proxies are not supported by Newman.
 */
export function proxyUrlFromPac(pac: string): string | undefined {
  const [kind, host] = pac.split(';')[0].trim().split(/\s+/)
  if (!host) return undefined
  if (kind === 'PROXY') return `http://${host}`
  if (kind === 'HTTPS') return `https://${host}`
  return undefined
}
