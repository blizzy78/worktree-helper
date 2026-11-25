import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { UserError } from '../src/errors.js'
import { createWorktree, listWorktrees, removeWorktree, type RemoveWorktreeResult } from '../src/worktrees.js'
import { branchExists, commitFile, git, pathExists, withTempRepo, writeTextFile } from './helpers.js'

describe('worktree removal behavior', () => {
  it('reports that the branch was kept by default', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await createWorktree('alpha', { cwd: repoPath })

      const result = await removeWorktree('alpha', { cwd: repoPath })

      expect(result).toEqual({
        branchDeleted: false,
        path: path.join(rootPath, 'alpha'),
      } satisfies RemoveWorktreeResult)
    })
  })

  it('deletes the worktree directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await createWorktree('alpha', { cwd: repoPath })

      await removeWorktree('alpha', { cwd: repoPath })

      await expect(pathExists(path.join(rootPath, 'alpha'))).resolves.toBe(false)
    })
  })

  it('unregisters the removed worktree from git worktree list', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await createWorktree('alpha', { cwd: repoPath })

      await removeWorktree('alpha', { cwd: repoPath })

      expect((await listWorktrees(repoPath)).some((worktree) => worktree.branch === 'alpha')).toBe(false)
    })
  })

  it('keeps the branch by default when removing a worktree', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await createWorktree('alpha', { cwd: repoPath })

      await removeWorktree('alpha', { cwd: repoPath })

      await expect(branchExists('alpha', repoPath)).resolves.toBe(true)
    })
  })

  it('reports that the branch was deleted when deleteBranch is enabled', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await createWorktree('alpha', { cwd: repoPath })

      const result = await removeWorktree('alpha', { cwd: repoPath, deleteBranch: true })

      expect(result).toEqual({
        branchDeleted: true,
        path: path.join(rootPath, 'alpha'),
      } satisfies RemoveWorktreeResult)
    })
  })

  it('deletes the branch when deleteBranch is enabled', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await createWorktree('alpha', { cwd: repoPath })

      await removeWorktree('alpha', { cwd: repoPath, deleteBranch: true })

      await expect(branchExists('alpha', repoPath)).resolves.toBe(false)
    })
  })

  it('fails to delete an unmerged branch without force', async () => {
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
    await withTempRepo(async ({ repoPath }) => {
      await createUnmergedBranchWorktree(repoPath)

      await removeWorktree('alpha', { cwd: repoPath, deleteBranch: true, force: true })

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

  it('fails when the local branch has no checked-out worktree', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await git(['branch', 'orphan'], repoPath)

      await expect(removeWorktree('orphan', { cwd: repoPath })).rejects.toThrow(
        new UserError('worktree does not exist for branch: orphan'),
      )
    })
  })

  it('force-removes a dirty worktree', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const alphaPath = await createWorktree('alpha', { cwd: repoPath })
      await writeTextFile(path.join(alphaPath, 'dirty.txt'), 'dirty\n')

      await removeWorktree('alpha', { cwd: repoPath, force: true })

      await expect(pathExists(alphaPath)).resolves.toBe(false)
    })
  })

  it('fails when the working directory is inside the target worktree', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const alphaPath = await createWorktree('alpha', { cwd: repoPath })

      await expect(removeWorktree('alpha', { cwd: alphaPath })).rejects.toThrow(
        new UserError(`current working directory is inside worktree: ${alphaPath}`),
      )
    })
  })

  it('fails when the working directory is in a nested subdirectory of the target worktree', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const alphaPath = await createWorktree('alpha', { cwd: repoPath })
      const nestedDir = path.join(alphaPath, 'nested', 'dir')
      await fs.mkdir(nestedDir, { recursive: true })

      await expect(removeWorktree('alpha', { cwd: nestedDir })).rejects.toThrow(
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
  const alphaPath = await createWorktree('alpha', { cwd: repoPath })
  await commitFile(alphaPath, 'README.md', 'initial\nalpha\n', 'alpha')
  return alphaPath
}
