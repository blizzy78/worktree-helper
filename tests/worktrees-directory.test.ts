import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { getWorktreesDirectory } from '../src/config.js'
import { initializeRepositoryScript } from './helpers.js'

describe('worktrees directory configuration', () => {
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
