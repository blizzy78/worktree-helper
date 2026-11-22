import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { createWorktree } from '../src/worktrees.js'
import { commitFile, git, invokeCLI, withTempDir, withTempRepo, writeTextFile } from './helpers.js'

describe('CLI help and argument validation', () => {
  it('lists recognized configuration properties outside a git repository', async () => {
    await withTempDir(async (rootPath) => {
      const result = await invokeCLI(['config', 'props'], rootPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('hook.post-create')
      expect(result.stdout).toContain('copy.include')
    })
  })

  it.each([
    [['run-hook', '--help'], 'Run a named hook on demand'],
    [['run-hook', 'copy', '--help'], 'Copy files'],
    [['run-hook', 'post-create', '--help'], 'Run post-create commands'],
  ])('prints help for %s outside a git repository', async (argv, expectedHelp) => {
    await withTempDir(async (rootPath) => {
      const result = await invokeCLI(argv, rootPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain(expectedHelp)
    })
  })

  it.each([
    [['run-hook', 'missing'], "error: unknown command 'missing'"],
    [['run-hook', 'copy'], "error: missing required argument 'directory'"],
    [['run-hook', 'copy', 'target', 'extra'], 'error: too many arguments for'],
    [['run-hook', 'post-create'], "error: missing required argument 'directory'"],
    [['run-hook', 'post-create', 'target', 'extra'], 'error: too many arguments for'],
  ])('reports Commander argument error for %s inside a repository', async (argv, expectedError) => {
    await withTempRepo(async ({ repoPath }) => {
      const result = await invokeCLI(argv, repoPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain(expectedError)
    })
  })
})

describe('CLI command wiring and output formatting', () => {
  it('wires config set, add, get, and unset commands', async () => {
    await withTempRepo(async ({ repoPath }) => {
      expect((await invokeCLI(['config', 'set', 'worktrees.dir', '../trees'], repoPath)).exitCode).toBe(0)
      expect((await invokeCLI(['config', 'add', 'reviewers', 'alice'], repoPath)).exitCode).toBe(0)
      expect((await invokeCLI(['config', 'add', 'reviewers', 'bob'], repoPath)).exitCode).toBe(0)

      const getResult = await invokeCLI(['config', 'get', 'reviewers'], repoPath)
      expect(getResult.exitCode).toBe(0)
      expect(getResult.stdout.trim().split(/\r?\n/u)).toEqual(['alice', 'bob'])

      expect((await invokeCLI(['config', 'unset', 'reviewers'], repoPath)).exitCode).toBe(0)

      const missingResult = await invokeCLI(['config', 'get', 'reviewers'], repoPath)
      expect(missingResult.exitCode).toBe(1)
      expect(missingResult.stderr).toContain('configuration property is not set: wth.reviewers')
    })
  })

  it('formats created worktree output and forwards --from', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await git(['branch', 'seed'], repoPath)
      await commitFile(repoPath, 'README.md', 'initial\nsecond\n', 'second')

      const result = await invokeCLI(['new', '--from', 'seed', 'topic'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(`Created worktree for branch topic in ${path.join(rootPath, 'topic')}\n`)
    })
  })

  it('formats worktree list output for ls', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await createWorktree('alpha', undefined, { cwd: repoPath })

      const result = await invokeCLI(['ls'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('main')
      expect(result.stdout).toContain('alpha')
    })
  })

  it('formats merge classification output and forwards -n', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const emptyResult = await invokeCLI(['merged'], repoPath)
      expect(emptyResult.exitCode).toBe(0)
      expect(emptyResult.stdout).toBe('No other local branches to compare\n')

      await git(['branch', 'target'], repoPath)
      const branchResult = await invokeCLI(['merged', '-n', 'all', 'target'], repoPath)
      expect(branchResult.exitCode).toBe(0)
      expect(branchResult.stdout).toBe('\u001B[32mtarget\u001B[0m  \u001B[32mexact\u001B[0m\n')

      const invalidResult = await invokeCLI(['merged', '--number=0'], repoPath)
      expect(invalidResult.exitCode).toBe(1)
      expect(invalidResult.stderr).toContain('merged requires -n, --number to be a positive integer or "all": 0')
    })
  })

  it('formats rm output for worktree-only and branch-deleting removals', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await createWorktree('alpha', undefined, { cwd: repoPath })
      const keepBranchResult = await invokeCLI(['rm', 'alpha'], repoPath)
      expect(keepBranchResult.exitCode).toBe(0)
      expect(keepBranchResult.stdout).toBe(`Deleted worktree ${path.join(rootPath, 'alpha')} for branch alpha\n`)

      await createWorktree('beta', undefined, { cwd: repoPath })
      const deleteBranchResult = await invokeCLI(['rm', '-B', 'beta'], repoPath)
      expect(deleteBranchResult.exitCode).toBe(0)
      expect(deleteBranchResult.stdout).toBe(`Deleted worktree ${path.join(rootPath, 'beta')} and branch beta\n`)
    })
  })

  it('captures hook replay output through run-hook subcommands', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      await addConfigValue('copy.include', 'notes.local', repoPath)

      const copyResult = await invokeCLI(['run-hook', 'copy', targetDir], repoPath)
      expect(copyResult.exitCode).toBe(0)
      expect(copyResult.stdout).toContain('Copying files')

      const postCreateResult = await invokeCLI(['run-hook', 'post-create', targetDir], repoPath)
      expect(postCreateResult.exitCode).toBe(0)
      expect(postCreateResult.stdout).toContain('No post-create hooks configured')
    })
  })
})
