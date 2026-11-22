import { describe, expect, it } from 'vitest'

import { initializeRepositoryScript, runInTempDir } from './helpers.js'

describe('worktree-helper CLI run-hook copy replay execution', () => {
  it('replays copy hooks from the current worktree root when invoked in a nested directory', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
echo local > notes.local
mkdir -p sub/dir
`)}
mkdir -p "$WTH_TEST_ROOT/target"
node "$WTH_CLI" config add copy.include notes.local
cd "$WTH_TEST_ROOT/repo/sub/dir"
node "$WTH_CLI" run-hook copy ../../../target
test -f "$WTH_TEST_ROOT/target/notes.local"
test "$(cat "$WTH_TEST_ROOT/target/notes.local")" = local
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Copying files')
  })

  it('accepts a symlink to a directory as the copy replay target', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
echo local > notes.local
`)}
mkdir -p "$WTH_TEST_ROOT/target"
ln -s "$WTH_TEST_ROOT/target" "$WTH_TEST_ROOT/target-link"
node "$WTH_CLI" config add copy.include notes.local
node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target-link"
test -f "$WTH_TEST_ROOT/target/notes.local"
test "$(cat "$WTH_TEST_ROOT/target/notes.local")" = local
`)

    expect(result.status).toBe(0)
  })

  it('overwrites existing files in the replay target', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
echo local > notes.local
`)}
mkdir -p "$WTH_TEST_ROOT/target"
echo stale > "$WTH_TEST_ROOT/target/notes.local"
node "$WTH_CLI" config add copy.include notes.local
node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target"
test "$(cat "$WTH_TEST_ROOT/target/notes.local")" = local
`)

    expect(result.status).toBe(0)
  })
})

describe('worktree-helper CLI run-hook copy replay isolation', () => {
  it('does not run post-create commands during copy replay', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
echo local > notes.local
`)}
mkdir -p "$WTH_TEST_ROOT/target"
node "$WTH_CLI" config add copy.include notes.local
node "$WTH_CLI" config add hook.post-create 'echo ran > post-create-ran'
node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target"
test -f "$WTH_TEST_ROOT/target/notes.local"
test ! -e "$WTH_TEST_ROOT/target/post-create-ran"
`)

    expect(result.status).toBe(0)
    expect(result.stdout).not.toContain('Running post-create hooks')
  })
})

describe('worktree-helper CLI run-hook copy replay no-op behavior', () => {
  it('stays silent when no copy.include patterns are configured', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
mkdir -p "$WTH_TEST_ROOT/target"
node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target"
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toBe('')
  })

  it('stays silent when copy.include patterns match nothing', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
mkdir -p "$WTH_TEST_ROOT/target"
node "$WTH_CLI" config add copy.include missing-file
node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target"
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toBe('')
  })
})

describe('worktree-helper CLI run-hook post-create replay behavior', () => {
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

  it('fails when copy replay omits the required directory argument', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
node "$WTH_CLI" run-hook copy
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("error: missing required argument 'directory'")
  })

  it('fails when copy replay gets too many arguments', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
mkdir -p "$WTH_TEST_ROOT/target"
node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target" extra
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('error: too many arguments for')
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

describe('worktree-helper CLI run-hook command help text', () => {
  it('keeps the dispatcher help text generic', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" run-hook --help
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Run a named hook on demand')
  })

  it('shows help for copy replay', () => {
    const copyResult = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" run-hook copy --help
`)

    expect(copyResult.status).toBe(0)
    expect(copyResult.stdout).toContain('Copy files')
  })

  it('shows help for post-create replay', () => {
    const postCreateResult = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" run-hook post-create --help
`)

    expect(postCreateResult.status).toBe(0)
    expect(postCreateResult.stdout).toContain('Run post-create commands')
  })

  it.each([
    ['run-hook --help', 'Run a named hook on demand'],
    ['run-hook copy --help', 'Copy files'],
    ['run-hook post-create --help', 'Run post-create commands'],
  ])('prints help for %s outside a git repository', (command, expectedHelp) => {
    const result = runInTempDir(`
node "$WTH_CLI" ${command}
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain(expectedHelp)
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
    expect(result.stderr).toContain('directory does not exist: missing-dir')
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
    expect(result.stderr).toContain('not a directory:')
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

  it('fails unknown-hook validation before repository preflight outside a git repository', () => {
    const result = runInTempDir(
      `
node "$WTH_CLI" run-hook missing anything
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("error: unknown command 'missing'")
    expect(result.stderr).not.toContain('current working directory is not inside a git repository')
  })

  it.each([
    ['run-hook copy', "error: missing required argument 'directory'"],
    ['run-hook post-create', "error: missing required argument 'directory'"],
    ['run-hook copy target extra', 'error: too many arguments for'],
  ])(
    'fails argument validation before repository preflight for %s outside a git repository',
    (command, expectedError) => {
      const result = runInTempDir(
        `
node "$WTH_CLI" ${command}
`,
        { strict: false },
      )

      expect(result.status).toBe(1)
      expect(result.stderr).toContain(expectedError)
      expect(result.stderr).not.toContain('current working directory is not inside a git repository')
    },
  )

  it.each(['run-hook post-create missing-dir', 'run-hook copy missing-dir'])(
    'fails repository preflight before checking target existence for %s outside a git repository',
    (command) => {
      const result = runInTempDir(
        `
node "$WTH_CLI" ${command}
`,
        { strict: false },
      )

      expect(result.status).toBe(1)
      expect(result.stderr).toContain('current working directory is not inside a git repository')
      expect(result.stderr).not.toContain('directory does not exist')
    },
  )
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
hook_status=$?
cat "$WTH_TEST_ROOT/target/hook-order"
exit "$hook_status"
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stdout).toContain('Running post-create hooks')
    expect(result.stderr).toContain('post-create hook failed with exit code 7: exit 7')
    expect(result.stdout.trim().split(/\r?\n/u)).toEqual(['Running post-create hooks', 'before'])
  })
})
