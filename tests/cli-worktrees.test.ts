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

  it('forwards source revision --from on new', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await git(['branch', 'seed'], repoPath)
      await commitFile(repoPath, 'README.md', 'initial\nsecond\n', 'second')
      const seedHead = await git(['rev-parse', 'seed'], repoPath)

      const result = await invokeCLI(['new', '--from', 'seed', 'topic'], repoPath)

      expect(result.exitCode).toBe(0)
      await expect(git(['rev-parse', 'HEAD'], path.join(rootPath, 'topic'))).resolves.toBe(seedHead)
    })
  })

  it('forwards explicit directory --dir on new', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const expectedPath = path.join(rootPath, 'custom-topic')

      const result = await invokeCLI(['new', '--dir', '../custom-topic', 'topic'], repoPath)

      expect(result.exitCode).toBe(0)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
    })
  })
})

describe('CLI new command hook output', () => {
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
})

describe('CLI ls and rm command wiring', () => {
  it('outputs repository worktree branches for ls', async () => {
    await withTempRepo(async ({ repoPath, runtime, workspace }) => {
      await createWorktree(workspace, runtime, 'alpha')

      const result = await invokeCLI(['ls'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('main')
      expect(result.stdout).toContain('alpha')
    })
  })

  it('formats rm output when keeping the branch', async () => {
    await withTempRepo(async ({ repoPath, rootPath, runtime, workspace }) => {
      await createWorktree(workspace, runtime, 'alpha')

      const result = await invokeCLI(['rm', 'alpha'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(`Deleted worktree ${path.join(rootPath, 'alpha')} for branch alpha\n`)
    })
  })

  it('formats rm output when deleting the branch with -B', async () => {
    await withTempRepo(async ({ repoPath, rootPath, runtime, workspace }) => {
      await createWorktree(workspace, runtime, 'beta')

      const result = await invokeCLI(['rm', '-B', 'beta'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(`Deleted worktree ${path.join(rootPath, 'beta')} and branch beta\n`)
    })
  })

  it('forwards -B on rm to delete the branch', async () => {
    await withTempRepo(async ({ repoPath, runtime, workspace }) => {
      await createWorktree(workspace, runtime, 'beta')

      const result = await invokeCLI(['rm', '-B', 'beta'], repoPath)

      expect(result.exitCode).toBe(0)
      await expect(branchExists('beta', repoPath)).resolves.toBe(false)
    })
  })

  it('forwards --force on rm to remove a dirty worktree', async () => {
    await withTempRepo(async ({ repoPath, runtime, workspace }) => {
      const alphaPath = await createWorktree(workspace, runtime, 'alpha')
      await writeTextFile(path.join(alphaPath, 'dirty.txt'), 'dirty\n')

      const result = await invokeCLI(['rm', '--force', 'alpha'], repoPath)

      expect(result.exitCode).toBe(0)
      await expect(pathExists(alphaPath)).resolves.toBe(false)
    })
  })
})
