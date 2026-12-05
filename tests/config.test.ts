import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  addConfigValue,
  formatConfigProperties,
  getConfigValues,
  readRepositoryConfig,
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

  it('returns default typed configuration when no wth keys are set', async () => {
    await withTempRepo(async ({ workspace }) => {
      await expect(readRepositoryConfig(workspace)).resolves.toEqual({
        copyExcludePatterns: [],
        copyIncludePatterns: [],
        postCreateHooks: [],
        worktreesDirectory: '..',
      })
    })
  })

  it('reads all recognized properties in order', async () => {
    await withTempRepo(async ({ workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', '../trees')
      await addConfigValue(workspace, 'copy.include', '.env')
      await addConfigValue(workspace, 'copy.include', '.env.local')
      await addConfigValue(workspace, 'copy.exclude', '**/dist/**')
      await addConfigValue(workspace, 'copy.exclude', '**/*.log')
      await addConfigValue(workspace, 'hook.post-create', 'pnpm install')
      await addConfigValue(workspace, 'hook.post-create', 'pnpm build')

      await expect(readRepositoryConfig(workspace)).resolves.toEqual({
        copyExcludePatterns: ['**/dist/**', '**/*.log'],
        copyIncludePatterns: ['.env', '.env.local'],
        postCreateHooks: ['pnpm install', 'pnpm build'],
        worktreesDirectory: '../trees',
      })
    })
  })

  it('fails with UserError when a recognized single-valued property has multiple entries', async () => {
    await withTempRepo(async ({ workspace }) => {
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-a'])
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-b'])

      await expect(readRepositoryConfig(workspace)).rejects.toThrow(
        new UserError('configuration property is single-valued and has multiple entries: wth.worktrees.dir'),
      )
    })
  })

  it('surfaces malformed git config errors as UserError when reading typed configuration', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await fs.appendFile(path.join(repoPath, '.git', 'config'), '\n[wth "broken\n', 'utf8')

      await expect(readRepositoryConfig(workspace)).rejects.toThrow(UserError)
      await expect(readRepositoryConfig(workspace)).rejects.toThrow(/bad config/iu)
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

describe('repository configuration validation and error handling', () => {
  it.each([
    ['bare key', 'worktrees.dir', 'wth.worktrees.dir'],
    ['wth-prefixed key', 'wth.worktrees.dir', 'wth.worktrees.dir'],
    ['uppercase variable key', 'worktrees.DIR', 'wth.worktrees.DIR'],
  ])(
    'rejects adding to a recognized single-valued %s with a message pointing to config set',
    async (_label, key, expectedKey) => {
      await withTempRepo(async ({ workspace }) => {
        await expect(addConfigValue(workspace, key, '../trees')).rejects.toThrow(
          new UserError(`configuration property is single-valued; use config set instead: ${expectedKey}`),
        )
      })
    },
  )

  it('allows adding to recognized multi-valued properties', async () => {
    await withTempRepo(async ({ workspace }) => {
      await addConfigValue(workspace, 'copy.include', '.env')
      await addConfigValue(workspace, 'copy.include', '.env.local')

      await expect(getConfigValues(workspace, 'copy.include')).resolves.toEqual(['.env', '.env.local'])
    })
  })

  it('reads duplicate entries on a single-valued property through getConfigValues', async () => {
    await withTempRepo(async ({ workspace }) => {
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-a'])
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-b'])

      await expect(getConfigValues(workspace, 'worktrees.dir')).resolves.toEqual(['../trees-a', '../trees-b'])
    })
  })

  it('overwrites duplicate entries on a single-valued property through setConfigValue', async () => {
    await withTempRepo(async ({ workspace }) => {
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-a'])
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-b'])

      await setConfigValue(workspace, 'worktrees.dir', '../trees-fixed')

      await expect(getConfigValues(workspace, 'worktrees.dir')).resolves.toEqual(['../trees-fixed'])
    })
  })

  it('removes duplicate entries on a single-valued property through removeConfigValue', async () => {
    await withTempRepo(async ({ workspace }) => {
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-a'])
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-b'])

      await removeConfigValue(workspace, 'worktrees.dir')

      await expect(getConfigValues(workspace, 'worktrees.dir')).rejects.toThrow(
        new UserError('configuration property is not set: wth.worktrees.dir'),
      )
    })
  })

  it('surfaces malformed git config errors as UserError when reading raw config values', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await fs.appendFile(path.join(repoPath, '.git', 'config'), '\n[wth "broken\n', 'utf8')

      await expect(getConfigValues(workspace, 'worktrees.dir')).rejects.toThrow(UserError)
      await expect(getConfigValues(workspace, 'worktrees.dir')).rejects.toThrow(/bad config/iu)
    })
  })
})
