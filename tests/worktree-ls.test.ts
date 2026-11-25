import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import type { WorktreeInfo } from '../src/types.js'
import { createWorktree, listWorktrees } from '../src/worktrees.js'
import { git, withTempDir, withTempRepo } from './helpers.js'

type WorktreeEntry = Pick<WorktreeInfo, 'branch' | 'path'>

describe('worktree listing', () => {
  it('lists all worktrees for the repository', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await createWorktree('alpha', { cwd: repoPath })
      await createWorktree('beta', { cwd: repoPath })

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

  it('marks detached worktrees', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const detached = await createAndFindDetachedWorktree(repoPath, rootPath)

      expect(detached?.detached).toBe(true)
    })
  })

  it('leaves branch unset for detached worktrees', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const detached = await createAndFindDetachedWorktree(repoPath, rootPath)

      expect(detached?.branch).toBeNull()
    })
  })

  it('marks locked worktrees', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const alphaPath = await createWorktree('alpha', { cwd: repoPath })
      await git(['worktree', 'lock', alphaPath], repoPath)

      const worktrees = await listWorktrees(repoPath)
      const locked = worktrees.find((worktree) => worktree.path === alphaPath)

      expect(locked?.locked).toBe(true)
    })
  })

  it('marks prunable worktrees when the worktree directory is missing', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const alphaPath = await createWorktree('alpha', { cwd: repoPath })
      await fs.rm(alphaPath, { force: true, recursive: true })

      const worktrees = await listWorktrees(repoPath)
      const prunable = worktrees.find((worktree) => worktree.path === alphaPath)

      expect(prunable?.prunable).toBe(true)
    })
  })

  it('marks bare repositories in the worktree list', async () => {
    await withTempDir(async (rootPath) => {
      const barePath = path.join(rootPath, 'bare.git')
      await git(['init', '--bare', barePath], rootPath)

      const worktrees = await listWorktrees(barePath)

      expect(worktrees[0]?.bare).toBe(true)
    })
  })
})

async function createAndFindDetachedWorktree(repoPath: string, rootPath: string) {
  const detachedPath = path.join(rootPath, 'detached')
  await git(['worktree', 'add', '--detach', detachedPath], repoPath)

  const worktrees = await listWorktrees(repoPath)

  return worktrees.find((worktree) => worktree.path === detachedPath)
}
