import { describe, expect, it } from 'vitest'

import { UserError } from '../src/errors.js'
import { getMergedBranchStatuses, type MergedBranchStatus } from '../src/merged.js'
import { createWorktree } from '../src/worktrees.js'
import { commitFile, git, gitExitCode, withTempRepo } from './helpers.js'

describe('merge classification branch selection', () => {
  it('classifies merge status across local branches', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const featurePath = await createWorktree('feature', undefined, { cwd: repoPath })
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await git(['branch', 'untouched'], repoPath)
      await git(['merge', '--no-ff', 'feature', '-m', 'merge-feature'], repoPath)

      const statuses = await getMergedBranchStatuses(undefined, featurePath)

      expect(statuses).toEqual([
        { branch: 'main', kind: 'exact', searchLimit: 50 },
        { branch: 'untouched', kind: 'partial-or-none', searchLimit: 50 },
      ] satisfies MergedBranchStatus[])
    })
  })

  it('limits merge classification to the requested local branches', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const featurePath = await createWorktree('feature', undefined, { cwd: repoPath })
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await git(['switch', '-c', 'copied'], repoPath)
      await commitFile(repoPath, 'feature.txt', 'feature\n', 'copied')
      await git(['switch', 'main'], repoPath)
      await git(['branch', 'untouched'], repoPath)

      const statuses = await getMergedBranchStatuses(['copied'], featurePath)

      expect(statuses).toEqual([{ branch: 'copied', kind: 'exact', searchLimit: 50 }] satisfies MergedBranchStatus[])
    })
  })

  it('deduplicates requested targets', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await git(['branch', 'target'], repoPath)

      const statuses = await getMergedBranchStatuses(['target', 'target'], repoPath)

      expect(statuses).toEqual([{ branch: 'target', kind: 'exact', searchLimit: 50 }] satisfies MergedBranchStatus[])
    })
  })

  it('excludes the current branch from requested targets', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await git(['branch', 'target'], repoPath)

      const statuses = await getMergedBranchStatuses(['target', 'main'], repoPath)

      expect(statuses).toEqual([{ branch: 'target', kind: 'exact', searchLimit: 50 }] satisfies MergedBranchStatus[])
    })
  })

  it('computes the comparison base per target branch', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const featurePath = await createWorktree('feature', undefined, { cwd: repoPath })
      await commitFile(featurePath, 'one.txt', 'first\n', 'first')
      await git(['branch', 'derived', 'feature'], repoPath)
      await commitFile(featurePath, 'two.txt', 'second\n', 'second')
      await git(['switch', 'derived'], repoPath)
      await git(['cherry-pick', 'feature'], repoPath)
      await git(['switch', 'main'], repoPath)
      const featureHead = await git(['rev-parse', 'HEAD'], featurePath)
      await git(['cherry-pick', featureHead], repoPath)

      const statuses = await getMergedBranchStatuses(['main', 'derived'], featurePath)

      expect(statuses).toEqual([
        { branch: 'main', kind: 'partial-or-none', searchLimit: 50 },
        { branch: 'derived', kind: 'exact', searchLimit: 50 },
      ] satisfies MergedBranchStatus[])
    })
  })
})

describe('merge classification search limits', () => {
  it('reports a bounded partial-or-none result when an older merge falls outside the default search window', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const featurePath = await setupDeepHistoryExactMerge(repoPath)

      const statuses = await getMergedBranchStatuses(['main'], featurePath)

      expect(statuses).toEqual([
        { branch: 'main', kind: 'partial-or-none', searchLimit: 50 },
      ] satisfies MergedBranchStatus[])
    })
  })

  it('overrides the merge classification search limit when given a higher integer', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const featurePath = await setupDeepHistoryExactMerge(repoPath)

      const statuses = await getMergedBranchStatuses(['main'], featurePath, '53')

      expect(statuses).toEqual([{ branch: 'main', kind: 'exact', searchLimit: 53 }] satisfies MergedBranchStatus[])
    })
  })

  it('removes the merge classification search limit when given all', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const featurePath = await setupDeepHistoryExactMerge(repoPath)

      const statuses = await getMergedBranchStatuses(['main'], featurePath, 'all')

      expect(statuses).toEqual([
        { branch: 'main', kind: 'exact', searchLimit: undefined },
      ] satisfies MergedBranchStatus[])
    })
  })
})

describe('merge classification exact and changed merges', () => {
  it('reports merged-with-changes when the branch was merged with conflict resolution', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const featurePath = await setupConflictResolvedMerge(repoPath)

      const statuses = await getMergedBranchStatuses(['main'], featurePath)

      expect(statuses).toEqual([
        { branch: 'main', kind: 'merged-with-changes', searchLimit: 50 },
      ] satisfies MergedBranchStatus[])
    })
  })

  it('reports exact when merged code was later overwritten on the same path', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const featurePath = await createWorktree('feature', undefined, { cwd: repoPath })
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await git(['merge', '--no-ff', 'feature', '-m', 'merge-feature'], repoPath)
      await commitFile(repoPath, 'feature.txt', 'rewrite\n', 'rewrite')

      const statuses = await getMergedBranchStatuses(['main'], featurePath)

      expect(statuses).toEqual([{ branch: 'main', kind: 'exact', searchLimit: 50 }] satisfies MergedBranchStatus[])
    })
  })

  it('reports exact when merged changes were later reverted', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const featurePath = await createWorktree('feature', undefined, { cwd: repoPath })
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await git(['merge', '--no-ff', 'feature', '-m', 'merge-feature'], repoPath)
      await git(['revert', '--no-edit', 'feature'], repoPath)

      const statuses = await getMergedBranchStatuses(['main'], featurePath)

      expect(statuses).toEqual([{ branch: 'main', kind: 'exact', searchLimit: 50 }] satisfies MergedBranchStatus[])
    })
  })

  it('still reports merged-with-changes after later target edits', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const featurePath = await setupConflictResolvedMerge(repoPath)
      await commitFile(repoPath, 'app.txt', 'later\n', 'later')

      const statuses = await getMergedBranchStatuses(['main'], featurePath)

      expect(statuses).toEqual([
        { branch: 'main', kind: 'merged-with-changes', searchLimit: 50 },
      ] satisfies MergedBranchStatus[])
    })
  })
})

describe('merge classification validation and edge cases', () => {
  it('fails when a requested comparison branch does not exist locally', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(getMergedBranchStatuses(['missing'], repoPath)).rejects.toThrow(
        new UserError('local branch does not exist: missing'),
      )
    })
  })

  it('fails when any requested comparison branch does not exist locally', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await git(['branch', 'existing'], repoPath)

      await expect(getMergedBranchStatuses(['existing', 'missing'], repoPath)).rejects.toThrow(
        new UserError('local branch does not exist: missing'),
      )
    })
  })

  it.each([
    ['zero', '0'],
    ['negative', '-1'],
    ['non-integer', '1.5'],
    ['non-numeric', 'invalid'],
    ['decimal', '1.0'],
    ['exponential', '1e2'],
    ['hexadecimal', '0x10'],
    ['whitespace-padded', ' 5 '],
    ['unsafe integer', '9007199254740992'],
    ['oversized', '1e30'],
  ])('rejects a %s search limit', async (_label, value) => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(getMergedBranchStatuses(undefined, repoPath, value)).rejects.toThrow(
        new UserError(`merged requires -n, --number to be a positive integer or "all": ${value}`),
      )
    })
  })

  it('requires the current worktree to be on a local branch', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await git(['checkout', '--detach'], repoPath)

      await expect(getMergedBranchStatuses(undefined, repoPath)).rejects.toThrow(
        new UserError('merged requires the current worktree to be on a local branch'),
      )
    })
  })

  it('returns an empty list when there are no other local branches', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(getMergedBranchStatuses(undefined, repoPath)).resolves.toEqual([])
    })
  })
})

async function setupDeepHistoryExactMerge(repoPath: string) {
  const featurePath = await createWorktree('feature', undefined, { cwd: repoPath })
  await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
  await commitFile(repoPath, 'feature.txt', 'feature\n', 'copied')
  await commitFile(repoPath, 'feature.txt', 'rewrite\n', 'rewrite')

  for (let index = 1; index <= 51; index += 1) {
    await commitFile(repoPath, `later-${index}.txt`, `${index}\n`, `later-${index}`)
  }

  return featurePath
}

async function setupConflictResolvedMerge(repoPath: string) {
  await commitFile(repoPath, 'app.txt', 'shared\n', 'shared')
  const featurePath = await createWorktree('feature', undefined, { cwd: repoPath })
  await commitFile(featurePath, 'app.txt', 'topic\n', 'topic')
  await commitFile(repoPath, 'app.txt', 'main\n', 'main')

  const mergeExitCode = await gitExitCode(['merge', 'feature', '-m', 'merge-feature'], repoPath)
  expect(mergeExitCode).not.toBe(0)

  await commitFile(repoPath, 'app.txt', 'resolved\n', 'merge-feature')
  return featurePath
}
