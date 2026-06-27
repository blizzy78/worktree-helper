import { describe, expect, it } from 'vitest'

import { classifyMergedWithChanges } from '../src/merged-classification/merged-with-changes.js'
import { withGitRepository } from './merged-test-helpers.js'

describe('merged-with-changes classification', () => {
  it('proves integration after conflict resolution', async () => {
    await withGitRepository(
      [
        'echo shared > app.txt',
        'git add app.txt',
        'git commit -m shared >/dev/null',
        'git switch -c feature >/dev/null',
        'echo topic > app.txt',
        'git add app.txt',
        'git commit -m topic >/dev/null',
        'git switch main >/dev/null',
        'echo main > app.txt',
        'git add app.txt',
        'git commit -m main >/dev/null',
        'git merge feature -m merge-feature >/dev/null 2>&1 || true',
        'echo resolved > app.txt',
        'git add app.txt',
        'git commit --no-edit >/dev/null',
      ],
      async (cwd) => {
        await expect(
          classifyMergedWithChanges({
            comparisonBase: 'main~2',
            currentBranch: 'feature',
            cwd,
            targetBranch: 'main',
          }),
        ).resolves.toBe(true)
      },
    )
  })

  it('proves integration even after later target edits', async () => {
    await withGitRepository(
      [
        'echo shared > app.txt',
        'git add app.txt',
        'git commit -m shared >/dev/null',
        'git switch -c feature >/dev/null',
        'echo topic > app.txt',
        'git add app.txt',
        'git commit -m topic >/dev/null',
        'git switch main >/dev/null',
        'echo main > app.txt',
        'git add app.txt',
        'git commit -m main >/dev/null',
        'git merge feature -m merge-feature >/dev/null 2>&1 || true',
        'echo resolved > app.txt',
        'git add app.txt',
        'git commit --no-edit >/dev/null',
        'echo later > app.txt',
        'git add app.txt',
        'git commit -m later >/dev/null',
      ],
      async (cwd) => {
        await expect(
          classifyMergedWithChanges({
            comparisonBase: 'main~3',
            currentBranch: 'feature',
            cwd,
            targetBranch: 'main',
          }),
        ).resolves.toBe(true)
      },
    )
  })
})
