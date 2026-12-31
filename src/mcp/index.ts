// Entry point of the MCP server. The app starts it with the Reqvane executable in Node.js mode.
import { join } from 'node:path'
import { version } from '../../package.json'
import { main } from './cli'

// `node script.js --flags` and `node -e "require(script)" -- --flags` put the flags at different
// positions; the server's own arguments always start with `--`.
const first = process.argv.findIndex((arg, index) => index > 0 && arg.startsWith('--'))

void main(first < 0 ? [] : process.argv.slice(first), {
  runnerPath: join(__dirname, 'runner.js'),
  version,
}).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : error}\n`)
  process.exit(1)
})
