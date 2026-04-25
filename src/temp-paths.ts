import { rmSync } from 'node:fs'

const TEMP_PATH_CLEANUP_SIGNALS: NodeJS.Signals[] = ['SIGINT', 'SIGTERM']
const SIGNAL_EXIT_CODES: Partial<Record<NodeJS.Signals, number>> = {
  SIGINT: 130,
  SIGTERM: 143,
}

const tempPathsToClean = new Set<string>()
let tempPathCleanupHooksInstalled = false

export function registerTempPathForCleanup(tempPath: string): void {
  tempPathsToClean.add(tempPath)
  installTempPathCleanupHooks()
}

export function unregisterTempPathForCleanup(tempPath: string): void {
  tempPathsToClean.delete(tempPath)
  maybeRemoveTempPathCleanupHooks()
}

export function cleanupRegisteredTempPathsSync(): void {
  const tempPaths = [...tempPathsToClean]

  for (const tempPath of tempPaths) {
    try {
      rmSync(tempPath, {
        force: true,
        maxRetries: 3,
        recursive: true,
        retryDelay: 100,
      })
    } catch {
      // Best-effort cleanup on shutdown.
    } finally {
      tempPathsToClean.delete(tempPath)
    }
  }

  maybeRemoveTempPathCleanupHooks()
}

function installTempPathCleanupHooks(): void {
  if (tempPathCleanupHooksInstalled) {
    return
  }

  tempPathCleanupHooksInstalled = true
  process.on('exit', cleanupRegisteredTempPathsSync)

  for (const signal of TEMP_PATH_CLEANUP_SIGNALS) {
    process.on(signal, handleTempPathCleanupSignal)
  }
}

function maybeRemoveTempPathCleanupHooks(): void {
  if (!tempPathCleanupHooksInstalled || tempPathsToClean.size > 0) {
    return
  }

  tempPathCleanupHooksInstalled = false
  process.off('exit', cleanupRegisteredTempPathsSync)

  for (const signal of TEMP_PATH_CLEANUP_SIGNALS) {
    process.off(signal, handleTempPathCleanupSignal)
  }
}

function handleTempPathCleanupSignal(signal: NodeJS.Signals): void {
  cleanupRegisteredTempPathsSync()
  process.exit(SIGNAL_EXIT_CODES[signal] ?? 1)
}
