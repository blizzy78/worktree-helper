import { describe, expect, it } from 'vitest'

import { UserError } from '../src/errors.js'
import { type RepositoryWorkspace, resolveRepositoryWorkspace } from '../src/git.js'
import { getMergedBranchStatuses, type MergedBranchStatus } from '../src/merged.js'
import { createWorktree } from '../src/worktrees.js'
import { commitFile, git, gitExitCode, setupOverwrittenMergeHistory, withTempRepo } from './helpers.js'

describe('merge classification branch selection', () => {
  it('classifies merge status across local branches', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const featurePath = await createWorktree(workspace, 'feature')
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await git(['branch', 'untouched'], repoPath)
      await git(['merge', '--no-ff', 'feature', '-m', 'merge-feature'], repoPath)

      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)
      const statuses = await getMergedBranchStatuses(featureWorkspace)

      expect(statuses).toEqual([
        { branch: 'main', kind: 'exact', searchLimit: 50 },
        { branch: 'untouched', kind: 'partial-or-none', searchLimit: 50 },
      ] satisfies MergedBranchStatus[])
    })
  })

  it('limits merge classification to the requested local branches', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const featurePath = await createWorktree(workspace, 'feature')
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await git(['switch', '-c', 'copied'], repoPath)
      await commitFile(repoPath, 'feature.txt', 'feature\n', 'copied')
      await git(['switch', 'main'], repoPath)
      await git(['branch', 'untouched'], repoPath)

      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)
      const statuses = await getMergedBranchStatuses(featureWorkspace, ['copied'])

      expect(statuses).toEqual([{ branch: 'copied', kind: 'exact', searchLimit: 50 }] satisfies MergedBranchStatus[])
    })
  })

  it('deduplicates requested targets', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await git(['branch', 'target'], repoPath)

      const statuses = await getMergedBranchStatuses(workspace, ['target', 'target'])

      expect(statuses).toEqual([{ branch: 'target', kind: 'exact', searchLimit: 50 }] satisfies MergedBranchStatus[])
    })
  })

  it('excludes the current branch from requested targets', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await git(['branch', 'target'], repoPath)

      const statuses = await getMergedBranchStatuses(workspace, ['target', 'main'])

      expect(statuses).toEqual([{ branch: 'target', kind: 'exact', searchLimit: 50 }] satisfies MergedBranchStatus[])
    })
  })

  it('computes the comparison base per target branch', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const featurePath = await createWorktree(workspace, 'feature')
      await commitFile(featurePath, 'one.txt', 'first\n', 'first')
      await git(['branch', 'derived', 'feature'], repoPath)
      await commitFile(featurePath, 'two.txt', 'second\n', 'second')
      await git(['switch', 'derived'], repoPath)
      await git(['cherry-pick', 'feature'], repoPath)
      await git(['switch', 'main'], repoPath)
      const featureHead = await git(['rev-parse', 'HEAD'], featurePath)
      await git(['cherry-pick', featureHead], repoPath)

      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)
      const statuses = await getMergedBranchStatuses(featureWorkspace, ['main', 'derived'])

      expect(statuses).toEqual([
        { branch: 'main', kind: 'partial-or-none', searchLimit: 50 },
        { branch: 'derived', kind: 'exact', searchLimit: 50 },
      ] satisfies MergedBranchStatus[])
    })
  })

  it('prefers the deeper fork-point base when the target branch was reset', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await commitFile(repoPath, 'base.txt', 'base\n', 'base')
      const featurePath = await createWorktree(workspace, 'feature')
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await git(['reset', '--hard', 'HEAD~1'], repoPath)
      await commitFile(repoPath, 'feature.txt', 'feature\n', 'apply-feature')

      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)
      const statuses = await getMergedBranchStatuses(featureWorkspace, ['main'])

      expect(statuses).toEqual([{ branch: 'main', kind: 'exact', searchLimit: 50 }] satisfies MergedBranchStatus[])
    })
  })
})

describe('merge classification search limits', () => {
  it('reports a bounded partial-or-none result when an older merge falls outside the default search window', async () => {
    await withTempRepo(async ({ workspace }) => {
      const featurePath = await setupOverwrittenMergeHistory(workspace, 51)
      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)

      const statuses = await getMergedBranchStatuses(featureWorkspace, ['main'])

      expect(statuses).toEqual([
        { branch: 'main', kind: 'partial-or-none', searchLimit: 50 },
      ] satisfies MergedBranchStatus[])
    })
  })

  it('overrides the merge classification search limit when given a higher integer', async () => {
    await withTempRepo(async ({ workspace }) => {
      const featurePath = await setupOverwrittenMergeHistory(workspace, 51)
      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)

      const statuses = await getMergedBranchStatuses(featureWorkspace, ['main'], 53)

      expect(statuses).toEqual([{ branch: 'main', kind: 'exact', searchLimit: 53 }] satisfies MergedBranchStatus[])
    })
  })

  it('removes the merge classification search limit when unlimited', async () => {
    await withTempRepo(async ({ workspace }) => {
      const featurePath = await setupOverwrittenMergeHistory(workspace, 51)
      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)

      const statuses = await getMergedBranchStatuses(featureWorkspace, ['main'], 'all')

      expect(statuses).toEqual([
        { branch: 'main', kind: 'exact', searchLimit: undefined },
      ] satisfies MergedBranchStatus[])
    })
  })
})

describe('merge classification exact and changed merges', () => {
  it('reports merged-with-changes when the branch was merged with conflict resolution', async () => {
    await withTempRepo(async ({ workspace }) => {
      const featurePath = await setupConflictResolvedMerge(workspace)
      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)

      const statuses = await getMergedBranchStatuses(featureWorkspace, ['main'])

      expect(statuses).toEqual([
        { branch: 'main', kind: 'merged-with-changes', searchLimit: 50 },
      ] satisfies MergedBranchStatus[])
    })
  })

  it('reports exact when merged code was later overwritten on the same path', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const featurePath = await createWorktree(workspace, 'feature')
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await git(['merge', '--no-ff', 'feature', '-m', 'merge-feature'], repoPath)
      await commitFile(repoPath, 'feature.txt', 'rewrite\n', 'rewrite')

      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)
      const statuses = await getMergedBranchStatuses(featureWorkspace, ['main'])

      expect(statuses).toEqual([{ branch: 'main', kind: 'exact', searchLimit: 50 }] satisfies MergedBranchStatus[])
    })
  })

  it('reports exact when merged changes were later reverted', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const featurePath = await createWorktree(workspace, 'feature')
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await git(['merge', '--no-ff', 'feature', '-m', 'merge-feature'], repoPath)
      await git(['revert', '--no-edit', 'feature'], repoPath)

      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)
      const statuses = await getMergedBranchStatuses(featureWorkspace, ['main'])

      expect(statuses).toEqual([{ branch: 'main', kind: 'exact', searchLimit: 50 }] satisfies MergedBranchStatus[])
    })
  })

  it('still reports merged-with-changes after later target edits', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const featurePath = await setupConflictResolvedMerge(workspace)
      await commitFile(repoPath, 'app.txt', 'later\n', 'later')

      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)
      const statuses = await getMergedBranchStatuses(featureWorkspace, ['main'])

      expect(statuses).toEqual([
        { branch: 'main', kind: 'merged-with-changes', searchLimit: 50 },
      ] satisfies MergedBranchStatus[])
    })
  })
})

describe('merge classification validation and edge cases', () => {
  it('fails when a requested comparison branch does not exist locally', async () => {
    await withTempRepo(async ({ workspace }) => {
      await expect(getMergedBranchStatuses(workspace, ['missing'])).rejects.toThrow(
        new UserError('local branch does not exist: missing'),
      )
    })
  })

  it('fails when any requested comparison branch does not exist locally', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await git(['branch', 'existing'], repoPath)

      await expect(getMergedBranchStatuses(workspace, ['existing', 'missing'])).rejects.toThrow(
        new UserError('local branch does not exist: missing'),
      )
    })
  })

  it('requires the current worktree to be on a local branch', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await git(['checkout', '--detach'], repoPath)

      await expect(getMergedBranchStatuses(workspace)).rejects.toThrow(
        new UserError('merged requires the current worktree to be on a local branch'),
      )
    })
  })

  it('returns an empty list when there are no other local branches', async () => {
    await withTempRepo(async ({ workspace }) => {
      await expect(getMergedBranchStatuses(workspace)).resolves.toEqual([])
    })
  })
})

async function setupConflictResolvedMerge(workspace: RepositoryWorkspace) {
  await commitFile(workspace.rootPath, 'app.txt', 'shared\n', 'shared')
  const featurePath = await createWorktree(workspace, 'feature')
  await commitFile(featurePath, 'app.txt', 'topic\n', 'topic')
  await commitFile(workspace.rootPath, 'app.txt', 'main\n', 'main')

  const mergeExitCode = await gitExitCode(['merge', 'feature', '-m', 'merge-feature'], workspace.rootPath)
  expect(mergeExitCode).not.toBe(0)

  await commitFile(workspace.rootPath, 'app.txt', 'resolved\n', 'merge-feature')
  return featurePath
}
