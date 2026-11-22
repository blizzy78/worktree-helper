import { describe, expect, it } from 'vitest'

import { runInTempDir } from './helpers.js'

describe('worktree-helper CLI help outside a git repository', () => {
  it('prints run-hook help outside a git repository', () => {
    const result = runInTempDir(`
node "$WTH_CLI" run-hook --help
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Run a named hook on demand')
  })

  it('prints run-hook copy help outside a git repository', () => {
    const result = runInTempDir(`
node "$WTH_CLI" run-hook copy --help
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Copy files')
  })

  it('prints run-hook post-create help outside a git repository', () => {
    const result = runInTempDir(`
node "$WTH_CLI" run-hook post-create --help
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Run post-create commands')
  })
})

describe('worktree-helper CLI argument validation before repository preflight', () => {
  it('fails run-hook copy with a missing argument error outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" run-hook copy
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("error: missing required argument 'directory'")
    expect(result.stderr).not.toContain('current working directory is not inside a git repository')
  })

  it('fails run-hook post-create with a missing argument error outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" run-hook post-create
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("error: missing required argument 'directory'")
    expect(result.stderr).not.toContain('current working directory is not inside a git repository')
  })

  it('fails run-hook copy with an excess argument error outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" run-hook copy target extra
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('error: too many arguments for')
    expect(result.stderr).not.toContain('current working directory is not inside a git repository')
  })

  it('fails config get with a missing argument error outside a git repository', () => {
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

  it('fails new with a missing argument error outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" new
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("error: missing required argument 'branch'")
    expect(result.stderr).not.toContain('current working directory is not inside a git repository')
  })
})

describe('worktree-helper CLI repository preflight for hook and worktree commands', () => {
  it('fails run-hook post-create with repository preflight before checking target existence', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" run-hook post-create missing-dir
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is not inside a git repository')
    expect(result.stderr).not.toContain('directory does not exist')
  })

  it('fails run-hook copy with repository preflight before checking target existence', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" run-hook copy missing-dir
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is not inside a git repository')
    expect(result.stderr).not.toContain('directory does not exist')
  })

  it('fails ls with repository preflight outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" ls
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is not inside a git repository')
  })

  it('fails new with repository preflight outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" new alpha
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is not inside a git repository')
  })

  it('fails merged with repository preflight outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" merged
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is not inside a git repository')
  })

  it('fails rm with repository preflight outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" rm alpha
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is not inside a git repository')
  })
})

describe('worktree-helper CLI repository preflight for config commands', () => {
  it('fails config set with repository preflight outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" config set worktrees.dir ../trees
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is not inside a git repository')
  })

  it('fails config add with repository preflight outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" config add copy.include notes.local
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is not inside a git repository')
  })

  it('fails config unset with repository preflight outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" config unset worktrees.dir
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is not inside a git repository')
  })
})
