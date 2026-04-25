import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export interface ScriptResult {
  stderr: string
  status: number | null
  stdout: string
}

interface RunScriptOptions {
  strict?: boolean
}

const cliPath = fileURLToPath(new URL('../dist/worktree-helper.js', import.meta.url))

export function initializeRepositoryScript(extra = ''): string {
  return [
    'mkdir -p "$WTH_TEST_ROOT/repo"',
    'cd "$WTH_TEST_ROOT/repo"',
    'git init -b main >/dev/null',
    'git config user.name tester',
    'git config user.email tester@example.com',
    'echo initial > README.md',
    'git add README.md',
    'git commit -m init >/dev/null',
    extra,
  ]
    .filter((line) => line.length > 0)
    .join('\n')
}

export function runInTempDir(script: string, options: RunScriptOptions = {}): ScriptResult {
  const testRoot = mkdtempSync('/tmp/worktree-helper-test-')
  const strictPrefix = options.strict === false ? '' : 'set -euo pipefail\n'
  const fullScript = [strictPrefix, 'export WTH_CLI="$WTH_CLI_PATH"', script].join('\n')

  mkdirSync(path.join(testRoot, 'home'), { recursive: true })
  mkdirSync(path.join(testRoot, 'xdg'), { recursive: true })

  try {
    const result = spawnSync('bash', ['-lc', fullScript], {
      cwd: testRoot,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: '1',
        HOME: path.join(testRoot, 'home'),
        WTH_CLI_PATH: cliPath,
        WTH_TEST_ROOT: testRoot,
        XDG_CONFIG_HOME: path.join(testRoot, 'xdg'),
      },
      maxBuffer: 10 * 1024 * 1024,
    })

    return normalizeSpawnResult(result)
  } finally {
    rmSync(testRoot, {
      force: true,
      maxRetries: 3,
      recursive: true,
      retryDelay: 100,
    })
  }
}

function normalizeSpawnResult(result: SpawnSyncReturns<string>): ScriptResult {
  return {
    status: result.status,
    stderr: result.stderr,
    stdout: result.stdout,
  }
}
