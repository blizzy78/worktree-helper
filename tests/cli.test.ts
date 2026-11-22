import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue, getConfigValues, setConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
import { createWorktree } from '../src/worktrees.js'
import {
  branchExists,
  commitFile,
  git,
  invokeCLI,
  pathExists,
  withTempDir,
  withTempRepo,
  writeTextFile,
} from './helpers.js'

describe('CLI help and argument validation', () => {
  it('lists recognized configuration properties outside a git repository', async () => {
    await withTempDir(async (rootPath) => {
      const result = await invokeCLI(['config', 'props'], rootPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('hook.post-create')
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

  it('reports an unknown hook subcommand inside a repository', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const result = await invokeCLI(['run-hook', 'missing'], repoPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain("error: unknown command 'missing'")
    })
  })
})

describe('CLI config command wiring', () => {
  it('sets a repository-scoped configuration value through config set', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const result = await invokeCLI(['config', 'set', 'worktrees.dir', '../trees'], repoPath)

      expect(result.exitCode).toBe(0)
      await expect(getConfigValues('worktrees.dir', repoPath)).resolves.toEqual(['../trees'])
    })
  })

  it('adds multi-valued configuration entries through config add', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const firstResult = await invokeCLI(['config', 'add', 'reviewers', 'alice'], repoPath)
      const secondResult = await invokeCLI(['config', 'add', 'reviewers', 'bob'], repoPath)

      expect(firstResult.exitCode).toBe(0)
      expect(secondResult.exitCode).toBe(0)
      await expect(getConfigValues('reviewers', repoPath)).resolves.toEqual(['alice', 'bob'])
    })
  })

  it('prints configured values one per line through config get', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await addConfigValue('reviewers', 'alice', repoPath)
      await addConfigValue('reviewers', 'bob', repoPath)

      const result = await invokeCLI(['config', 'get', 'reviewers'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe('alice\nbob\n')
    })
  })

  it('unsets a configured property through config unset', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await setConfigValue('worktrees.dir', '../trees', repoPath)

      const result = await invokeCLI(['config', 'unset', 'worktrees.dir'], repoPath)

      expect(result.exitCode).toBe(0)
      await expect(getConfigValues('worktrees.dir', repoPath)).rejects.toThrow(UserError)
    })
  })

  it('reports a missing configuration property on stderr through config get', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const result = await invokeCLI(['config', 'get', 'reviewers'], repoPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('configuration property is not set: wth.reviewers')
    })
  })
})

describe('CLI worktree command wiring', () => {
  it('formats created worktree output on new', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const result = await invokeCLI(['new', 'topic'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(`Created worktree for branch topic in ${path.join(rootPath, 'topic')}\n`)
    })
  })

  it('forwards --from on new to branch from the requested commit-ish', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await git(['branch', 'seed'], repoPath)
      await commitFile(repoPath, 'README.md', 'initial\nsecond\n', 'second')
      const seedHead = await git(['rev-parse', 'seed'], repoPath)

      const result = await invokeCLI(['new', '--from', 'seed', 'topic'], repoPath)

      expect(result.exitCode).toBe(0)
      await expect(git(['rev-parse', 'HEAD'], path.join(rootPath, 'topic'))).resolves.toBe(seedHead)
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

  it('formats rm output when keeping the branch', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await createWorktree('alpha', undefined, { cwd: repoPath })

      const result = await invokeCLI(['rm', 'alpha'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(`Deleted worktree ${path.join(rootPath, 'alpha')} for branch alpha\n`)
    })
  })

  it('formats rm output when deleting the branch with -B', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await createWorktree('beta', undefined, { cwd: repoPath })

      const result = await invokeCLI(['rm', '-B', 'beta'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(`Deleted worktree ${path.join(rootPath, 'beta')} and branch beta\n`)
    })
  })

  it('forwards -B on rm to delete the branch', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await createWorktree('beta', undefined, { cwd: repoPath })

      const result = await invokeCLI(['rm', '-B', 'beta'], repoPath)

      expect(result.exitCode).toBe(0)
      await expect(branchExists('beta', repoPath)).resolves.toBe(false)
    })
  })

  it('forwards --force on rm to remove a dirty worktree', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const alphaPath = await createWorktree('alpha', undefined, { cwd: repoPath })
      await writeTextFile(path.join(alphaPath, 'dirty.txt'), 'dirty\n')

      const result = await invokeCLI(['rm', '--force', 'alpha'], repoPath)

      expect(result.exitCode).toBe(0)
      await expect(pathExists(alphaPath)).resolves.toBe(false)
    })
  })
})

describe('CLI merged command wiring', () => {
  it('reports when merged finds no other local branches', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const result = await invokeCLI(['merged'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe('No other local branches to compare\n')
    })
  })

  it('forwards the -n search limit on merged', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const featurePath = await createWorktree('feature', undefined, { cwd: repoPath })
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await commitFile(repoPath, 'feature.txt', 'feature\n', 'copied')
      await commitFile(repoPath, 'feature.txt', 'rewrite\n', 'rewrite')

      const result = await invokeCLI(['merged', '-n', '1', 'main'], featurePath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(
        '\u001B[31mmain\u001B[0m  \u001B[31mpartial or none (within latest 1 commits)\u001B[0m\n',
      )
    })
  })

  it('reports invalid --number values on merged to stderr', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const result = await invokeCLI(['merged', '--number=0'], repoPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('merged requires -n, --number to be a positive integer or "all": 0')
    })
  })
})

describe('CLI run-hook command wiring', () => {
  it('writes copy hook progress to stdout through run-hook copy', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      await addConfigValue('copy.include', 'notes.local', repoPath)

      const result = await invokeCLI(['run-hook', 'copy', targetDir], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('Copying files')
    })
  })

  it('writes post-create hook status to stdout through run-hook post-create', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })

      const result = await invokeCLI(['run-hook', 'post-create', targetDir], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('No post-create hooks configured')
    })
  })
})
