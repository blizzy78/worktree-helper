import { describe, expect, it } from 'vitest'

import { initializeRepositoryScript, runInTempDir } from './helpers.js'

describe('worktree-helper CLI config command', () => {
  it('lists post-create hook configuration outside a git repository', () => {
    const result = runInTempDir(`
node "$WTH_CLI" config props
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain(
      'hook.post-create  yes           Commands to run from the new worktree after creation and configured copies complete.',
    )
  })

  it('fails to read the worktrees directory when it is unset', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" config get worktrees.dir
`)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('configuration property is not set: wth.worktrees.dir')
  })

  it('fails repo-scoped config commands outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" config get worktrees.dir
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is not inside a git repository')
  })

  it('fails missing-argument validation before repository preflight outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" config get
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("error: missing required argument 'key'")
    expect(result.stderr).not.toContain('current working directory is not inside a git repository')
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
    expect(result.stdout).toContain(
      'copy.include      yes           Glob patterns for files or directories to copy during new and run-hook copy.',
    )
    expect(result.stdout).toContain(
      'copy.exclude      yes           Glob patterns for files or directories to exclude from copy candidates during new and run-hook copy.',
    )
  })
})

describe('worktree-helper CLI config mutation', () => {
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
