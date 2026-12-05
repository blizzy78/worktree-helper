import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'

import { UserError } from './errors.js'

interface OutputWriter {
  write(chunk: string): unknown
}

interface CommandRuntimeOptions {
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

export interface CommandRuntime {
  readonly cwd: string
  ensureCWDOutside(worktreePath: string): Promise<void>
  runBash(command: string, cwd: string): Promise<CommandResult>
  readonly stderr: OutputWriter
  readonly stdout: OutputWriter
}

export interface RepositoryWorkspace {
  ensureDisjointTarget(targetPath: string): Promise<void>
  readonly rootPath: string
  runGit(args: string[], options?: RunGitOptions): Promise<CommandResult>
}

export function createCommandRuntime(options: CommandRuntimeOptions = {}): CommandRuntime {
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
  }
}

export async function resolveRepositoryWorkspace(cwd: string): Promise<RepositoryWorkspace> {
  const result = await runGitInDirectory(['rev-parse', '--show-toplevel'], cwd, { allowFailure: true })

  if (result.exitCode !== 0) {
    throw new UserError('current working directory is not inside a git repository')
  }

  const rootPath = result.stdout.trim()

  return {
    ensureDisjointTarget: async (targetPath) => {
      const [resolvedRootPath, resolvedTargetPath] = await Promise.all([
        resolveCanonicalPath(rootPath),
        resolveCanonicalPath(targetPath),
      ])

      if (
        isSameOrNestedPath(resolvedTargetPath, resolvedRootPath) ||
        isSameOrNestedPath(resolvedRootPath, resolvedTargetPath)
      ) {
        throw new UserError(`target directory cannot overlap the current worktree root: ${targetPath}`)
      }
    },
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
