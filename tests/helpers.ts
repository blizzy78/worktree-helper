import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { runCLI } from '../src/cli.js'
import {
  createExecutionContext,
  type ExecutionContext,
  type RepositoryWorkspace,
  resolveRepositoryWorkspace,
} from '../src/runtime.js'
import { createWorktree } from '../src/worktrees.js'

interface CLIResult {
  exitCode: number
  stderr: string
  stdout: string
}

interface CapturedOutput {
  readonly stderr: string
  readonly stdout: string
}

interface TestExecutionContext {
  readonly context: ExecutionContext
  readonly output: CapturedOutput
}

interface TempRepo {
  readonly context: ExecutionContext
  readonly output: CapturedOutput
  readonly repoPath: string
  readonly rootPath: string
  readonly workspace: RepositoryWorkspace
}

export async function withTempRepo<T>(callback: (repo: TempRepo) => Promise<T>) {
  return await withTempDir(async (rootPath) => {
    const repoPath = path.join(rootPath, 'repo')

    await fs.mkdir(repoPath, { recursive: true })
    await git(['init', '-b', 'main'], repoPath)
    await git(['config', 'user.name', 'tester'], repoPath)
    await git(['config', 'user.email', 'tester@example.com'], repoPath)
    await commitFile(repoPath, 'README.md', 'initial\n', 'init')

    const workspace = await resolveRepositoryWorkspace(repoPath)
    const testContext = createTestExecutionContext(repoPath)

    return await callback({ ...testContext, repoPath, rootPath, workspace } satisfies TempRepo)
  })
}

export async function withTempDir<T>(callback: (rootPath: string) => Promise<T>) {
  const rootPath = await fs.mkdtemp('/tmp/worktree-helper-test-')

  try {
    return await callback(rootPath)
  } finally {
    await fs.rm(rootPath, {
      force: true,
      recursive: true,
    })
  }
}

export async function invokeCLI(argv: string[], cwd: string) {
  const { context, output } = createTestExecutionContext(cwd)
  const exitCode = await runCLI(argv, context)

  return {
    exitCode,
    stderr: output.stderr,
    stdout: output.stdout,
  } satisfies CLIResult
}

export function createTestExecutionContext(cwd: string) {
  let stdout = ''
  let stderr = ''

  const context = createExecutionContext({
    cwd,
    stderr: {
      write(chunk) {
        stderr += chunk
      },
    },
    stdout: {
      write(chunk) {
        stdout += chunk
      },
    },
  })

  return {
    context,
    output: {
      get stderr() {
        return stderr
      },
      get stdout() {
        return stdout
      },
    },
  } satisfies TestExecutionContext
}

export async function branchExists(branch: string, cwd: string) {
  return (await gitExitCode(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], cwd)) === 0
}

export async function gitExitCode(args: string[], cwd: string) {
  const result = await runTestGit(args, cwd)
  return result.exitCode
}

export async function setupOverwrittenMergeHistory(
  workspace: RepositoryWorkspace,
  context: ExecutionContext,
  laterCommits: number,
) {
  const featurePath = await createWorktree(workspace, context, 'feature')
  await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
  await commitFile(workspace.rootPath, 'feature.txt', 'feature\n', 'copied')
  await commitFile(workspace.rootPath, 'feature.txt', 'rewrite\n', 'rewrite')

  for (let index = 1; index <= laterCommits; index += 1) {
    await commitFile(workspace.rootPath, `later-${index}.txt`, `${index}\n`, `later-${index}`)
  }

  return featurePath
}

export async function commitFile(repoPath: string, relativePath: string, content: string, message: string) {
  await writeTextFile(path.join(repoPath, relativePath), content)
  await git(['add', relativePath], repoPath)
  await git(['commit', '-m', message], repoPath)
}

export async function git(args: string[], cwd: string) {
  const result = await runTestGit(args, cwd)

  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || `git ${args.join(' ')} failed`)
  }

  return result.stdout.trim()
}

const execFileAsync = promisify(execFile)

async function runTestGit(args: string[], cwd: string) {
  try {
    const { stderr, stdout } = await execFileAsync('git', args, { cwd, encoding: 'utf8' })
    return { exitCode: 0, stderr, stdout }
  } catch (error) {
    if (error instanceof Error && 'code' in error && typeof error.code === 'number') {
      const stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : ''
      const stdout = 'stdout' in error && typeof error.stdout === 'string' ? error.stdout : ''
      return { exitCode: error.code, stderr, stdout }
    }

    throw error
  }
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
