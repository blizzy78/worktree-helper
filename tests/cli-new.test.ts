import { describe, expect, it } from 'vitest'

import { initializeRepositoryScript, runInTempDir } from './helpers.js'

describe('worktree-helper CLI new command copy behavior', () => {
  it('creates a new worktree from the current HEAD when --from is omitted', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new feature/demo
  test -d "$WTH_TEST_ROOT/feature/demo"
  printf 'WORKTREE_BRANCH=%s\n' "$(git -C "$WTH_TEST_ROOT/feature/demo" branch --show-current)"
  printf 'WORKTREE_HEAD=%s\n' "$(git -C "$WTH_TEST_ROOT/feature/demo" rev-parse HEAD)"
printf 'SOURCE_HEAD=%s\n' "$(git rev-parse HEAD)"
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('/feature/demo')
    expect(result.stdout).toContain('WORKTREE_BRANCH=feature/demo')

    const worktreeHeadMatch = /^WORKTREE_HEAD=(.+)$/mu.exec(result.stdout)
    const sourceHeadMatch = /^SOURCE_HEAD=(.+)$/mu.exec(result.stdout)
    expect(worktreeHeadMatch?.[1]).toBe(sourceHeadMatch?.[1])
  })

  it('fails early when branch already exists', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript(`
git branch alpha
`)}
node "$WTH_CLI" new alpha
printf 'EXIT_CODE=%s\n' "$?"
test ! -d "$WTH_TEST_ROOT/alpha"
`,
      { strict: false },
    )

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('EXIT_CODE=1')
    expect(result.stderr).toContain('local branch already exists: alpha')
    expect(result.stdout).not.toContain('Created worktree for branch alpha')
  })

  it('does not copy files when no copy.include patterns are configured', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
echo local > notes.local
`)}
node "$WTH_CLI" new alpha
test ! -e "$WTH_TEST_ROOT/alpha/notes.local"
`)

    expect(result.status).toBe(0)
  })

  it('copies matched files, directories, and symlinks into a new worktree', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
echo local > notes.local
mkdir -p cache/data temp
echo cached > cache/data/one.txt
echo public > temp/public.txt
echo private > temp/private.txt
ln -s notes.local local-link
ln -s cache linked-cache
`)}
node "$WTH_CLI" config add copy.include notes.local
node "$WTH_CLI" config add copy.include cache
node "$WTH_CLI" config add copy.include 'temp/*'
node "$WTH_CLI" config add copy.include local-link
node "$WTH_CLI" config add copy.include linked-cache
node "$WTH_CLI" config add copy.exclude temp/private.txt
node "$WTH_CLI" new alpha
test -f "$WTH_TEST_ROOT/alpha/notes.local"
test "$(cat "$WTH_TEST_ROOT/alpha/notes.local")" = local
test -f "$WTH_TEST_ROOT/alpha/cache/data/one.txt"
test "$(cat "$WTH_TEST_ROOT/alpha/cache/data/one.txt")" = cached
test -f "$WTH_TEST_ROOT/alpha/temp/public.txt"
test ! -e "$WTH_TEST_ROOT/alpha/temp/private.txt"
test -L "$WTH_TEST_ROOT/alpha/local-link"
test "$(readlink "$WTH_TEST_ROOT/alpha/local-link")" = notes.local
test -L "$WTH_TEST_ROOT/alpha/linked-cache"
test "$(readlink "$WTH_TEST_ROOT/alpha/linked-cache")" = cache
`)

    expect(result.status).toBe(0)
    expect(/Copying files/gu.exec(result.stdout)).toBeTruthy()
  })
})

describe('worktree-helper CLI new command hooks and revisions', () => {
  it('does not print a no-op hook message when no post-create hooks are configured', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new alpha
`)

    expect(result.status).toBe(0)
    expect(result.stdout).not.toContain('No post-create hooks configured')
  })

  it('runs post-create hooks once from the new worktree using bash semantics', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" config add hook.post-create 'pwd > hook-pwd && echo first > hook-output'
node "$WTH_CLI" config add hook.post-create 'false || echo second >> hook-output'
node "$WTH_CLI" new alpha
test -f "$WTH_TEST_ROOT/alpha/hook-pwd"
test "$(cat "$WTH_TEST_ROOT/alpha/hook-pwd")" = "$WTH_TEST_ROOT/alpha"
test "$(cat "$WTH_TEST_ROOT/alpha/hook-output")" = "first
second"
`)

    expect(result.status).toBe(0)
    expect(/Running post-create hooks/gu.exec(result.stdout)).toBeTruthy()
  })

  it('runs multi-valued post-create hooks in configured order without parallel execution', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" config add hook.post-create 'sleep 0.2 && echo first > hook-order'
node "$WTH_CLI" config add hook.post-create 'test "$(cat hook-order)" = first && echo second >> hook-order'
node "$WTH_CLI" new alpha
test "$(cat "$WTH_TEST_ROOT/alpha/hook-order")" = "first
second"
`)

    expect(result.status).toBe(0)
  })

  it('fails when a post-create hook command exits non-zero', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
node "$WTH_CLI" config add hook.post-create 'echo before-fail'
node "$WTH_CLI" config add hook.post-create 'exit 7'
node "$WTH_CLI" new alpha
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stdout).toContain('Running post-create hooks')
    expect(result.stdout).toContain('before-fail')
    expect(result.stderr).toContain('post-create hook failed with exit code 7: exit 7')
  })

  it('fails early when the requested source branch point does not exist', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
node "$WTH_CLI" new --from missing-base topic
printf 'EXIT_CODE=%s\n' "$?"
test ! -d "$WTH_TEST_ROOT/topic"
`,
      { strict: false },
    )

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('EXIT_CODE=1')
    expect(result.stderr).toContain('source branch point does not exist: missing-base')
    expect(result.stdout).not.toContain('Created worktree for branch topic')
  })

  it('creates a new worktree from the requested commit-ish', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
git branch seed
echo second >> README.md
git add README.md
git commit -m second >/dev/null
`)}
node "$WTH_CLI" new --from seed topic
printf 'WORKTREE_HEAD=%s\n' "$(git -C "$WTH_TEST_ROOT/topic" rev-parse HEAD)"
printf 'SEED_HEAD=%s\n' "$(git rev-parse seed)"
`)

    expect(result.status).toBe(0)
    const worktreeHeadMatch = /^WORKTREE_HEAD=(.+)$/mu.exec(result.stdout)
    const seedHeadMatch = /^SEED_HEAD=(.+)$/mu.exec(result.stdout)
    expect(worktreeHeadMatch?.[1]).toBe(seedHeadMatch?.[1])
  })
})

describe('worktree-helper CLI new command relative worktree directories', () => {
  it('creates sibling worktrees from inside a linked worktree when worktrees.dir is relative', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" config set worktrees.dir ../trees
node "$WTH_CLI" new alpha >/dev/null
cd "$WTH_TEST_ROOT/trees/alpha"
node "$WTH_CLI" new beta
test -d "$WTH_TEST_ROOT/trees/trees/beta"
`)

    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toMatch(/\/trees\/trees\/beta$/u)
  })

  it('creates worktrees from the main repository inside relative worktrees.dir', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" config set worktrees.dir ../trees
cd "$WTH_TEST_ROOT/repo"
node "$WTH_CLI" new alpha
test -d "$WTH_TEST_ROOT/trees/alpha"
test ! -d "$WTH_TEST_ROOT/repo/trees/alpha"
`)

    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toMatch(/\/trees\/alpha$/u)
  })

  it('creates the first linked worktree from the repository root when no linked worktrees exist', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
test "$(git worktree list --porcelain | grep -c '^worktree ')" -eq 1
node "$WTH_CLI" config set worktrees.dir ../trees
cd "$WTH_TEST_ROOT/repo"
node "$WTH_CLI" new alpha
test -d "$WTH_TEST_ROOT/trees/alpha"
`)

    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toMatch(/\/trees\/alpha$/u)
  })

  it('resolves relative worktrees.dir from the linked worktree root even in nested subdirectories', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" config set worktrees.dir ../trees
node "$WTH_CLI" new alpha >/dev/null
mkdir -p "$WTH_TEST_ROOT/trees/alpha/deep/nested"
cd "$WTH_TEST_ROOT/trees/alpha/deep/nested"
node "$WTH_CLI" new beta
test -d "$WTH_TEST_ROOT/trees/trees/beta"
test ! -d "$WTH_TEST_ROOT/trees/alpha/deep/trees/beta"
`)

    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toMatch(/\/trees\/trees\/beta$/u)
  })
})

describe('worktree-helper CLI new command absolute and nested directories', () => {
  it('creates worktrees inside absolute worktrees.dir from inside a linked worktree', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
mkdir -p "$WTH_TEST_ROOT/abs-trees"
node "$WTH_CLI" config set worktrees.dir "$WTH_TEST_ROOT/abs-trees"
node "$WTH_CLI" new alpha >/dev/null
cd "$WTH_TEST_ROOT/abs-trees/alpha"
node "$WTH_CLI" new beta
test -d "$WTH_TEST_ROOT/abs-trees/beta"
`)

    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toContain('/abs-trees/beta')
  })

  it('creates worktrees from the main repository inside absolute worktrees.dir', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
mkdir -p "$WTH_TEST_ROOT/abs-trees"
node "$WTH_CLI" config set worktrees.dir "$WTH_TEST_ROOT/abs-trees"
cd "$WTH_TEST_ROOT/repo"
node "$WTH_CLI" new alpha
test -d "$WTH_TEST_ROOT/abs-trees/alpha"
`)

    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toContain('/abs-trees/alpha')
  })

  it('resolves relative worktrees.dir from the main worktree root even in nested subdirectories', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
mkdir -p "$WTH_TEST_ROOT/repo/sub/dir"
node "$WTH_CLI" config set worktrees.dir ../trees
cd "$WTH_TEST_ROOT/repo/sub/dir"
node "$WTH_CLI" new alpha
test -d "$WTH_TEST_ROOT/trees/alpha"
test ! -d "$WTH_TEST_ROOT/repo/sub/trees/alpha"
`)

    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toMatch(/\/trees\/alpha$/u)
  })

  it('creates the first linked worktree from a nested repository directory when no linked worktrees exist', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
mkdir -p "$WTH_TEST_ROOT/repo/sub/dir"
test "$(git worktree list --porcelain | grep -c '^worktree ')" -eq 1
node "$WTH_CLI" config set worktrees.dir ../trees
cd "$WTH_TEST_ROOT/repo/sub/dir"
node "$WTH_CLI" new alpha
test -d "$WTH_TEST_ROOT/trees/alpha"
`)

    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toMatch(/\/trees\/alpha$/u)
  })

  it('lists all worktrees for the repository', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new alpha
node "$WTH_CLI" new beta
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
