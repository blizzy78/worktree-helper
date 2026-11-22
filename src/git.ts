import { spawn } from 'node:child_process'

import { UserError } from './errors.js'
import type { CommandResult, OutputWriter } from './types.js'

interface RunGitOptions {
  allowFailure?: boolean
  cwd?: string
  env?: NodeJS.ProcessEnv
}

interface RunShellCommandOptions {
  allowFailure?: boolean
  cwd?: string
  env?: NodeJS.ProcessEnv
  mirrorOutput?: boolean
  stderr?: OutputWriter
  stdout?: OutputWriter
}

export const DEFAULT_WORKTREES_DIR = '..'

export async function runGit(args: string[], options: RunGitOptions = {}) {
  const result = await runCommand('git', args, { cwd: options.cwd, env: options.env })

  if (!options.allowFailure && result.exitCode !== 0) {
    throw new UserError(formatGitError(args, result))
  }

  return result
}

export async function runBashCommand(command: string, options: RunShellCommandOptions = {}) {
  const result = await runCommand('bash', ['-lc', command], {
    cwd: options.cwd,
    env: options.env,
    mirrorOutput: options.mirrorOutput,
    stderr: options.stderr,
    stdout: options.stdout,
  })

  if (!options.allowFailure && result.exitCode !== 0) {
    throw new UserError(formatShellError(command, result))
  }

  return result
}

export async function ensureBranchNameIsValid(branch: string, cwd?: string) {
  const result = await runGit(['check-ref-format', '--branch', branch], {
    allowFailure: true,
    cwd,
  })

  if (result.exitCode !== 0) {
    throw new UserError(`invalid branch name: ${branch}`)
  }
}

export async function ensureInsideGitRepository(cwd?: string) {
  const result = await runGit(['rev-parse', '--show-toplevel'], {
    allowFailure: true,
    cwd,
  })

  if (result.exitCode !== 0) {
    throw new UserError('current working directory is not inside a git repository')
  }
}

export async function getCurrentWorktreeRoot(cwd?: string) {
  const result = await runGit(['rev-parse', '--show-toplevel'], { cwd })
  return result.stdout.trim()
}

export async function ensureRevisionExists(revision: string, cwd?: string) {
  const result = await runGit(['rev-parse', '--verify', '--quiet', `${revision}^{commit}`], {
    allowFailure: true,
    cwd,
  })

  if (result.exitCode !== 0) {
    throw new UserError(`source branch point does not exist: ${revision}`)
  }
}

export async function ensureLocalBranchExists(branch: string, cwd?: string) {
  if (!(await localBranchExists(branch, cwd))) {
    throw new UserError(`local branch does not exist: ${branch}`)
  }
}

export async function localBranchExists(branch: string, cwd?: string) {
  const result = await runGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], {
    allowFailure: true,
    cwd,
  })

  return result.exitCode === 0
}

function formatGitError(args: string[], result: CommandResult) {
  const message = result.stderr.trim() || result.stdout.trim()

  if (message.length > 0) {
    return message
  }

  return `git ${args.join(' ')} failed with exit code ${result.exitCode}`
}

function formatShellError(command: string, result: CommandResult) {
  const message = result.stderr.trim() || result.stdout.trim()

  if (message.length > 0) {
    return message
  }

  return `bash -lc ${JSON.stringify(command)} failed with exit code ${result.exitCode}`
}

async function runCommand(
  command: string,
  args: string[],
  options: {
    cwd?: string
    env?: NodeJS.ProcessEnv
    mirrorOutput?: boolean
    stderr?: OutputWriter
    stdout?: OutputWriter
  } = {},
) {
  const stdoutWriter = options.stdout ?? process.stdout
  const stderrWriter = options.stderr ?? process.stderr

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

    if (options.mirrorOutput) {
      stdoutWriter.write(chunk)
    }
  })

  child.stderr.on('data', (chunk: string) => {
    stderr += chunk

    if (options.mirrorOutput) {
      stderrWriter.write(chunk)
    }
  })

  const exitCode = await new Promise<number>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => resolve(code ?? 1))
  })

  return { exitCode, stderr, stdout } satisfies CommandResult
}
