import { describe, expect, it } from 'vitest'

import { UserError } from '../src/errors.js'
import { type ExecutionContext, type RepositoryWorkspace, resolveRepositoryWorkspace } from '../src/runtime.js'
import { getMergeClassifications, type MergeClassification } from '../src/merged.js'
import { createWorktree } from '../src/worktrees.js'
import { commitFile, git, gitExitCode, setupOverwrittenMergeHistory, withTempRepo } from './helpers.js'

describe('merge classification branch selection', () => {
  it('classifies merges across local branches', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      const featurePath = await createWorktree(workspace, context, 'feature')
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await git(['branch', 'untouched'], repoPath)
      await git(['merge', '--no-ff', 'feature', '-m', 'merge-feature'], repoPath)

      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)
      const classifications = await getMergeClassifications(featureWorkspace, context)

      expect(classifications).toEqual([
        { branch: 'main', kind: 'exact', searchLimit: 50 },
        { branch: 'untouched', kind: 'partial-or-none', searchLimit: 50 },
      ] satisfies MergeClassification[])
    })
  })

  it('limits merge classification to the requested local branches', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      const featurePath = await createWorktree(workspace, context, 'feature')
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await git(['switch', '-c', 'copied'], repoPath)
      await commitFile(repoPath, 'feature.txt', 'feature\n', 'copied')
      await git(['switch', 'main'], repoPath)
      await git(['branch', 'untouched'], repoPath)

      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)
      const classifications = await getMergeClassifications(featureWorkspace, context, ['copied'])

      expect(classifications).toEqual([
        { branch: 'copied', kind: 'exact', searchLimit: 50 },
      ] satisfies MergeClassification[])
    })
  })

  it('deduplicates requested targets', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      await git(['branch', 'target'], repoPath)

      const classifications = await getMergeClassifications(workspace, context, ['target', 'target'])

      expect(classifications).toEqual([
        { branch: 'target', kind: 'exact', searchLimit: 50 },
      ] satisfies MergeClassification[])
    })
  })

  it('excludes the current branch from requested targets', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      await git(['branch', 'target'], repoPath)

      const classifications = await getMergeClassifications(workspace, context, ['target', 'main'])

      expect(classifications).toEqual([
        { branch: 'target', kind: 'exact', searchLimit: 50 },
      ] satisfies MergeClassification[])
    })
  })

  it('computes the comparison base per target branch', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      const featurePath = await createWorktree(workspace, context, 'feature')
      await commitFile(featurePath, 'one.txt', 'first\n', 'first')
      await git(['branch', 'derived', 'feature'], repoPath)
      await commitFile(featurePath, 'two.txt', 'second\n', 'second')
      await git(['switch', 'derived'], repoPath)
      await git(['cherry-pick', 'feature'], repoPath)
      await git(['switch', 'main'], repoPath)
      const featureHead = await git(['rev-parse', 'HEAD'], featurePath)
      await git(['cherry-pick', featureHead], repoPath)

      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)
      const classifications = await getMergeClassifications(featureWorkspace, context, ['main', 'derived'])

      expect(classifications).toEqual([
        { branch: 'main', kind: 'partial-or-none', searchLimit: 50 },
        { branch: 'derived', kind: 'exact', searchLimit: 50 },
      ] satisfies MergeClassification[])
    })
  })

  it('prefers the deeper fork-point base when the target branch was reset', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      await commitFile(repoPath, 'base.txt', 'base\n', 'base')
      const featurePath = await createWorktree(workspace, context, 'feature')
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await git(['reset', '--hard', 'HEAD~1'], repoPath)
      await commitFile(repoPath, 'feature.txt', 'feature\n', 'apply-feature')

      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)
      const classifications = await getMergeClassifications(featureWorkspace, context, ['main'])

      expect(classifications).toEqual([
        { branch: 'main', kind: 'exact', searchLimit: 50 },
      ] satisfies MergeClassification[])
    })
  })
})

describe('merge classification search limits', () => {
  it('reports a bounded partial-or-none result when an older merge falls outside the default search window', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      const featurePath = await setupOverwrittenMergeHistory(workspace, context, 51)
      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)

      const classifications = await getMergeClassifications(featureWorkspace, context, ['main'])

      expect(classifications).toEqual([
        { branch: 'main', kind: 'partial-or-none', searchLimit: 50 },
      ] satisfies MergeClassification[])
    })
  })

  it('overrides the merge classification search limit when given a higher integer', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      const featurePath = await setupOverwrittenMergeHistory(workspace, context, 51)
      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)

      const classifications = await getMergeClassifications(featureWorkspace, context, ['main'], 53)

      expect(classifications).toEqual([
        { branch: 'main', kind: 'exact', searchLimit: 53 },
      ] satisfies MergeClassification[])
    })
  })

  it('removes the merge classification search limit when unlimited', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      const featurePath = await setupOverwrittenMergeHistory(workspace, context, 51)
      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)

      const classifications = await getMergeClassifications(featureWorkspace, context, ['main'], 'all')

      expect(classifications).toEqual([
        { branch: 'main', kind: 'exact', searchLimit: undefined },
      ] satisfies MergeClassification[])
    })
  })
})

describe('merge classification exact and changed merges', () => {
  it('reports merged-with-changes when the branch was merged with conflict resolution', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      const featurePath = await setupConflictResolvedMerge(workspace, context)
      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)

      const classifications = await getMergeClassifications(featureWorkspace, context, ['main'])

      expect(classifications).toEqual([
        { branch: 'main', kind: 'merged-with-changes', searchLimit: 50 },
      ] satisfies MergeClassification[])
    })
  })

  it('reports exact when merged code was later overwritten on the same path', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      const featurePath = await createWorktree(workspace, context, 'feature')
      await commitFile(featurePath, 'feature.txt', 'feature\n', 'feature')
      await git(['merge', '--no-ff', 'feature', '-m', 'merge-feature'], repoPath)
      await commitFile(repoPath, 'feature.txt', 'rewrite\n', 'rewrite')

      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)
      const classifications = await getMergeClassifications(featureWorkspace, context, ['main'])

      expect(classifications).toEqual([
        { branch: 'main', kind: 'exact', searchLimit: 50 },
      ] satisfies MergeClassification[])
    })
  })

  it('still reports merged-with-changes after later target edits', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      const featurePath = await setupConflictResolvedMerge(workspace, context)
      await commitFile(repoPath, 'app.txt', 'later\n', 'later')

      const featureWorkspace = await resolveRepositoryWorkspace(featurePath)
      const classifications = await getMergeClassifications(featureWorkspace, context, ['main'])

      expect(classifications).toEqual([
        { branch: 'main', kind: 'merged-with-changes', searchLimit: 50 },
      ] satisfies MergeClassification[])
    })
  })
})

describe('merge classification validation and edge cases', () => {
  it('fails when any requested comparison branch does not exist locally', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      await git(['branch', 'existing'], repoPath)

      await expect(getMergeClassifications(workspace, context, ['existing', 'missing'])).rejects.toThrow(
        new UserError('local branch does not exist: missing'),
      )
    })
  })

  it('requires the current worktree to be on a local branch', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      await git(['checkout', '--detach'], repoPath)

      await expect(getMergeClassifications(workspace, context)).rejects.toThrow(
        new UserError('merged requires the current worktree to be on a local branch'),
      )
    })
  })

  it('returns an empty list when there are no other local branches', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      await expect(getMergeClassifications(workspace, context)).resolves.toEqual([])
    })
  })
})

async function setupConflictResolvedMerge(workspace: RepositoryWorkspace, context: ExecutionContext) {
  await commitFile(workspace.rootPath, 'app.txt', 'shared\n', 'shared')
  const featurePath = await createWorktree(workspace, context, 'feature')
  await commitFile(featurePath, 'app.txt', 'topic\n', 'topic')
  await commitFile(workspace.rootPath, 'app.txt', 'main\n', 'main')

  const mergeExitCode = await gitExitCode(['merge', 'feature', '-m', 'merge-feature'], workspace.rootPath)
  expect(mergeExitCode).not.toBe(0)

  await commitFile(workspace.rootPath, 'app.txt', 'resolved\n', 'merge-feature')
  return featurePath
}
