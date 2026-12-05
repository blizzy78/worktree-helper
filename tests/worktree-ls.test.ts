import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { type RepositoryWorkspace, resolveRepositoryWorkspace } from '../src/runtime.js'
import { createWorktree, listWorktrees, type WorktreeInfo } from '../src/worktrees.js'
import { git, withTempDir, withTempRepo } from './helpers.js'

type WorktreeEntry = Pick<WorktreeInfo, 'branch' | 'path'>

describe('worktree listing', () => {
  it('lists all worktrees for the repository', async () => {
    await withTempRepo(async ({ repoPath, rootPath, runtime, workspace }) => {
      await createWorktree(workspace, runtime, 'alpha')
      await createWorktree(workspace, runtime, 'beta')

      const worktrees = await listWorktrees(workspace)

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
    await withTempRepo(async ({ rootPath, workspace }) => {
      const detached = await createAndFindDetachedWorktree(workspace, rootPath)

      expect(detached?.detached).toBe(true)
    })
  })

  it('leaves branch unset for detached worktrees', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const detached = await createAndFindDetachedWorktree(workspace, rootPath)

      expect(detached?.branch).toBeNull()
    })
  })

  it('marks locked worktrees', async () => {
    await withTempRepo(async ({ repoPath, runtime, workspace }) => {
      const alphaPath = await createWorktree(workspace, runtime, 'alpha')
      await git(['worktree', 'lock', alphaPath], repoPath)

      const worktrees = await listWorktrees(workspace)
      const locked = worktrees.find((worktree) => worktree.path === alphaPath)

      expect(locked?.locked).toBe(true)
    })
  })

  it('marks prunable worktrees when the worktree directory is missing', async () => {
    await withTempRepo(async ({ runtime, workspace }) => {
      const alphaPath = await createWorktree(workspace, runtime, 'alpha')
      await fs.rm(alphaPath, { force: true, recursive: true })

      const worktrees = await listWorktrees(workspace)
      const prunable = worktrees.find((worktree) => worktree.path === alphaPath)

      expect(prunable?.prunable).toBe(true)
    })
  })

  it('marks bare repositories in the worktree list', async () => {
    await withTempDir(async (rootPath) => {
      const barePath = path.join(rootPath, 'bare.git')
      const linkedPath = path.join(rootPath, 'linked')

      await git(['init', '--bare', barePath], rootPath)
      await git(['worktree', 'add', '--orphan', '-b', 'main', linkedPath], barePath)

      const workspace = await resolveRepositoryWorkspace(linkedPath)
      const worktrees = await listWorktrees(workspace)

      expect(worktrees[0]?.bare).toBe(true)
    })
  })
})

async function createAndFindDetachedWorktree(workspace: RepositoryWorkspace, rootPath: string) {
  const detachedPath = path.join(rootPath, 'detached')
  await git(['worktree', 'add', '--detach', detachedPath], workspace.rootPath)

  const worktrees = await listWorktrees(workspace)

  return worktrees.find((worktree) => worktree.path === detachedPath)
}
