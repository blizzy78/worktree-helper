import { rmSync } from 'node:fs'

type CleanupSignal = 'SIGINT' | 'SIGTERM'

const TEMP_PATH_CLEANUP_SIGNALS: CleanupSignal[] = ['SIGINT', 'SIGTERM']
const SIGNAL_EXIT_CODES = {
  SIGINT: 130,
  SIGTERM: 143,
} satisfies Record<CleanupSignal, number>

const tempPathsToClean = new Set<string>()
let tempPathCleanupHooksInstalled = false

export function registerTempPathForCleanup(tempPath: string) {
  tempPathsToClean.add(tempPath)
  installTempPathCleanupHooks()
}

export function unregisterTempPathForCleanup(tempPath: string) {
  tempPathsToClean.delete(tempPath)
  maybeRemoveTempPathCleanupHooks()
}

export function cleanupRegisteredTempPathsSync() {
  for (const tempPath of tempPathsToClean) {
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

function installTempPathCleanupHooks() {
  if (tempPathCleanupHooksInstalled) {
    return
  }

  tempPathCleanupHooksInstalled = true
  process.on('exit', cleanupRegisteredTempPathsSync)

  for (const signal of TEMP_PATH_CLEANUP_SIGNALS) {
    process.on(signal, handleTempPathCleanupSignal)
  }
}

function maybeRemoveTempPathCleanupHooks() {
  if (!tempPathCleanupHooksInstalled || tempPathsToClean.size > 0) {
    return
  }

  tempPathCleanupHooksInstalled = false
  process.off('exit', cleanupRegisteredTempPathsSync)

  for (const signal of TEMP_PATH_CLEANUP_SIGNALS) {
    process.off(signal, handleTempPathCleanupSignal)
  }
}

function handleTempPathCleanupSignal(signal: CleanupSignal) {
  cleanupRegisteredTempPathsSync()
  process.exit(SIGNAL_EXIT_CODES[signal])
}
