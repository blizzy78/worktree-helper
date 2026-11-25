import { describe, expect, it } from 'vitest'

import { UserError } from '../src/errors.js'
import { runGit } from '../src/git.js'
import { withTempRepo } from './helpers.js'

describe('git command error formatting', () => {
  it('formats a fallback error when git fails without output', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(
        runGit(['show-ref', '--verify', '--quiet', 'refs/heads/missing'], { cwd: repoPath }),
      ).rejects.toThrow(new UserError('git show-ref --verify --quiet refs/heads/missing failed with exit code 1'))
    })
  })
})
