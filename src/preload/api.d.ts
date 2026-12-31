import type { ReqvaneApi } from '../core/run'

declare global {
  interface Window {
    reqvane: ReqvaneApi
  }
}

export {}
