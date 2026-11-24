import fs from 'node:fs/promises'
import path from 'node:path'

import { runCLI } from '../src/cli.js'
import { runGit } from '../src/git.js'
import type { CommandContext, OutputWriter } from '../src/types.js'
import { createWorktree } from '../src/worktrees.js'

interface CLIResult {
  exitCode: number
  stderr: string
  stdout: string
}

interface OutputCapture {
  readonly context: CommandContext
  readonly stderr: string
  readonly stdout: string
}

export interface TempRepo {
  readonly repoPath: string
  readonly rootPath: string
}

export async function withTempRepo<T>(callback: (repo: TempRepo) => Promise<T>) {
  return await withTempDir(async (rootPath) => {
    const repoPath = path.join(rootPath, 'repo')

    await fs.mkdir(repoPath, { recursive: true })
    await git(['init', '-b', 'main'], repoPath)
    await git(['config', 'user.name', 'tester'], repoPath)
    await git(['config', 'user.email', 'tester@example.com'], repoPath)
    await commitFile(repoPath, 'README.md', 'initial\n', 'init')

    return await callback({ repoPath, rootPath } satisfies TempRepo)
  })
}

export async function withTempDir<T>(callback: (rootPath: string) => Promise<T>) {
  const rootPath = await fs.mkdtemp('/tmp/worktree-helper-test-')

  try {
    return await callback(rootPath)
  } finally {
    await fs.rm(rootPath, {
      force: true,
      maxRetries: 3,
      recursive: true,
      retryDelay: 100,
    })
  }
}

export async function invokeCLI(argv: string[], cwd?: string) {
  const capture = createOutputCapture(cwd)
  const exitCode = await runCLI(argv, capture.context)

  return {
    exitCode,
    stderr: capture.stderr,
    stdout: capture.stdout,
  } satisfies CLIResult
}

export function createOutputCapture(cwd?: string) {
  let stdout = ''
  let stderr = ''

  const stdoutWriter = {
    write(chunk: string) {
      stdout += chunk
    },
  } satisfies OutputWriter

  const stderrWriter = {
    write(chunk: string) {
      stderr += chunk
    },
  } satisfies OutputWriter

  const context = {
    cwd,
    stderr: stderrWriter,
    stdout: stdoutWriter,
  } satisfies CommandContext

  return {
    context,
    get stderr() {
      return stderr
    },
    get stdout() {
      return stdout
    },
  } satisfies OutputCapture
}

export async function branchExists(branch: string, cwd: string) {
  return (await gitExitCode(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], cwd)) === 0
}

export async function gitExitCode(args: string[], cwd: string) {
  const result = await runGit(args, { allowFailure: true, cwd })
  return result.exitCode
}

export async function setupOverwrittenMergeHistory(repoPath: string, laterCommits: number) {
  const featurePath = await createWorktree('feature', { cwd: repoPath })
  await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
  await commitFile(repoPath, 'feature.txt', 'feature\n', 'copied')
  await commitFile(repoPath, 'feature.txt', 'rewrite\n', 'rewrite')

  for (let index = 1; index <= laterCommits; index += 1) {
    await commitFile(repoPath, `later-${index}.txt`, `${index}\n`, `later-${index}`)
  }

  return featurePath
}

export async function commitFile(repoPath: string, relativePath: string, content: string, message: string) {
  await writeTextFile(path.join(repoPath, relativePath), content)
  await git(['add', relativePath], repoPath)
  await git(['commit', '-m', message], repoPath)
}

export async function git(args: string[], cwd: string) {
  const result = await runGit(args, { cwd })
  return result.stdout.trim()
}

export async function writeTextFile(filePath: string, content: string) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, content, 'utf8')
}

export async function readTextFile(filePath: string) {
  return await fs.readFile(filePath, 'utf8')
}

export async function pathExists(targetPath: string) {
  try {
    await fs.lstat(targetPath)
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false
    }

    throw error
  }
}
