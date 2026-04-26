import { describe, expect, it } from 'vitest'

import { initializeRepositoryScript, runInTempDir } from './helpers.js'

describe('worktree-helper CLI config command', () => {
  it('fails to read the worktrees directory when it is unset', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" config get worktrees.dir
`)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('configuration property is not set: wth.worktrees.dir')
  })

  it('stores and reads multi-valued configuration properties', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" config set worktrees.dir ../trees
node "$WTH_CLI" config add reviewers alice
node "$WTH_CLI" config add reviewers bob
node "$WTH_CLI" config get reviewers
`)

    expect(result.status).toBe(0)
    expect(result.stdout.trim().split(/\r?\n/u)).toEqual(['alice', 'bob'])
  })

  it('lists copy.include and copy.exclude as multi-valued configuration properties', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" config props
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('copy.include\tyes')
    expect(result.stdout).toContain('copy.exclude\tyes')
    expect(result.stdout).toContain('hook.post-create\tyes')
  })

  it('unsets a single-valued configuration property', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" config set worktrees.dir ../trees
node "$WTH_CLI" config unset worktrees.dir
node "$WTH_CLI" config get worktrees.dir
`)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('configuration property is not set: wth.worktrees.dir')
  })

  it('removes all values for a multi-valued configuration property', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
node "$WTH_CLI" config add reviewers alice
node "$WTH_CLI" config add reviewers bob
node "$WTH_CLI" config unset reviewers
node "$WTH_CLI" config get reviewers
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('configuration property is not set: wth.reviewers')
  })

  it('only removes the requested configuration property', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" config set worktrees.dir ../trees
node "$WTH_CLI" config add reviewers alice
node "$WTH_CLI" config add reviewers bob
node "$WTH_CLI" config unset reviewers
node "$WTH_CLI" config get worktrees.dir
`)

    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toBe('../trees')
  })
})
