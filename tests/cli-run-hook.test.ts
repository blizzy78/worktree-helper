import { describe, expect, it } from 'vitest'

import { initializeRepositoryScript, runInTempDir } from './helpers.js'

describe('worktree-helper CLI run-hook command replay behavior', () => {
  it('replays post-create hooks in the requested directory', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
mkdir -p "$WTH_TEST_ROOT/target"
node "$WTH_CLI" config add hook.post-create 'pwd > hook-pwd && echo first > hook-output'
node "$WTH_CLI" config add hook.post-create 'false || echo second >> hook-output'
node "$WTH_CLI" run-hook post-create "$WTH_TEST_ROOT/target"
test -f "$WTH_TEST_ROOT/target/hook-pwd"
test "$(cat "$WTH_TEST_ROOT/target/hook-pwd")" = "$WTH_TEST_ROOT/target"
test "$(cat "$WTH_TEST_ROOT/target/hook-output")" = "first
second"
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Running post-create hooks')
  })

  it('prints an informational message when no post-create hooks are configured', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
mkdir -p "$WTH_TEST_ROOT/target"
node "$WTH_CLI" run-hook post-create "$WTH_TEST_ROOT/target"
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('No post-create hooks configured')
  })
})

describe('worktree-helper CLI run-hook command argument validation', () => {
  it('fails for an unknown hook subcommand with Commander parsing', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
node "$WTH_CLI" run-hook missing
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("error: unknown command 'missing'")
  })

  it('fails when post-create replay omits the required directory argument', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
node "$WTH_CLI" run-hook post-create
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("error: missing required argument 'directory'")
  })

  it('fails when post-create replay gets too many arguments', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
mkdir -p "$WTH_TEST_ROOT/target"
node "$WTH_CLI" run-hook post-create "$WTH_TEST_ROOT/target" extra
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('error: too many arguments for')
  })

  it('resolves a relative replay directory from the invocation cwd', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
mkdir -p "$WTH_TEST_ROOT/target"
mkdir -p "$WTH_TEST_ROOT/repo/sub/dir"
node "$WTH_CLI" config add hook.post-create 'pwd > hook-pwd'
cd "$WTH_TEST_ROOT/repo/sub/dir"
node "$WTH_CLI" run-hook post-create ../../../target
test "$(cat "$WTH_TEST_ROOT/target/hook-pwd")" = "$WTH_TEST_ROOT/target"
`)

    expect(result.status).toBe(0)
  })

  it('accepts a symlink to a directory as the replay target', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
mkdir -p "$WTH_TEST_ROOT/target"
ln -s "$WTH_TEST_ROOT/target" "$WTH_TEST_ROOT/target-link"
node "$WTH_CLI" config add hook.post-create 'pwd > hook-pwd'
node "$WTH_CLI" run-hook post-create "$WTH_TEST_ROOT/target-link"
test "$(cat "$WTH_TEST_ROOT/target/hook-pwd")" = "$WTH_TEST_ROOT/target"
`)

    expect(result.status).toBe(0)
  })
})

describe('worktree-helper CLI run-hook command target errors', () => {
  it('fails clearly when the replay target does not exist', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
node "$WTH_CLI" run-hook post-create missing-dir
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('hook target does not exist: missing-dir')
  })

  it('fails clearly when the replay target is not a directory', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
touch "$WTH_TEST_ROOT/file.txt"
node "$WTH_CLI" run-hook post-create "$WTH_TEST_ROOT/file.txt"
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('hook target is not a directory:')
    expect(result.stderr).toContain('file.txt')
  })

  it('fails with repository preflight outside a git repository', () => {
    const result = runInTempDir(
      `
mkdir -p "$WTH_TEST_ROOT/target"
node "$WTH_CLI" run-hook post-create "$WTH_TEST_ROOT/target"
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is not inside a git repository')
  })

  it('fails repository preflight before unknown-hook validation outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" run-hook missing anything
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is not inside a git repository')
    expect(result.stderr).not.toContain('unknown hook: missing')
  })
})

describe('worktree-helper CLI run-hook command failure handling', () => {
  it('stops at the first failing post-create command', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
mkdir -p "$WTH_TEST_ROOT/target"
node "$WTH_CLI" config add hook.post-create 'echo before > hook-order'
node "$WTH_CLI" config add hook.post-create 'exit 7'
node "$WTH_CLI" config add hook.post-create 'echo after >> hook-order'
node "$WTH_CLI" run-hook post-create "$WTH_TEST_ROOT/target"
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stdout).toContain('Running post-create hooks')
    expect(result.stderr).toContain('post-create hook failed with exit code 7: exit 7')
    expect(result.stdout).not.toContain('after')
  })
})
