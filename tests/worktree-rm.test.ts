import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { UserError } from '../src/errors.js'
import { createWorktree, listWorktrees, removeWorktree, type RemoveWorktreeResult } from '../src/worktrees.js'
import { branchExists, commitFile, pathExists, withTempRepo, writeTextFile } from './helpers.js'

describe('worktree removal behavior', () => {
  it('removes a worktree by branch name while keeping the branch', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await createWorktree('alpha', undefined, { cwd: repoPath })

      const result = await removeWorktree('alpha', { cwd: repoPath })
      const alphaPath = path.join(rootPath, 'alpha')

      expect(result).toEqual({ branchDeleted: false, path: alphaPath } satisfies RemoveWorktreeResult)
      await expect(pathExists(alphaPath)).resolves.toBe(false)
      await expect(branchExists('alpha', repoPath)).resolves.toBe(true)
      expect((await listWorktrees(repoPath)).some((worktree) => worktree.branch === 'alpha')).toBe(false)
    })
  })

  it('removes a worktree and deletes its branch when deleteBranch is enabled', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await createWorktree('alpha', undefined, { cwd: repoPath })

      const result = await removeWorktree('alpha', { cwd: repoPath, deleteBranch: true })
      const alphaPath = path.join(rootPath, 'alpha')

      expect(result).toEqual({ branchDeleted: true, path: alphaPath } satisfies RemoveWorktreeResult)
      await expect(pathExists(alphaPath)).resolves.toBe(false)
      await expect(branchExists('alpha', repoPath)).resolves.toBe(false)
    })
  })

  it('fails to delete an unmerged branch unless force is enabled', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await createUnmergedBranchWorktree(repoPath)

      await expect(removeWorktree('alpha', { cwd: repoPath, deleteBranch: true })).rejects.toThrow('not fully merged')
    })
  })

  it('removes the worktree when deleting an unmerged branch fails without force', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await createUnmergedBranchWorktree(repoPath)

      await expect(removeWorktree('alpha', { cwd: repoPath, deleteBranch: true })).rejects.toThrow(UserError)
      await expect(pathExists(path.join(rootPath, 'alpha'))).resolves.toBe(false)
    })
  })

  it('keeps an unmerged branch intact when branch deletion fails without force', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await createUnmergedBranchWorktree(repoPath)

      await expect(removeWorktree('alpha', { cwd: repoPath, deleteBranch: true })).rejects.toThrow(UserError)
      await expect(branchExists('alpha', repoPath)).resolves.toBe(true)
    })
  })
})

describe('worktree forced cleanup and errors', () => {
  it('force-deletes an unmerged branch when force and deleteBranch are enabled', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await createUnmergedBranchWorktree(repoPath)

      const result = await removeWorktree('alpha', { cwd: repoPath, deleteBranch: true, force: true })
      const alphaPath = path.join(rootPath, 'alpha')

      expect(result).toEqual({ branchDeleted: true, path: alphaPath } satisfies RemoveWorktreeResult)
      await expect(pathExists(alphaPath)).resolves.toBe(false)
      await expect(branchExists('alpha', repoPath)).resolves.toBe(false)
    })
  })

  it('fails when removing a missing local branch', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(removeWorktree('missing', { cwd: repoPath })).rejects.toThrow(
        new UserError('local branch does not exist: missing'),
      )
    })
  })

  it('force-removes a dirty worktree', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const alphaPath = await createWorktree('alpha', undefined, { cwd: repoPath })
      await writeTextFile(path.join(alphaPath, 'dirty.txt'), 'dirty\n')

      const result = await removeWorktree('alpha', { cwd: repoPath, force: true })

      expect(result).toEqual({
        branchDeleted: false,
        path: path.join(rootPath, 'alpha'),
      } satisfies RemoveWorktreeResult)
      await expect(pathExists(alphaPath)).resolves.toBe(false)
    })
  })

  it('fails when the working directory is inside the target worktree', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const alphaPath = await createWorktree('alpha', undefined, { cwd: repoPath })

      await expect(removeWorktree('alpha', { cwd: alphaPath })).rejects.toThrow(
        new UserError(`current working directory is inside worktree: ${alphaPath}`),
      )
    })
  })

  it('fails when removing the main worktree', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(removeWorktree('main', { cwd: repoPath })).rejects.toThrow(
        new UserError('cannot remove the main worktree'),
      )
    })
  })
})

async function createUnmergedBranchWorktree(repoPath: string) {
  const alphaPath = await createWorktree('alpha', undefined, { cwd: repoPath })
  await commitFile(alphaPath, 'README.md', 'initial\nalpha\n', 'alpha')
  return alphaPath
}
