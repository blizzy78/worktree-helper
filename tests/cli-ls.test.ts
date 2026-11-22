import { describe, expect, it } from 'vitest'

import { initializeRepositoryScript, runInTempDir } from './helpers.js'

describe('worktree-helper CLI ls command', () => {
  it('lists all worktrees for the repository', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new alpha >/dev/null
node "$WTH_CLI" new beta >/dev/null
node "$WTH_CLI" ls
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('main')
    expect(result.stdout).toContain('/repo')
    expect(result.stdout).toContain('alpha')
    expect(result.stdout).toContain('/alpha')
    expect(result.stdout).toContain('beta')
    expect(result.stdout).toContain('/beta')
  })
})
