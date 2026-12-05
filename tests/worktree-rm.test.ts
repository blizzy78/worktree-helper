import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { UserError } from '../src/errors.js'
import { type RepositoryWorkspace, resolveRepositoryWorkspace } from '../src/git.js'
import { createWorktree, listWorktrees, removeWorktree, type RemoveWorktreeResult } from '../src/worktrees.js'
import { branchExists, commitFile, git, pathExists, withTempRepo, writeTextFile } from './helpers.js'

describe('worktree removal behavior', () => {
  it('reports that the branch was kept by default', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      await createWorktree(workspace, 'alpha')

      const result = await removeWorktree(workspace, 'alpha')

      expect(result).toEqual({
        branchDeleted: false,
        path: path.join(rootPath, 'alpha'),
      } satisfies RemoveWorktreeResult)
    })
  })

  it('deletes the worktree directory', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      await createWorktree(workspace, 'alpha')

      await removeWorktree(workspace, 'alpha')

      await expect(pathExists(path.join(rootPath, 'alpha'))).resolves.toBe(false)
    })
  })

  it('unregisters the removed worktree from git worktree list', async () => {
    await withTempRepo(async ({ workspace }) => {
      await createWorktree(workspace, 'alpha')

      await removeWorktree(workspace, 'alpha')

      expect((await listWorktrees(workspace)).some((worktree) => worktree.branch === 'alpha')).toBe(false)
    })
  })

  it('keeps the branch by default when removing a worktree', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await createWorktree(workspace, 'alpha')

      await removeWorktree(workspace, 'alpha')

      await expect(branchExists('alpha', repoPath)).resolves.toBe(true)
    })
  })

  it('reports that the branch was deleted when deleteBranch is enabled', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      await createWorktree(workspace, 'alpha')

      const result = await removeWorktree(workspace, 'alpha', { deleteBranch: true })

      expect(result).toEqual({
        branchDeleted: true,
        path: path.join(rootPath, 'alpha'),
      } satisfies RemoveWorktreeResult)
    })
  })

  it('deletes the branch when deleteBranch is enabled', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await createWorktree(workspace, 'alpha')

      await removeWorktree(workspace, 'alpha', { deleteBranch: true })

      await expect(branchExists('alpha', repoPath)).resolves.toBe(false)
    })
  })

  it('fails to delete an unmerged branch without force', async () => {
    await withTempRepo(async ({ workspace }) => {
      await createUnmergedBranchWorktree(workspace)

      await expect(removeWorktree(workspace, 'alpha', { deleteBranch: true })).rejects.toThrow('not fully merged')
    })
  })

  it('removes the worktree when deleting an unmerged branch fails without force', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      await createUnmergedBranchWorktree(workspace)

      await expect(removeWorktree(workspace, 'alpha', { deleteBranch: true })).rejects.toThrow(UserError)
      await expect(pathExists(path.join(rootPath, 'alpha'))).resolves.toBe(false)
    })
  })

  it('keeps an unmerged branch intact when branch deletion fails without force', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await createUnmergedBranchWorktree(workspace)

      await expect(removeWorktree(workspace, 'alpha', { deleteBranch: true })).rejects.toThrow(UserError)
      await expect(branchExists('alpha', repoPath)).resolves.toBe(true)
    })
  })
})

describe('prunable worktree removal', () => {
  it('unregisters a prunable worktree whose directory was already deleted on disk', async () => {
    await withTempRepo(async ({ workspace }) => {
      const alphaPath = await createWorktree(workspace, 'alpha')
      await fs.rm(alphaPath, { force: true, recursive: true })

      await removeWorktree(workspace, 'alpha')

      expect((await listWorktrees(workspace)).some((worktree) => worktree.branch === 'alpha')).toBe(false)
    })
  })

  it('keeps the branch by default when removing a prunable worktree', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const alphaPath = await createWorktree(workspace, 'alpha')
      await fs.rm(alphaPath, { force: true, recursive: true })

      await removeWorktree(workspace, 'alpha')

      await expect(branchExists('alpha', repoPath)).resolves.toBe(true)
    })
  })

  it('deletes the branch when removing a prunable worktree with deleteBranch enabled', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const alphaPath = await createWorktree(workspace, 'alpha')
      await fs.rm(alphaPath, { force: true, recursive: true })

      await removeWorktree(workspace, 'alpha', { deleteBranch: true })

      await expect(branchExists('alpha', repoPath)).resolves.toBe(false)
    })
  })
})

describe('worktree forced cleanup and errors', () => {
  it('force-deletes an unmerged branch when force and deleteBranch are enabled', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await createUnmergedBranchWorktree(workspace)

      await removeWorktree(workspace, 'alpha', { deleteBranch: true, force: true })

      await expect(branchExists('alpha', repoPath)).resolves.toBe(false)
    })
  })

  it('fails when removing a missing local branch', async () => {
    await withTempRepo(async ({ workspace }) => {
      await expect(removeWorktree(workspace, 'missing')).rejects.toThrow(
        new UserError('local branch does not exist: missing'),
      )
    })
  })

  it('fails when the local branch has no checked-out worktree', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await git(['branch', 'orphan'], repoPath)

      await expect(removeWorktree(workspace, 'orphan')).rejects.toThrow(
        new UserError('worktree does not exist for branch: orphan'),
      )
    })
  })

  it('force-removes a dirty worktree', async () => {
    await withTempRepo(async ({ workspace }) => {
      const alphaPath = await createWorktree(workspace, 'alpha')
      await writeTextFile(path.join(alphaPath, 'dirty.txt'), 'dirty\n')

      await removeWorktree(workspace, 'alpha', { force: true })

      await expect(pathExists(alphaPath)).resolves.toBe(false)
    })
  })

  it('fails when the working directory is inside the target worktree', async () => {
    await withTempRepo(async ({ workspace }) => {
      const alphaPath = await createWorktree(workspace, 'alpha')
      const alphaWorkspace = await resolveRepositoryWorkspace(alphaPath)

      await expect(removeWorktree(alphaWorkspace, 'alpha')).rejects.toThrow(
        new UserError(`current working directory is inside worktree: ${alphaPath}`),
      )
    })
  })

  it('fails when the working directory is in a nested subdirectory of the target worktree', async () => {
    await withTempRepo(async ({ workspace }) => {
      const alphaPath = await createWorktree(workspace, 'alpha')
      const nestedDir = path.join(alphaPath, 'nested', 'dir')
      await fs.mkdir(nestedDir, { recursive: true })
      const nestedWorkspace = await resolveRepositoryWorkspace(nestedDir)

      await expect(removeWorktree(nestedWorkspace, 'alpha')).rejects.toThrow(
        new UserError(`current working directory is inside worktree: ${alphaPath}`),
      )
    })
  })

  it('fails when removing the main worktree', async () => {
    await withTempRepo(async ({ workspace }) => {
      await expect(removeWorktree(workspace, 'main')).rejects.toThrow(new UserError('cannot remove the main worktree'))
    })
  })
})

async function createUnmergedBranchWorktree(workspace: RepositoryWorkspace) {
  const alphaPath = await createWorktree(workspace, 'alpha')
  await commitFile(alphaPath, 'README.md', 'initial\nalpha\n', 'alpha')
  return alphaPath
}
