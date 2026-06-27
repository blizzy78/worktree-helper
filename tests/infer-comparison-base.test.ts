import { describe, expect, it } from 'vitest'

import { inferComparisonBase } from '../src/merged-classification/infer-comparison-base.js'
import { resolveRevision, withGitRepository } from './merged-test-helpers.js'

describe('comparison base inference', () => {
  it('computes the base per target branch', async () => {
    await withGitRepository(
      [
        'git switch -c feature >/dev/null',
        'echo first > one.txt',
        'git add one.txt',
        'git commit -m first >/dev/null',
        'git switch main >/dev/null',
        'git branch derived feature',
        'git switch feature >/dev/null',
        'echo second > two.txt',
        'git add two.txt',
        'git commit -m second >/dev/null',
        'git switch derived >/dev/null',
        'git cherry-pick feature >/dev/null',
        'git switch main >/dev/null',
        'git cherry-pick "$(git rev-parse feature)" >/dev/null',
      ],
      async (cwd) => {
        const derivedBase = await inferComparisonBase({ currentBranch: 'feature', cwd, targetBranch: 'derived' })
        const mainBase = await inferComparisonBase({ currentBranch: 'feature', cwd, targetBranch: 'main' })

        await expect(resolveRevision(derivedBase, cwd)).resolves.toBe(await resolveRevision('feature~1', cwd))
        await expect(resolveRevision(mainBase, cwd)).resolves.toBe(await resolveRevision('feature~2', cwd))
      },
    )
  })
})
