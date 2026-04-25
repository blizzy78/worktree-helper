import { describe, expect, it } from 'vitest'

import { initializeRepositoryScript, runInTempDir } from './helpers.js'

describe('worktree-helper CLI', () => {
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
    expect(result.stdout.trim().split(/\r?\n/)).toEqual(['alice', 'bob'])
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

    const worktreeHead = result.stdout.match(/^WORKTREE_HEAD=(.+)$/m)?.[1]
    const sourceHead = result.stdout.match(/^SOURCE_HEAD=(.+)$/m)?.[1]
    expect(worktreeHead).toBe(sourceHead)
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
    expect(result.stdout.match(/Copying files/g)).toHaveLength(1)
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
    expect(result.stdout.match(/Running post-create hooks/g)).toHaveLength(1)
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
    const worktreeHead = result.stdout.match(/^WORKTREE_HEAD=(.+)$/m)?.[1]
    const seedHead = result.stdout.match(/^SEED_HEAD=(.+)$/m)?.[1]
    expect(worktreeHead).toBe(seedHead)
  })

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
    expect(result.stdout.trim()).toMatch(/\/trees\/trees\/beta$/)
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
    expect(result.stdout.trim()).toMatch(/\/trees\/alpha$/)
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
    expect(result.stdout.trim()).toMatch(/\/trees\/alpha$/)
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
    expect(result.stdout.trim()).toMatch(/\/trees\/trees\/beta$/)
  })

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
    expect(result.stdout.trim()).toMatch(/\/trees\/alpha$/)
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
    expect(result.stdout.trim()).toMatch(/\/trees\/alpha$/)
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

  it('classifies merged branches across local branches', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new feature >/dev/null
echo feature > "$WTH_TEST_ROOT/feature/feature.txt"
git -C "$WTH_TEST_ROOT/feature" add feature.txt
git -C "$WTH_TEST_ROOT/feature" commit -m feature >/dev/null
git branch untouched
git merge --no-ff feature -m merge-feature >/dev/null
cd "$WTH_TEST_ROOT/feature"
node "$WTH_CLI" merged
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('\u001B[32mmain\texact\u001B[0m')
    expect(result.stdout).toContain('\u001B[31muntouched\tpartial or none\u001B[0m')
  })

  it('supports limiting merged checks to the requested local branches', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new feature >/dev/null
echo feature > "$WTH_TEST_ROOT/feature/feature.txt"
git -C "$WTH_TEST_ROOT/feature" add feature.txt
git -C "$WTH_TEST_ROOT/feature" commit -m feature >/dev/null
git switch -c copied >/dev/null
git show feature:feature.txt > feature.txt
git add feature.txt
git commit -m copied >/dev/null
git switch main >/dev/null
git branch untouched
cd "$WTH_TEST_ROOT/feature"
node "$WTH_CLI" merged copied
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('\u001B[32mcopied\texact\u001B[0m')
    expect(result.stdout).not.toContain('untouched')
    expect(result.stdout).not.toContain('main')
  })

  it('computes the comparison base per target branch', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new feature >/dev/null
echo first > "$WTH_TEST_ROOT/feature/one.txt"
git -C "$WTH_TEST_ROOT/feature" add one.txt
git -C "$WTH_TEST_ROOT/feature" commit -m first >/dev/null
cd "$WTH_TEST_ROOT/repo"
git branch derived feature
cd "$WTH_TEST_ROOT/feature"
echo second > "$WTH_TEST_ROOT/feature/two.txt"
git add two.txt
git commit -m second >/dev/null
cd "$WTH_TEST_ROOT/repo"
git switch derived >/dev/null
git cherry-pick feature >/dev/null
git switch main >/dev/null
git cherry-pick "$(git -C "$WTH_TEST_ROOT/feature" rev-parse HEAD)" >/dev/null
cd "$WTH_TEST_ROOT/feature"
node "$WTH_CLI" merged main derived
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('\u001B[31mmain\tpartial or none\u001B[0m')
    expect(result.stdout).toContain('\u001B[32mderived\texact\u001B[0m')
  })

  it('reports merged with changes when the branch was merged with conflict resolution', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
echo shared > app.txt
git add app.txt
git commit -m shared >/dev/null
`)}
node "$WTH_CLI" new feature >/dev/null
echo topic > "$WTH_TEST_ROOT/feature/app.txt"
git -C "$WTH_TEST_ROOT/feature" add app.txt
git -C "$WTH_TEST_ROOT/feature" commit -m topic >/dev/null
echo main > app.txt
git add app.txt
git commit -m main >/dev/null
git merge feature -m merge-feature >/dev/null 2>&1 || true
echo resolved > app.txt
git add app.txt
git commit --no-edit >/dev/null
cd "$WTH_TEST_ROOT/feature"
node "$WTH_CLI" merged main
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('\u001B[38;5;214mmain\tmerged with changes\u001B[0m')
  })

  it('reports exact when merged code was later overwritten on the same path', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new feature >/dev/null
echo feature > "$WTH_TEST_ROOT/feature/feature.txt"
git -C "$WTH_TEST_ROOT/feature" add feature.txt
git -C "$WTH_TEST_ROOT/feature" commit -m feature >/dev/null
git merge --no-ff feature -m merge-feature >/dev/null
echo rewrite > feature.txt
git add feature.txt
git commit -m rewrite >/dev/null
cd "$WTH_TEST_ROOT/feature"
node "$WTH_CLI" merged main
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('\u001B[32mmain\texact\u001B[0m')
  })

  it('reports exact when merged changes were later reverted', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new feature >/dev/null
echo feature > "$WTH_TEST_ROOT/feature/feature.txt"
git -C "$WTH_TEST_ROOT/feature" add feature.txt
git -C "$WTH_TEST_ROOT/feature" commit -m feature >/dev/null
git merge --no-ff feature -m merge-feature >/dev/null
git revert --no-edit feature >/dev/null
cd "$WTH_TEST_ROOT/feature"
node "$WTH_CLI" merged main
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('\u001B[32mmain\texact\u001B[0m')
  })

  it('still reports merged with changes after later target edits', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
echo shared > app.txt
git add app.txt
git commit -m shared >/dev/null
`)}
node "$WTH_CLI" new feature >/dev/null
echo topic > "$WTH_TEST_ROOT/feature/app.txt"
git -C "$WTH_TEST_ROOT/feature" add app.txt
git -C "$WTH_TEST_ROOT/feature" commit -m topic >/dev/null
echo main > app.txt
git add app.txt
git commit -m main >/dev/null
git merge feature -m merge-feature >/dev/null 2>&1 || true
echo resolved > app.txt
git add app.txt
git commit --no-edit >/dev/null
echo later > app.txt
git add app.txt
git commit -m later >/dev/null
cd "$WTH_TEST_ROOT/feature"
node "$WTH_CLI" merged main
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('\u001B[38;5;214mmain\tmerged with changes\u001B[0m')
  })

  it('fails when a requested comparison branch does not exist locally', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
node "$WTH_CLI" merged missing
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('local branch does not exist: missing')
  })

  it('removes a worktree by branch name', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new alpha
node "$WTH_CLI" rm alpha
test ! -d "$WTH_TEST_ROOT/alpha"
git show-ref --verify --quiet refs/heads/alpha
node "$WTH_CLI" ls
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
${initializeRepositoryScript()}
node "$WTH_CLI" new alpha
echo alpha >> "$WTH_TEST_ROOT/alpha/README.md"
git -C "$WTH_TEST_ROOT/alpha" add README.md
git -C "$WTH_TEST_ROOT/alpha" commit -m alpha >/dev/null
node "$WTH_CLI" rm -B alpha
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('not fully merged')
  })

  it('force-deletes an unmerged branch with --force -B', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new alpha
echo alpha >> "$WTH_TEST_ROOT/alpha/README.md"
git -C "$WTH_TEST_ROOT/alpha" add README.md
git -C "$WTH_TEST_ROOT/alpha" commit -m alpha >/dev/null
node "$WTH_CLI" rm --force -B alpha
test ! -d "$WTH_TEST_ROOT/alpha"
! git show-ref --verify --quiet refs/heads/alpha
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Deleted worktree')
    expect(result.stdout).toContain('and branch alpha')
  })

  it('fails when removing a worktree that does not exist', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
node "$WTH_CLI" rm missing
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('worktree does not exist for branch: missing')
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
