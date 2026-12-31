// Entry point of a run process. One process serves one run, so stopping a run
// (or a script that never returns) is just ending the process.
import type { RunEvent, RunnerRequest } from '../core/run'
import { runCollection, runJobs } from './newman'

function start(request: RunnerRequest, emit: (event: RunEvent) => void): void {
  if ('jobs' in request.job) runJobs(request.job.jobs, request.workingDir, emit)
  else runCollection(request.job, request.workingDir, emit)
}

// The app starts runs as Electron utility processes; the MCP server forks plain Node.js processes.
const parentPort = process.parentPort as Electron.ParentPort | undefined
if (parentPort) {
  parentPort.once('message', ({ data }: { data: RunnerRequest }) =>
    start(data, (event) => parentPort.postMessage(event)),
  )
} else {
  process.once('message', (data: RunnerRequest) => start(data, (event) => process.send?.(event)))
}
