import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { initialAppState, parseAppState, type AppState, type StateLoadResult } from '../core/state'

interface SaveWaiter {
  resolve: () => void
  reject: (error: Error) => void
}

export class StateStore {
  private loadPromise?: Promise<StateLoadResult>
  private pendingState?: AppState
  private saveTimer?: ReturnType<typeof setTimeout>
  private saveWaiters: SaveWaiter[] = []
  private flushPromise?: Promise<void>

  constructor(
    private readonly filePath: string,
    private readonly debounceMs = 300,
    private readonly firstRunState: AppState = initialAppState,
  ) {}

  load(): Promise<StateLoadResult> {
    this.loadPromise ??= this.readState()
    return this.loadPromise
  }

  async save(input: AppState): Promise<void> {
    await this.load()
    const state = parseAppState(input)
    this.pendingState = structuredClone(state)
    clearTimeout(this.saveTimer)
    const saved = new Promise<void>((resolve, reject) => {
      this.saveWaiters.push({ resolve, reject })
    })
    this.saveTimer = setTimeout(() => {
      void this.flush().catch(() => undefined)
    }, this.debounceMs)
    return saved
  }

  async flush(): Promise<void> {
    await this.load()
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    if (this.flushPromise) return this.flushPromise

    this.flushPromise = this.flushPending().finally(() => {
      this.flushPromise = undefined
    })
    return this.flushPromise
  }

  private async flushPending(): Promise<void> {
    while (this.pendingState) {
      const state = this.pendingState
      const waiters = this.saveWaiters
      this.pendingState = undefined
      this.saveWaiters = []

      try {
        await this.writeState(state)
        this.loadPromise = Promise.resolve({ state })
        waiters.forEach(({ resolve }) => resolve())
      } catch (error) {
        const saveError = error instanceof Error ? error : new Error(String(error))
        this.pendingState ??= state
        for (const { reject } of [...waiters, ...this.saveWaiters]) reject(saveError)
        this.saveWaiters = []
        throw saveError
      }
    }
  }

  private async readState(): Promise<StateLoadResult> {
    let contents: string
    try {
      contents = await readFile(this.filePath, 'utf8')
    } catch (error) {
      if (isMissingFile(error)) return { state: this.firstRunState, firstRun: true }
      throw error
    }

    try {
      return { state: parseAppState(JSON.parse(contents)) }
    } catch {
      const backupPath = join(
        dirname(this.filePath),
        `state.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
      )
      try {
        await rename(this.filePath, backupPath)
      } catch (backupError) {
        throw new Error(`Could not preserve the corrupt state file: ${errorMessage(backupError)}`, {
          cause: backupError,
        })
      }
      return {
        state: initialAppState,
        recoveryWarning: `Saved data was invalid and has been preserved at ${backupPath}. A fresh state was loaded.`,
      }
    }
  }

  private async writeState(state: AppState): Promise<void> {
    const directory = dirname(this.filePath)
    await mkdir(directory, { recursive: true })
    const temporaryPath = `${this.filePath}.${process.pid}.${crypto.randomUUID()}.tmp`
    await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
    await rename(temporaryPath, this.filePath)
  }
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
