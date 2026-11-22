import path from 'node:path'

import { describe, expect, it } from 'vitest'

import type { WorktreeInfo } from '../src/types.js'
import { createWorktree, listWorktrees } from '../src/worktrees.js'
import { withTempRepo } from './helpers.js'

type WorktreeEntry = Pick<WorktreeInfo, 'branch' | 'path'>

describe('worktree listing', () => {
  it('lists all worktrees for the repository', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await createWorktree('alpha', undefined, { cwd: repoPath })
      await createWorktree('beta', undefined, { cwd: repoPath })

      const worktrees = await listWorktrees(repoPath)

      expect(
        worktrees.map((worktree) => ({ branch: worktree.branch, path: worktree.path }) satisfies WorktreeEntry),
      ).toEqual([
        { branch: 'main', path: repoPath },
        { branch: 'alpha', path: path.join(rootPath, 'alpha') },
        { branch: 'beta', path: path.join(rootPath, 'beta') },
      ] satisfies WorktreeEntry[])
    })
  })
})
