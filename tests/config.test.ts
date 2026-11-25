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
  it('includes column headers when formatting configuration properties', () => {
    const header = formatConfigProperties().split('\n')[0]

    expect(header).toMatch(/^key\s+multi-valued\s+purpose$/u)
  })

  it('lists all recognized configuration properties with multi-valued flags', () => {
    const rows = formatConfigProperties()
      .split('\n')
      .slice(1)
      .map((line) => line.split(/\s{2,}/u).slice(0, 2))

    expect(rows).toEqual([
      ['copy.exclude', 'yes'],
      ['copy.include', 'yes'],
      ['hook.post-create', 'yes'],
      ['worktrees.dir', 'no'],
    ])
  })

  it('returns the default worktrees directory when unset', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(getWorktreesDirectory(repoPath)).resolves.toBe('..')
    })
  })
})

describe('repository configuration read and write', () => {
  it('fails to read an unset configuration property', async () => {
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

  it('normalizes configuration keys that already carry the wth prefix', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await setConfigValue('wth.worktrees.dir', '../trees', repoPath)

      await expect(getConfigValues('worktrees.dir', repoPath)).resolves.toEqual(['../trees'])
    })
  })

  it('fails to unset a configuration property that is not set', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(removeConfigValue('worktrees.dir', repoPath)).rejects.toThrow(
        new UserError('configuration property is not set: wth.worktrees.dir'),
      )
    })
  })

  it('fails to unset a configuration property with an invalid git key', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(removeConfigValue('invalid_key', repoPath)).rejects.toThrow(
        new UserError('error: invalid key: wth.invalid_key'),
      )
    })
  })
})
