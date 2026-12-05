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
    await withTempRepo(async ({ workspace }) => {
      await expect(getWorktreesDirectory(workspace)).resolves.toBe('..')
    })
  })
})

describe('repository configuration read and write', () => {
  it('fails to read an unset configuration property', async () => {
    await withTempRepo(async ({ workspace }) => {
      await expect(getConfigValues(workspace, 'worktrees.dir')).rejects.toThrow(
        new UserError('configuration property is not set: wth.worktrees.dir'),
      )
    })
  })

  it('stores and reads a single-valued configuration property', async () => {
    await withTempRepo(async ({ workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', '../trees')

      await expect(getConfigValues(workspace, 'worktrees.dir')).resolves.toEqual(['../trees'])
    })
  })

  it('stores and reads multi-valued configuration properties', async () => {
    await withTempRepo(async ({ workspace }) => {
      await addConfigValue(workspace, 'reviewers', 'alice')
      await addConfigValue(workspace, 'reviewers', 'bob')

      await expect(getConfigValues(workspace, 'reviewers')).resolves.toEqual(['alice', 'bob'])
    })
  })

  it('unsets a single-valued configuration property', async () => {
    await withTempRepo(async ({ workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', '../trees')
      await removeConfigValue(workspace, 'worktrees.dir')

      await expect(getConfigValues(workspace, 'worktrees.dir')).rejects.toThrow(
        new UserError('configuration property is not set: wth.worktrees.dir'),
      )
    })
  })

  it('removes all values for a multi-valued configuration property', async () => {
    await withTempRepo(async ({ workspace }) => {
      await addConfigValue(workspace, 'reviewers', 'alice')
      await addConfigValue(workspace, 'reviewers', 'bob')
      await removeConfigValue(workspace, 'reviewers')

      await expect(getConfigValues(workspace, 'reviewers')).rejects.toThrow(
        new UserError('configuration property is not set: wth.reviewers'),
      )
    })
  })

  it('only removes the requested configuration property', async () => {
    await withTempRepo(async ({ workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', '../trees')
      await addConfigValue(workspace, 'reviewers', 'alice')
      await addConfigValue(workspace, 'reviewers', 'bob')
      await removeConfigValue(workspace, 'reviewers')

      await expect(getConfigValues(workspace, 'worktrees.dir')).resolves.toEqual(['../trees'])
    })
  })

  it('normalizes configuration keys that already carry the wth prefix', async () => {
    await withTempRepo(async ({ workspace }) => {
      await setConfigValue(workspace, 'wth.worktrees.dir', '../trees')

      await expect(getConfigValues(workspace, 'worktrees.dir')).resolves.toEqual(['../trees'])
    })
  })

  it('fails to unset a configuration property that is not set', async () => {
    await withTempRepo(async ({ workspace }) => {
      await expect(removeConfigValue(workspace, 'worktrees.dir')).rejects.toThrow(
        new UserError('configuration property is not set: wth.worktrees.dir'),
      )
    })
  })

  it('fails to unset a configuration property with an invalid git key', async () => {
    await withTempRepo(async ({ workspace }) => {
      await expect(removeConfigValue(workspace, 'invalid_key')).rejects.toThrow(
        new UserError('error: invalid key: wth.invalid_key'),
      )
    })
  })
})
