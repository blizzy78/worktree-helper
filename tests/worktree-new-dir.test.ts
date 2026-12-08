import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { setConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
import { resolveRepositoryWorkspace } from '../src/runtime.js'
import { createWorktree } from '../src/worktrees.js'
import { branchExists, createTestExecutionContext, git, pathExists, withTempRepo } from './helpers.js'

describe('worktree creation explicit directory resolution', () => {
  it('creates a worktree at an exact relative directory from the main worktree root without appending the branch name', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      const createdPath = await createWorktree(workspace, context, 'feature/demo', { dir: '../custom-dir' })
      const expectedPath = path.join(rootPath, 'custom-dir')

      expect(createdPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(git(['branch', '--show-current'], expectedPath)).resolves.toBe('feature/demo')
    })
  })

  it('resolves an explicit relative directory from the main worktree root when invoked in a nested subdirectory', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const nestedDir = path.join(repoPath, 'sub', 'dir')
      await fs.mkdir(nestedDir, { recursive: true })

      const nestedWorkspace = await resolveRepositoryWorkspace(nestedDir)
      const { context } = createTestExecutionContext(nestedDir)
      const createdPath = await createWorktree(nestedWorkspace, context, 'alpha', { dir: '../custom-dir' })
      const expectedPath = path.join(rootPath, 'custom-dir')

      expect(createdPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(pathExists(path.join(repoPath, 'sub', 'custom-dir'))).resolves.toBe(false)
    })
  })

  it('resolves an explicit relative directory from the linked worktree root', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      const alphaPath = await createWorktree(workspace, context, 'alpha', { dir: '../linked/alpha' })

      const alphaWorkspace = await resolveRepositoryWorkspace(alphaPath)
      const betaPath = await createWorktree(alphaWorkspace, createTestExecutionContext(alphaPath).context, 'beta', {
        dir: '../custom-beta',
      })
      const expectedPath = path.join(rootPath, 'linked', 'custom-beta')

      expect(betaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
    })
  })

  it('creates a worktree at an exact absolute directory from the main worktree', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      const targetDir = path.join(rootPath, 'exact-alpha')

      const createdPath = await createWorktree(workspace, context, 'alpha', { dir: targetDir })

      expect(createdPath).toBe(targetDir)
      await expect(pathExists(targetDir)).resolves.toBe(true)
    })
  })
})

describe('worktree creation explicit directory behavior', () => {
  it('bypasses configured worktrees.dir when explicit dir is provided', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', '../configured-trees')

      const createdPath = await createWorktree(workspace, context, 'alpha', { dir: '../override-dir' })
      const expectedPath = path.join(rootPath, 'override-dir')

      expect(createdPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(pathExists(path.join(rootPath, 'configured-trees', 'alpha'))).resolves.toBe(false)
    })
  })

  it('creates missing parent directories for a nested explicit directory', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      const targetDir = path.join(rootPath, 'nested', 'parents', 'custom')

      const createdPath = await createWorktree(workspace, context, 'alpha', { dir: targetDir })

      expect(createdPath).toBe(targetDir)
      await expect(pathExists(targetDir)).resolves.toBe(true)
    })
  })

  it('fails with UserError before creating the worktree when duplicate worktrees.dir entries exist even with an explicit dir override', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      const targetPath = path.join(rootPath, 'override-dir')
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-a'])
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-b'])

      await expect(createWorktree(workspace, context, 'alpha', { dir: targetPath })).rejects.toThrow(
        new UserError('configuration property is single-valued and has multiple entries: wth.worktrees.dir'),
      )

      await expect(branchExists('alpha', repoPath)).resolves.toBe(false)
      await expect(pathExists(targetPath)).resolves.toBe(false)
    })
  })
})

describe('worktree creation target non-existence guard', () => {
  it('fails with a user error when a target already exists as an empty directory', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      const destinationPath = path.join(rootPath, 'alpha')
      await fs.mkdir(destinationPath, { recursive: true })

      await expect(createWorktree(workspace, context, 'alpha')).rejects.toThrow(
        new UserError(`target path already exists: ${destinationPath}`),
      )
    })
  })

  it('fails with a user error when a target already exists as a broken symlink', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      const destinationPath = path.join(rootPath, 'alpha')
      await fs.symlink(path.join(rootPath, 'missing-symlink-target'), destinationPath)

      await expect(createWorktree(workspace, context, 'alpha')).rejects.toThrow(
        new UserError(`target path already exists: ${destinationPath}`),
      )
    })
  })

  it('does not create the branch when a target path already exists', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await fs.mkdir(path.join(rootPath, 'alpha'), { recursive: true })

      await expect(createWorktree(workspace, context, 'alpha')).rejects.toThrow(UserError)
      await expect(branchExists('alpha', repoPath)).resolves.toBe(false)
    })
  })
})

describe('worktree creation root overlap validation', () => {
  it.each([
    ['nested directory inside current worktree', 'nested/alpha'],
    ['dot-prefixed directory inside current worktree', '..cache'],
  ])('rejects explicit dir targeting %s', async (_label, dir) => {
    await withTempRepo(async ({ context, workspace }) => {
      await expect(createWorktree(workspace, context, 'alpha', { dir })).rejects.toThrow('cannot overlap')
    })
  })

  it('rejects explicit dir resolving inside the current worktree through a symlink', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      const repoLink = path.join(rootPath, 'repo-link')
      await fs.symlink(repoPath, repoLink)

      await expect(
        createWorktree(workspace, context, 'alpha', { dir: path.join(repoLink, 'nested', 'alpha') }),
      ).rejects.toThrow('cannot overlap')
    })
  })

  it('does not create the branch when rejecting an overlapping worktree directory', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      await expect(createWorktree(workspace, context, 'alpha', { dir: 'nested/alpha' })).rejects.toThrow(UserError)

      await expect(branchExists('alpha', repoPath)).resolves.toBe(false)
    })
  })

  it('does not create the target directory when rejecting an overlapping worktree directory', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      await expect(createWorktree(workspace, context, 'alpha', { dir: 'nested/alpha' })).rejects.toThrow(UserError)

      await expect(pathExists(path.join(repoPath, 'nested'))).resolves.toBe(false)
    })
  })
})
