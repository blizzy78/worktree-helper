import { describe, expect, it } from 'vitest'

import {
  addConfigValue,
  formatConfigProperties,
  getConfigValues,
  getWorktreesDirectory,
  removeConfigValue,
  setConfigValue,
} from '../src/config.js'
import { UserError } from '../src/errors.js'
import { withTempRepo } from './helpers.js'

describe('repository configuration properties', () => {
  it('lists post-create hook configuration as multi-valued', () => {
    expect(formatConfigProperties()).toContain(
      'hook.post-create  yes           Commands to run from the new worktree after creation and configured copies complete.',
    )
  })

  it('lists copy.include as a multi-valued configuration property', () => {
    expect(formatConfigProperties()).toContain(
      'copy.include      yes           Glob patterns for files or directories to copy during new and run-hook copy.',
    )
  })

  it('lists copy.exclude as a multi-valued configuration property', () => {
    expect(formatConfigProperties()).toContain(
      'copy.exclude      yes           Glob patterns for files or directories to exclude from copy candidates during new and run-hook copy.',
    )
  })

  it('returns the default worktrees directory when unset', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(getWorktreesDirectory(repoPath)).resolves.toBe('..')
    })
  })
})

describe('repository configuration read and write', () => {
  it('fails to read the worktrees directory when it is unset', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(getConfigValues('worktrees.dir', repoPath)).rejects.toThrow(
        new UserError('configuration property is not set: wth.worktrees.dir'),
      )
    })
  })

  it('stores and reads a single-valued configuration property', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await setConfigValue('worktrees.dir', '../trees', repoPath)

      await expect(getConfigValues('worktrees.dir', repoPath)).resolves.toEqual(['../trees'])
    })
  })

  it('stores and reads multi-valued configuration properties', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await addConfigValue('reviewers', 'alice', repoPath)
      await addConfigValue('reviewers', 'bob', repoPath)

      await expect(getConfigValues('reviewers', repoPath)).resolves.toEqual(['alice', 'bob'])
    })
  })

  it('unsets a single-valued configuration property', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await setConfigValue('worktrees.dir', '../trees', repoPath)
      await removeConfigValue('worktrees.dir', repoPath)

      await expect(getConfigValues('worktrees.dir', repoPath)).rejects.toThrow(
        new UserError('configuration property is not set: wth.worktrees.dir'),
      )
    })
  })

  it('removes all values for a multi-valued configuration property', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await addConfigValue('reviewers', 'alice', repoPath)
      await addConfigValue('reviewers', 'bob', repoPath)
      await removeConfigValue('reviewers', repoPath)

      await expect(getConfigValues('reviewers', repoPath)).rejects.toThrow(
        new UserError('configuration property is not set: wth.reviewers'),
      )
    })
  })

  it('only removes the requested configuration property', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await setConfigValue('worktrees.dir', '../trees', repoPath)
      await addConfigValue('reviewers', 'alice', repoPath)
      await addConfigValue('reviewers', 'bob', repoPath)
      await removeConfigValue('reviewers', repoPath)

      await expect(getConfigValues('worktrees.dir', repoPath)).resolves.toEqual(['../trees'])
    })
  })
})
