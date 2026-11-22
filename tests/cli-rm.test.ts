import { describe, expect, it } from 'vitest'

import { initializeRepositoryScript, runInTempDir } from './helpers.js'

describe('worktree-helper CLI rm command removal behavior', () => {
  it('removes a worktree by branch name', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new alpha
node "$WTH_CLI" rm alpha
test ! -d "$WTH_TEST_ROOT/alpha"
git show-ref --verify --quiet refs/heads/alpha
node "$WTH_CLI" ls > listing
! grep -q alpha listing
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('/alpha')
    expect(result.stdout).toContain('Deleted worktree')
    expect(result.stdout).not.toContain('and branch alpha')
  })

  it('removes a worktree and deletes its branch with -B', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new alpha
node "$WTH_CLI" rm -B alpha
test ! -d "$WTH_TEST_ROOT/alpha"
! git show-ref --verify --quiet refs/heads/alpha
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Deleted worktree')
    expect(result.stdout).toContain('and branch alpha')
  })

  it('fails to delete an unmerged branch with -B unless --force is used', () => {
    const result = runInTempDir(
      `
${createUnmergedBranchWorktreeScript()}
node "$WTH_CLI" rm -B alpha
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('not fully merged')
  })

  it('removes the worktree when -B fails on an unmerged branch', () => {
    const result = runInTempDir(`
${createUnmergedBranchWorktreeScript()}
status=0
node "$WTH_CLI" rm -B alpha || status=$?
printf 'EXIT_CODE=%s\n' "$status"
test ! -d "$WTH_TEST_ROOT/alpha"
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toMatch(/^EXIT_CODE=1$/mu)
  })

  it('keeps an unmerged branch intact when -B fails without --force', () => {
    const result = runInTempDir(`
${createUnmergedBranchWorktreeScript()}
status=0
node "$WTH_CLI" rm -B alpha || status=$?
printf 'EXIT_CODE=%s\n' "$status"
git show-ref --verify --quiet refs/heads/alpha
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toMatch(/^EXIT_CODE=1$/mu)
  })
})

describe('worktree-helper CLI rm command forced cleanup', () => {
  it('force-deletes an unmerged branch with --force -B', () => {
    const result = runInTempDir(`
${createUnmergedBranchWorktreeScript()}
node "$WTH_CLI" rm --force -B alpha
test ! -d "$WTH_TEST_ROOT/alpha"
! git show-ref --verify --quiet refs/heads/alpha
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Deleted worktree')
    expect(result.stdout).toContain('and branch alpha')
  })

  it('fails when removing a missing local branch', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
node "$WTH_CLI" rm missing
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('local branch does not exist: missing')
  })

  it('force-removes a dirty worktree', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new alpha
echo dirty > "$WTH_TEST_ROOT/alpha/dirty.txt"
node "$WTH_CLI" rm --force alpha
test ! -d "$WTH_TEST_ROOT/alpha"
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('/alpha')
  })

  it('fails when the current working directory is inside the target worktree', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
node "$WTH_CLI" new alpha
cd "$WTH_TEST_ROOT/alpha"
node "$WTH_CLI" rm alpha
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is inside worktree:')
    expect(result.stderr).toContain('/alpha')
  })
})

function createUnmergedBranchWorktreeScript() {
  return [
    initializeRepositoryScript(),
    'node "$WTH_CLI" new alpha',
    'echo alpha >> "$WTH_TEST_ROOT/alpha/README.md"',
    'git -C "$WTH_TEST_ROOT/alpha" add README.md',
    'git -C "$WTH_TEST_ROOT/alpha" commit -m alpha >/dev/null',
  ].join('\n')
}
