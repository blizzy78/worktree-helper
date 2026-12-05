import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { createWorktree } from '../src/worktrees.js'
import { branchExists, commitFile, git, invokeCLI, pathExists, withTempRepo, writeTextFile } from './helpers.js'

describe('CLI new command wiring', () => {
  it('formats created worktree output on new', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const result = await invokeCLI(['new', 'topic'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(`Created worktree for branch topic in ${path.join(rootPath, 'topic')}\n`)
    })
  })

  it.each([
    ['long flag', ['new', '--from', 'seed', 'topic']],
    ['short flag', ['new', '-f', 'seed', 'topic']],
  ])('forwards source revision %s on new', async (_label, argv) => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await git(['branch', 'seed'], repoPath)
      await commitFile(repoPath, 'README.md', 'initial\nsecond\n', 'second')
      const seedHead = await git(['rev-parse', 'seed'], repoPath)

      const result = await invokeCLI(argv, repoPath)

      expect(result.exitCode).toBe(0)
      await expect(git(['rev-parse', 'HEAD'], path.join(rootPath, 'topic'))).resolves.toBe(seedHead)
    })
  })

  it.each([
    ['long flag', ['new', '--dir', '../custom-topic', 'topic']],
    ['short flag', ['new', '-d', '../custom-topic', 'topic']],
  ])('forwards explicit directory %s on new', async (_label, argv) => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const expectedPath = path.join(rootPath, 'custom-topic')

      const result = await invokeCLI(argv, repoPath)

      expect(result.exitCode).toBe(0)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
    })
  })

  it.each([
    ['long flag', ['new', '--dir', '../custom-topic', 'topic']],
    ['short flag', ['new', '-d', '../custom-topic', 'topic']],
  ])('formats created worktree output with explicit directory %s', async (_label, argv) => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const expectedPath = path.join(rootPath, 'custom-topic')

      const result = await invokeCLI(argv, repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(`Created worktree for branch topic in ${expectedPath}\n`)
    })
  })

  it('accepts a whitespace directory name in --dir on new', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const expectedPath = path.join(rootPath, '   ')

      const result = await invokeCLI(['new', '--dir', '../   ', 'topic'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(`Created worktree for branch topic in ${expectedPath}\n`)
    })
  })
})

describe('CLI new command hook output and validation', () => {
  it('rejects new targeting a directory inside the current worktree', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const result = await invokeCLI(['new', '--dir', 'nested/topic', 'topic'], repoPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('cannot overlap')
    })
  })

  it('prints copy files hook summary before post-create hooks and created worktree output on new', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      await addConfigValue(workspace, 'copy.include', 'notes.local')
      await addConfigValue(workspace, 'hook.post-create', 'echo post-create-done')
      const expectedPath = path.join(rootPath, 'topic')

      const result = await invokeCLI(['new', 'topic'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(
        `Copying files\nCopied 1 file to ${expectedPath}\nRunning post-create hooks\npost-create-done\nCreated worktree for branch topic in ${expectedPath}\n`,
      )
    })
  })

  it('omits copy files hook output on new when only copy.exclude is configured', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      await addConfigValue(workspace, 'copy.exclude', '*.local')
      const expectedPath = path.join(rootPath, 'topic')

      const result = await invokeCLI(['new', 'topic'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(`Created worktree for branch topic in ${expectedPath}\n`)
    })
  })
})

describe('CLI ls and rm command wiring', () => {
  it('outputs repository worktree branches for ls', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await createWorktree(workspace, 'alpha')

      const result = await invokeCLI(['ls'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('main')
      expect(result.stdout).toContain('alpha')
    })
  })

  it('formats rm output when keeping the branch', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await createWorktree(workspace, 'alpha')

      const result = await invokeCLI(['rm', 'alpha'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(`Deleted worktree ${path.join(rootPath, 'alpha')} for branch alpha\n`)
    })
  })

  it('formats rm output when deleting the branch with -B', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await createWorktree(workspace, 'beta')

      const result = await invokeCLI(['rm', '-B', 'beta'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(`Deleted worktree ${path.join(rootPath, 'beta')} and branch beta\n`)
    })
  })

  it('forwards -B on rm to delete the branch', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await createWorktree(workspace, 'beta')

      const result = await invokeCLI(['rm', '-B', 'beta'], repoPath)

      expect(result.exitCode).toBe(0)
      await expect(branchExists('beta', repoPath)).resolves.toBe(false)
    })
  })

  it('forwards --force on rm to remove a dirty worktree', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const alphaPath = await createWorktree(workspace, 'alpha')
      await writeTextFile(path.join(alphaPath, 'dirty.txt'), 'dirty\n')

      const result = await invokeCLI(['rm', '--force', 'alpha'], repoPath)

      expect(result.exitCode).toBe(0)
      await expect(pathExists(alphaPath)).resolves.toBe(false)
    })
  })
})
