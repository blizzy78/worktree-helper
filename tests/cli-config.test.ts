import { describe, expect, it } from 'vitest'

import { addConfigValue, getConfigValues, setConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
import { invokeCLI, withTempDir, withTempRepo } from './helpers.js'

describe('CLI config command wiring', () => {
  it('runs config props outside a git repository', async () => {
    await withTempDir(async (rootPath) => {
      const result = await invokeCLI(['config', 'props'], rootPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('hook.post-create')
    })
  })

  it('mentions init in copy and post-create descriptions from config props', async () => {
    await withTempDir(async (rootPath) => {
      const result = await invokeCLI(['config', 'props'], rootPath)
      const purposeByKey = new Map(
        result.stdout
          .trim()
          .split('\n')
          .slice(1)
          .map((line) => {
            const [key, , purpose] = line.split(/\s{2,}/u)
            return [key, purpose] as const
          }),
      )

      expect(result.exitCode).toBe(0)
      expect(purposeByKey.get('copy.exclude')).toContain('init')
      expect(purposeByKey.get('copy.include')).toContain('init')
      expect(purposeByKey.get('hook.post-create')).toContain('init')
    })
  })

  it('sets a repository-scoped configuration value through config set', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const result = await invokeCLI(['config', 'set', 'worktrees.dir', '../trees'], repoPath)

      expect(result.exitCode).toBe(0)
      await expect(getConfigValues(workspace, 'worktrees.dir')).resolves.toEqual(['../trees'])
    })
  })

  it('adds multi-valued configuration entries through config add', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const firstResult = await invokeCLI(['config', 'add', 'reviewers', 'alice'], repoPath)
      const secondResult = await invokeCLI(['config', 'add', 'reviewers', 'bob'], repoPath)

      expect(firstResult.exitCode).toBe(0)
      expect(secondResult.exitCode).toBe(0)
      await expect(getConfigValues(workspace, 'reviewers')).resolves.toEqual(['alice', 'bob'])
    })
  })

  it('prints configured values one per line through config get', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await addConfigValue(workspace, 'reviewers', 'alice')
      await addConfigValue(workspace, 'reviewers', 'bob')

      const result = await invokeCLI(['config', 'get', 'reviewers'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe('alice\nbob\n')
    })
  })

  it('unsets a configured property through config unset', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', '../trees')

      const result = await invokeCLI(['config', 'unset', 'worktrees.dir'], repoPath)

      expect(result.exitCode).toBe(0)
      await expect(getConfigValues(workspace, 'worktrees.dir')).rejects.toThrow(UserError)
    })
  })

  it('reports a missing configuration property on stderr through config get', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const result = await invokeCLI(['config', 'get', 'reviewers'], repoPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('configuration property is not set: wth.reviewers')
    })
  })

  it('rejects adding a recognized single-valued property through config add', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const result = await invokeCLI(['config', 'add', 'worktrees.dir', '../trees'], repoPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain(
        'configuration property is single-valued; use config set instead: wth.worktrees.dir',
      )
    })
  })
})
