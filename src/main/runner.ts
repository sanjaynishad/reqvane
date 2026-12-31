import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, session, utilityProcess, type UtilityProcess } from 'electron'
import { proxyUrlFromPac } from '../core/proxy'
import type { RunEvent, RunRequestJob, RunnerRequest } from '../core/run'

const stoppers = new Map<string, () => void>()

export function stopRun(runId: string): void {
  stoppers.get(runId)?.()
}

/** Starts a run in its own process. `emit` always receives a final `done` event. */
export async function startRun(
  runId: string,
  job: RunRequestJob,
  emit: (event: RunEvent) => void,
): Promise<void> {
  let child: UtilityProcess | undefined
  let stopped = false
  let finished = false
  const finish = (event: RunEvent) => {
    if (finished) return
    finished = true
    stoppers.delete(runId)
    emit(event)
    child?.kill()
  }
  // Registered before the first await so that an early Stop is not lost.
  stoppers.set(runId, () => {
    stopped = true
    child?.kill()
  })

  try {
    const workingDir = join(app.getPath('userData'), 'files')
    mkdirSync(workingDir, { recursive: true })
    const env = { ...process.env, ...(await systemProxyEnv()) }
    if (stopped) return finish({ type: 'done', error: 'Run stopped' })

    child = utilityProcess.fork(join(__dirname, 'runner.js'), [], {
      env,
      serviceName: 'Reqvane runner',
    })
    child.once('spawn', () => {
      if (stopped) child?.kill()
      else child?.postMessage({ job, workingDir } satisfies RunnerRequest)
    })
    child.on('message', (event: RunEvent) => {
      if (event.type === 'done') finish(event)
      else if (!finished) emit(event)
    })
    child.once('exit', () => {
      finish({
        type: 'done',
        error: stopped ? 'Run stopped' : 'The run engine exited unexpectedly',
      })
    })
  } catch (error) {
    finish({ type: 'done', error: error instanceof Error ? error.message : String(error) })
  }
}

/** Newman only reads proxy environment variables, so pass the system proxy on as those. */
async function systemProxyEnv(): Promise<Record<string, string>> {
  const variable = (name: string) => process.env[name] ?? process.env[name.toLowerCase()]
  if (variable('HTTP_PROXY') || variable('HTTPS_PROXY')) return {}

  const env: Record<string, string> = {}
  for (const scheme of ['http', 'https']) {
    const proxy = proxyUrlFromPac(
      await session.defaultSession.resolveProxy(`${scheme}://example.com`),
    )
    if (proxy) env[`${scheme.toUpperCase()}_PROXY`] = proxy
  }
  if (Object.keys(env).length > 0 && !variable('NO_PROXY')) {
    env.NO_PROXY = 'localhost,127.0.0.1,::1'
  }
  return env
}
