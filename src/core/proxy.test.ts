import { expect, test } from 'vitest'
import { proxyUrlFromPac } from './proxy'

test.each([
  ['DIRECT', undefined],
  ['PROXY proxy.example:8080', 'http://proxy.example:8080'],
  ['HTTPS proxy.example:443; DIRECT', 'https://proxy.example:443'],
  ['SOCKS5 proxy.example:1080', undefined],
  ['DIRECT; PROXY proxy.example:8080', undefined],
  ['', undefined],
])('proxyUrlFromPac(%j)', (pac, expected) => {
  expect(proxyUrlFromPac(pac)).toBe(expected)
})
