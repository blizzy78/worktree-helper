import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { formatConfigProperties, getConfigValues, getWorktreesDirectory, normalizeConfigKey } from '../src/config.js'
import { formatMergedBranchStatuses } from '../src/merged.js'
import {
  cleanupRegisteredTempPathsSync,
  registerTempPathForCleanup,
  unregisterTempPathForCleanup,
} from '../src/temp-paths.js'
import { createWorktree, formatWorktreeList, parseWorktreeList } from '../src/worktrees.js'
import { initializeRepositoryScript } from './helpers.js'

describe('core helpers config behavior', () => {
  it('normalizes config keys into the wth section', () => {
    expect(normalizeConfigKey('worktrees.dir')).toBe('wth.worktrees.dir')
    expect(normalizeConfigKey('wth.reviewers')).toBe('wth.reviewers')
  })

  it('lists recognized copy configuration properties', () => {
    expect(formatConfigProperties()).toContain(
      'copy.include      yes           Glob patterns for files or directories to copy during new and run-hook copy.',
    )
    expect(formatConfigProperties()).toContain(
      'copy.exclude      yes           Glob patterns for files or directories to exclude from copy candidates during new and run-hook copy.',
    )
    expect(formatConfigProperties()).toContain(
      'hook.post-create  yes           Commands to run from the new worktree after creation and configured copies complete.',
    )
  })

  it('throws for unset config keys without implicit defaults', async () => {
    const testRoot = mkdtempSync('/tmp/worktree-helper-test-')
    const homePath = path.join(testRoot, 'home')
    const xdgPath = path.join(testRoot, 'xdg')
    const repoPath = path.join(testRoot, 'repo')

    mkdirSync(homePath, { recursive: true })
    mkdirSync(xdgPath, { recursive: true })

    try {
      const setupResult = spawnSync('bash', ['-lc', initializeRepositoryScript()], {
        cwd: testRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: '1',
          HOME: homePath,
          WTH_TEST_ROOT: testRoot,
          XDG_CONFIG_HOME: xdgPath,
        },
      })

      expect(setupResult.status).toBe(0)
      await expect(getConfigValues('worktrees.dir', repoPath)).rejects.toThrow(
        'configuration property is not set: wth.worktrees.dir',
      )
    } finally {
      rmSync(testRoot, {
        force: true,
        maxRetries: 3,
        recursive: true,
        retryDelay: 100,
      })
    }
  })

  it('applies worktrees directory default only in getWorktreesDirectory', async () => {
    const testRoot = mkdtempSync('/tmp/worktree-helper-test-')
    const homePath = path.join(testRoot, 'home')
    const xdgPath = path.join(testRoot, 'xdg')
    const repoPath = path.join(testRoot, 'repo')

    mkdirSync(homePath, { recursive: true })
    mkdirSync(xdgPath, { recursive: true })

    try {
      const setupResult = spawnSync('bash', ['-lc', initializeRepositoryScript()], {
        cwd: testRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: '1',
          HOME: homePath,
          WTH_TEST_ROOT: testRoot,
          XDG_CONFIG_HOME: xdgPath,
        },
      })

      expect(setupResult.status).toBe(0)
      await expect(getWorktreesDirectory(repoPath)).resolves.toBe('..')
    } finally {
      rmSync(testRoot, {
        force: true,
        maxRetries: 3,
        recursive: true,
        retryDelay: 100,
      })
    }
  })
})

describe('core helpers worktree formatting', () => {
  it('parses git worktree porcelain output', () => {
    const output = [
      'worktree /tmp/repo',
      'HEAD 1111111',
      'branch refs/heads/main',
      '',
      'worktree /tmp/feature/demo',
      'HEAD 2222222',
      'branch refs/heads/feature/demo',
      '',
    ].join('\0')

    expect(parseWorktreeList(output)).toEqual([
      {
        bare: false,
        branch: 'main',
        detached: false,
        head: '1111111',
        locked: false,
        path: '/tmp/repo',
        prunable: false,
      },
      {
        bare: false,
        branch: 'feature/demo',
        detached: false,
        head: '2222222',
        locked: false,
        path: '/tmp/feature/demo',
        prunable: false,
      },
    ])
  })

  it('formats worktree entries for list output', () => {
    const output = formatWorktreeList([
      {
        bare: false,
        branch: 'main',
        detached: false,
        head: '1111111',
        locked: false,
        path: '/tmp/repo',
        prunable: false,
      },
      {
        bare: false,
        branch: null,
        detached: true,
        head: '2222222',
        locked: false,
        path: '/tmp/detached',
        prunable: true,
      },
    ])

    expect(output).toBe('main        /tmp/repo\n(detached)  /tmp/detached  detached,prunable')
  })

  it('formats merged branch statuses with colors', () => {
    const output = formatMergedBranchStatuses([
      { branch: 'main', kind: 'exact' },
      { branch: 'release', kind: 'merged-with-changes' },
      { branch: 'topic', kind: 'partial-or-none' },
    ])

    expect(output).toBe(
      '\u001B[32mmain\u001B[0m     \u001B[32mexact\u001B[0m\n\u001B[38;5;214mrelease\u001B[0m  \u001B[38;5;214mmerged with changes\u001B[0m\n\u001B[31mtopic\u001B[0m    \u001B[31mpartial or none\u001B[0m',
    )
  })
})

describe('core helpers temp path cleanup', () => {
  it('cleans registered temp directories synchronously', () => {
    const tempDirectory = mkdtempSync('/tmp/worktree-helper-temp-')
    registerTempPathForCleanup(tempDirectory)

    cleanupRegisteredTempPathsSync()

    expect(existsSync(tempDirectory)).toBe(false)
  })

  it('cleans registered temp files synchronously', () => {
    const tempDirectory = mkdtempSync('/tmp/worktree-helper-temp-')
    const tempFile = path.join(tempDirectory, 'temp.txt')
    writeFileSync(tempFile, 'temp', 'utf8')

    registerTempPathForCleanup(tempFile)

    cleanupRegisteredTempPathsSync()

    expect(existsSync(tempFile)).toBe(false)
    expect(existsSync(tempDirectory)).toBe(true)
    rmSync(tempDirectory, { force: true, recursive: true })
  })

  it('does not remove unregistered temp directories during cleanup', () => {
    const tempDirectory = mkdtempSync('/tmp/worktree-helper-temp-')
    registerTempPathForCleanup(tempDirectory)
    unregisterTempPathForCleanup(tempDirectory)

    cleanupRegisteredTempPathsSync()

    expect(existsSync(tempDirectory)).toBe(true)
    rmSync(tempDirectory, { force: true, recursive: true })
  })

  it('cleans registered temp paths on SIGINT', () => {
    const tempDirectory = mkdtempSync('/tmp/worktree-helper-temp-')
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((code?: number | string | null) => {
      throw new Error(`process.exit:${code ?? ''}`)
    })

    registerTempPathForCleanup(tempDirectory)

    try {
      expect(() => process.emit('SIGINT', 'SIGINT')).toThrow('process.exit:130')
      expect(existsSync(tempDirectory)).toBe(false)
    } finally {
      exitSpy.mockRestore()
      cleanupRegisteredTempPathsSync()
    }
  })
})

describe('core helpers post-create hooks', () => {
  it('restores process cwd after running post-create hooks', async () => {
    const testRoot = mkdtempSync('/tmp/worktree-helper-test-')
    const homePath = path.join(testRoot, 'home')
    const xdgPath = path.join(testRoot, 'xdg')
    const repoPath = path.join(testRoot, 'repo')
    const originalCwd = process.cwd()

    mkdirSync(homePath, { recursive: true })
    mkdirSync(xdgPath, { recursive: true })

    try {
      const setupResult = spawnSync('bash', ['-lc', initializeRepositoryScript()], {
        cwd: testRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: '1',
          HOME: homePath,
          WTH_TEST_ROOT: testRoot,
          XDG_CONFIG_HOME: xdgPath,
        },
      })

      expect(setupResult.status).toBe(0)

      process.chdir(repoPath)
      const expectedCwd = process.cwd()

      spawnSync('git', ['config', '--local', '--add', 'wth.hook.post-create', 'pwd > hook-pwd'], {
        cwd: repoPath,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: '1',
          HOME: homePath,
          XDG_CONFIG_HOME: xdgPath,
        },
      })

      const worktreePath = await createWorktree('alpha', undefined, repoPath)

      expect(process.cwd()).toBe(expectedCwd)
      const hookPwdResult = spawnSync('cat', [path.join(worktreePath, 'hook-pwd')], { encoding: 'utf8' })
      expect(hookPwdResult.stdout.trim()).toBe(worktreePath)
    } finally {
      process.chdir(originalCwd)
      rmSync(testRoot, {
        force: true,
        maxRetries: 3,
        recursive: true,
        retryDelay: 100,
      })
    }
  })
})
