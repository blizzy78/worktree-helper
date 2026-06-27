import { describe, expect, it } from 'vitest'

import { classifyExactMerge } from '../src/merged-classification/exact.js'
import { withGitRepository } from './merged-test-helpers.js'

describe('exact merge classification', () => {
  it('proves exact landing when target history contains the branch patch exactly', async () => {
    await withGitRepository(
      [
        'git switch -c feature >/dev/null',
        'echo feature > feature.txt',
        'git add feature.txt',
        'git commit -m feature >/dev/null',
        'git switch main >/dev/null',
        'git merge --no-ff feature -m merge-feature >/dev/null',
      ],
      async (cwd) => {
        await expect(
          classifyExactMerge({
            comparisonBase: 'main^1',
            currentBranch: 'feature',
            cwd,
            targetBranch: 'main',
          }),
        ).resolves.toBe(true)
      },
    )
  })

  it('proves exact landing even after later overwrite on target branch', async () => {
    await withGitRepository(
      [
        'git switch -c feature >/dev/null',
        'echo feature > feature.txt',
        'git add feature.txt',
        'git commit -m feature >/dev/null',
        'git switch main >/dev/null',
        'git merge --no-ff feature -m merge-feature >/dev/null',
        'echo rewrite > feature.txt',
        'git add feature.txt',
        'git commit -m rewrite >/dev/null',
      ],
      async (cwd) => {
        await expect(
          classifyExactMerge({
            comparisonBase: 'main~2',
            currentBranch: 'feature',
            cwd,
            targetBranch: 'main',
          }),
        ).resolves.toBe(true)
      },
    )
  })

  it('proves exact landing even after the target later reverts the merge', async () => {
    await withGitRepository(
      [
        'git switch -c feature >/dev/null',
        'echo feature > feature.txt',
        'git add feature.txt',
        'git commit -m feature >/dev/null',
        'git switch main >/dev/null',
        'git merge --no-ff feature -m merge-feature >/dev/null',
        'git revert --no-edit feature >/dev/null',
      ],
      async (cwd) => {
        await expect(
          classifyExactMerge({
            comparisonBase: 'main~2',
            currentBranch: 'feature',
            cwd,
            targetBranch: 'main',
          }),
        ).resolves.toBe(true)
      },
    )
  })
})
