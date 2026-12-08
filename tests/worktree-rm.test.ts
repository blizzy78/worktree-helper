import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { UserError } from '../src/errors.js'
import type { ExecutionContext, RepositoryWorkspace } from '../src/runtime.js'
import { createWorktree, listWorktrees, removeWorktree, type RemoveWorktreeResult } from '../src/worktrees.js'
import {
  branchExists,
  commitFile,
  createTestExecutionContext,
  git,
  pathExists,
  withTempRepo,
  writeTextFile,
} from './helpers.js'

describe('worktree removal behavior', () => {
  it('reports that the branch was kept by default', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      await createWorktree(workspace, context, 'alpha')

      const result = await removeWorktree(workspace, context, 'alpha')

      expect(result).toEqual({
        branchDeleted: false,
        path: path.join(rootPath, 'alpha'),
      } satisfies RemoveWorktreeResult)
    })
  })

  it('deletes the worktree directory', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      await createWorktree(workspace, context, 'alpha')

      await removeWorktree(workspace, context, 'alpha')

      await expect(pathExists(path.join(rootPath, 'alpha'))).resolves.toBe(false)
    })
  })

  it('unregisters the removed worktree from git worktree list', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      await createWorktree(workspace, context, 'alpha')

      await removeWorktree(workspace, context, 'alpha')

      expect((await listWorktrees(workspace)).some((worktree) => worktree.branch === 'alpha')).toBe(false)
    })
  })

  it('keeps the branch by default when removing a worktree', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      await createWorktree(workspace, context, 'alpha')

      await removeWorktree(workspace, context, 'alpha')

      await expect(branchExists('alpha', repoPath)).resolves.toBe(true)
    })
  })

  it('reports that the branch was deleted when deleteBranch is enabled', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      await createWorktree(workspace, context, 'alpha')

      const result = await removeWorktree(workspace, context, 'alpha', { deleteBranch: true })

      expect(result).toEqual({
        branchDeleted: true,
        path: path.join(rootPath, 'alpha'),
      } satisfies RemoveWorktreeResult)
    })
  })

  it('deletes the branch when deleteBranch is enabled', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      await createWorktree(workspace, context, 'alpha')

      await removeWorktree(workspace, context, 'alpha', { deleteBranch: true })

      await expect(branchExists('alpha', repoPath)).resolves.toBe(false)
    })
  })

  it('fails to delete an unmerged branch without force', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      await createUnmergedBranchWorktree(workspace, context)

      await expect(removeWorktree(workspace, context, 'alpha', { deleteBranch: true })).rejects.toThrow(
        'not fully merged',
      )
    })
  })

  it('removes the worktree when deleting an unmerged branch fails without force', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      await createUnmergedBranchWorktree(workspace, context)

      await expect(removeWorktree(workspace, context, 'alpha', { deleteBranch: true })).rejects.toThrow(UserError)
      await expect(pathExists(path.join(rootPath, 'alpha'))).resolves.toBe(false)
    })
  })
})

describe('prunable worktree removal', () => {
  it('unregisters a prunable worktree whose directory was already deleted on disk', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      const alphaPath = await createWorktree(workspace, context, 'alpha')
      await fs.rm(alphaPath, { force: true, recursive: true })

      await removeWorktree(workspace, context, 'alpha')

      expect((await listWorktrees(workspace)).some((worktree) => worktree.branch === 'alpha')).toBe(false)
    })
  })
})

describe('worktree forced cleanup and errors', () => {
  it('force-deletes an unmerged branch when force and deleteBranch are enabled', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      await createUnmergedBranchWorktree(workspace, context)

      await removeWorktree(workspace, context, 'alpha', { deleteBranch: true, force: true })

      await expect(branchExists('alpha', repoPath)).resolves.toBe(false)
    })
  })

  it('fails when removing a missing local branch', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      await expect(removeWorktree(workspace, context, 'missing')).rejects.toThrow(
        new UserError('local branch does not exist: missing'),
      )
    })
  })

  it('fails when the local branch has no checked-out worktree', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      await git(['branch', 'orphan'], repoPath)

      await expect(removeWorktree(workspace, context, 'orphan')).rejects.toThrow(
        new UserError('worktree does not exist for branch: orphan'),
      )
    })
  })

  it('force-removes a dirty worktree', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      const alphaPath = await createWorktree(workspace, context, 'alpha')
      await writeTextFile(path.join(alphaPath, 'dirty.txt'), 'dirty\n')

      await removeWorktree(workspace, context, 'alpha', { force: true })

      await expect(pathExists(alphaPath)).resolves.toBe(false)
    })
  })

  it('fails when the working directory is inside the target worktree', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      const alphaPath = await createWorktree(workspace, context, 'alpha')
      const { context: alphaContext } = createTestExecutionContext(alphaPath)

      await expect(removeWorktree(workspace, alphaContext, 'alpha')).rejects.toThrow(
        new UserError(`current working directory is inside worktree: ${alphaPath}`),
      )
    })
  })

  it('fails when the working directory is in a nested subdirectory of the target worktree', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      const alphaPath = await createWorktree(workspace, context, 'alpha')
      const nestedDir = path.join(alphaPath, 'nested', 'dir')
      await fs.mkdir(nestedDir, { recursive: true })
      const { context: nestedContext } = createTestExecutionContext(nestedDir)

      await expect(removeWorktree(workspace, nestedContext, 'alpha')).rejects.toThrow(
        new UserError(`current working directory is inside worktree: ${alphaPath}`),
      )
    })
  })

  it('fails when removing the main worktree', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      await expect(removeWorktree(workspace, context, 'main')).rejects.toThrow(
        new UserError('cannot remove the main worktree'),
      )
    })
  })
})

async function createUnmergedBranchWorktree(workspace: RepositoryWorkspace, context: ExecutionContext) {
  const alphaPath = await createWorktree(workspace, context, 'alpha')
  await commitFile(alphaPath, 'README.md', 'initial\nalpha\n', 'alpha')
  return alphaPath
}
