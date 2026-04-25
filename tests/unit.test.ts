import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { formatConfigProperties, normalizeConfigKey } from '../src/config.js'
import { createWorktree, formatWorktreeList, parseWorktreeList } from '../src/worktrees.js'
import { initializeRepositoryScript } from './helpers.js'

describe('core helpers', () => {
  it('normalizes config keys into the wth section', () => {
    expect(normalizeConfigKey('worktrees.dir')).toBe('wth.worktrees.dir')
    expect(normalizeConfigKey('wth.reviewers')).toBe('wth.reviewers')
  })

  it('lists recognized copy configuration properties', () => {
    expect(formatConfigProperties()).toContain(
      'copy.include\tyes\tGlob patterns for files or directories to copy into a newly created worktree.',
    )
    expect(formatConfigProperties()).toContain(
      'copy.exclude\tyes\tGlob patterns for files or directories to exclude from copy candidates when creating a new worktree.',
    )
    expect(formatConfigProperties()).toContain(
      'hook.post-create\tyes\tCommands to run from the new worktree after creation and configured copies complete.',
    )
  })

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

    expect(output).toBe('main\t/tmp/repo\n(detached)\t/tmp/detached\tdetached,prunable')
  })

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
