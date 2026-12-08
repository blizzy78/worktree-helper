import { spawn } from 'node:child_process'
import fsSync from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { UserError } from './errors.js'

type CleanupSignal = 'SIGINT' | 'SIGTERM'

const TEMP_PATH_CLEANUP_SIGNALS: CleanupSignal[] = ['SIGINT', 'SIGTERM']
const SIGNAL_EXIT_CODES = {
  SIGINT: 130,
  SIGTERM: 143,
} satisfies Record<CleanupSignal, number>

const tempPathsToClean = new Map<string, OutputWriter>()
let tempPathCleanupHandlersRegistered = false

interface OutputWriter {
  write(chunk: string): unknown
}

interface ExecutionContextOptions {
  cwd?: string
  stderr?: OutputWriter
  stdout?: OutputWriter
}

interface CommandResult {
  exitCode: number
  stderr: string
  stdout: string
}

interface RunGitOptions {
  allowFailure?: boolean
  env?: NodeJS.ProcessEnv
}

interface RunCommandOptions {
  cwd: string
  env?: NodeJS.ProcessEnv
  stderr?: OutputWriter
  stdout?: OutputWriter
}

export interface ExecutionContext {
  readonly cwd: string
  ensureCWDOutside(worktreePath: string): Promise<void>
  runBash(command: string, cwd: string): Promise<CommandResult>
  readonly stderr: OutputWriter
  readonly stdout: OutputWriter
  withTempDirectory<T>(prefix: string, callback: (directory: string) => Promise<T>): Promise<T>
}

export interface RepositoryWorkspace {
  ensureDisjointTarget(targetPath: string): Promise<void>
  overlapsRoot(candidatePath: string): Promise<boolean>
  readonly rootPath: string
  runGit(args: string[], options?: RunGitOptions): Promise<CommandResult>
}

export function createExecutionContext(options: ExecutionContextOptions = {}): ExecutionContext {
  const cwd = options.cwd ?? process.cwd()
  const stderr = options.stderr ?? process.stderr
  const stdout = options.stdout ?? process.stdout

  return {
    cwd,
    ensureCWDOutside: async (worktreePath) => {
      const [resolvedCWD, resolvedWorktreePath] = await Promise.all([
        resolveCanonicalPath(cwd),
        resolveCanonicalPath(worktreePath),
      ])

      if (isSameOrNestedPath(resolvedCWD, resolvedWorktreePath)) {
        throw new UserError(`current working directory is inside worktree: ${worktreePath}`)
      }
    },
    runBash: async (command, targetCWD) =>
      await runCommand('bash', ['-lc', command], {
        cwd: targetCWD,
        stderr,
        stdout,
      }),
    stderr,
    stdout,
    withTempDirectory: async (prefix, callback) => await withTempDirectory(prefix, stderr, callback),
  }
}

export async function resolveRepositoryWorkspace(cwd: string): Promise<RepositoryWorkspace> {
  const result = await runGitInDirectory(['rev-parse', '--show-toplevel'], cwd, { allowFailure: true })

  if (result.exitCode !== 0) {
    throw new UserError('current working directory is not inside a git repository')
  }

  const rootPath = result.stdout.trim()
  const overlapsRoot = async (candidatePath: string) => {
    const [resolvedRootPath, resolvedCandidatePath] = await Promise.all([
      resolveCanonicalPath(rootPath),
      resolveCanonicalPath(candidatePath),
    ])

    return (
      isSameOrNestedPath(resolvedCandidatePath, resolvedRootPath) ||
      isSameOrNestedPath(resolvedRootPath, resolvedCandidatePath)
    )
  }

  return {
    ensureDisjointTarget: async (targetPath) => {
      if (await overlapsRoot(targetPath)) {
        throw new UserError(`target directory cannot overlap the current worktree root: ${targetPath}`)
      }
    },
    overlapsRoot,
    rootPath,
    runGit: async (args, options) => await runGitInDirectory(args, rootPath, options),
  }
}

async function runGitInDirectory(args: string[], cwd: string, options: RunGitOptions = {}) {
  const result = await runCommand('git', args, { cwd, env: options.env })

  if (!options.allowFailure && result.exitCode !== 0) {
    throw new UserError(formatGitError(args, result))
  }

  return result
}

function formatGitError(args: string[], result: CommandResult) {
  const message = result.stderr.trim() || result.stdout.trim()

  if (message.length > 0) {
    return message
  }

  return `git ${args.join(' ')} failed with exit code ${result.exitCode}`
}

async function runCommand(command: string, args: string[], options: RunCommandOptions) {
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let stdout = ''
  let stderr = ''

  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')

  child.stdout.on('data', (chunk: string) => {
    stdout += chunk
    options.stdout?.write(chunk)
  })

  child.stderr.on('data', (chunk: string) => {
    stderr += chunk
    options.stderr?.write(chunk)
  })

  const exitCode = await new Promise<number>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => resolve(code ?? 1))
  })

  return { exitCode, stderr, stdout } satisfies CommandResult
}

async function resolveCanonicalPath(targetPath: string) {
  let currentPath = path.resolve(targetPath)
  const trailingSegments: string[] = []

  for (;;) {
    try {
      const resolvedAncestor = await fs.realpath(currentPath)

      return trailingSegments.length === 0
        ? resolvedAncestor
        : path.join(resolvedAncestor, ...trailingSegments.reverse())
    } catch (error) {
      const parentPath = path.dirname(currentPath)

      if (!isMissingAncestorError(error) || parentPath === currentPath) {
        throw error
      }

      trailingSegments.push(path.basename(currentPath))
      currentPath = parentPath
    }
  }
}

function isSameOrNestedPath(candidatePath: string, rootPath: string) {
  const relativePath = path.relative(rootPath, candidatePath)

  return (
    relativePath === '' ||
    (relativePath !== '..' && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath))
  )
}

function isMissingAncestorError(error: unknown) {
  return error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}

async function withTempDirectory<T>(
  prefix: string,
  stderr: OutputWriter,
  callback: (directory: string) => Promise<T>,
): Promise<T> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  tempPathsToClean.set(directory, stderr)
  registerTempPathCleanupHandlers()

  try {
    return await callback(directory)
  } finally {
    try {
      await fs.rm(directory, { force: true, recursive: true })
    } finally {
      tempPathsToClean.delete(directory)
      maybeUnregisterTempPathCleanupHandlers()
    }
  }
}

function registerTempPathCleanupHandlers() {
  if (tempPathCleanupHandlersRegistered) {
    return
  }

  tempPathCleanupHandlersRegistered = true
  process.on('exit', cleanupRegisteredTempPathsSync)

  for (const signal of TEMP_PATH_CLEANUP_SIGNALS) {
    process.on(signal, handleTempPathCleanupSignal)
  }
}

function handleTempPathCleanupSignal(signal: CleanupSignal) {
  cleanupRegisteredTempPathsSync()
  process.exit(SIGNAL_EXIT_CODES[signal])
}

function cleanupRegisteredTempPathsSync() {
  for (const [tempPath, stderr] of tempPathsToClean) {
    try {
      fsSync.rmSync(tempPath, {
        force: true,
        recursive: true,
      })
    } catch (error) {
      stderr.write(`failed to remove temporary directory ${tempPath}: ${formatTempPathCleanupError(error)}\n`)
    } finally {
      tempPathsToClean.delete(tempPath)
    }
  }

  maybeUnregisterTempPathCleanupHandlers()
}

function formatTempPathCleanupError(error: unknown) {
  if (error instanceof Error && error.message.length > 0) {
    return error.message
  }

  return String(error)
}

function maybeUnregisterTempPathCleanupHandlers() {
  if (!tempPathCleanupHandlersRegistered || tempPathsToClean.size > 0) {
    return
  }

  tempPathCleanupHandlersRegistered = false
  process.off('exit', cleanupRegisteredTempPathsSync)

  for (const signal of TEMP_PATH_CLEANUP_SIGNALS) {
    process.off(signal, handleTempPathCleanupSignal)
  }
}
