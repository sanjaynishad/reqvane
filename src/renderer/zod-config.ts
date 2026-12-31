import { config } from 'zod'

// The CSP blocks `eval`; this stops Zod from probing for it. Import before any schema module.
config({ jitless: true })
