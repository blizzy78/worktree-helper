import { describe, expect, it } from 'vitest'

import { initializeRepositoryScript, runInTempDir } from './helpers.js'

describe('worktree-helper CLI merged command branch selection', () => {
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
    expect(result.stdout).toContain('\u001B[32mmain\u001B[0m       \u001B[32mexact\u001B[0m')
    expect(result.stdout).toContain(
      '\u001B[31muntouched\u001B[0m  \u001B[31mpartial or none (within latest 50 commits)\u001B[0m',
    )
  })

  it('supports limiting merge classification to the requested local branches', () => {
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
    expect(result.stdout).toContain('\u001B[32mcopied\u001B[0m  \u001B[32mexact\u001B[0m')
    expect(result.stdout).not.toContain('untouched')
    expect(result.stdout).not.toContain('main')
  })

  it('deduplicates requested targets', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
git branch target
node "$WTH_CLI" merged target target
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toBe('\u001B[32mtarget\u001B[0m  \u001B[32mexact\u001B[0m\n')
  })

  it('excludes the current branch from requested targets', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
git branch target
node "$WTH_CLI" merged target main
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toBe('\u001B[32mtarget\u001B[0m  \u001B[32mexact\u001B[0m\n')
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
    expect(result.stdout).toContain(
      '\u001B[31mmain\u001B[0m     \u001B[31mpartial or none (within latest 50 commits)\u001B[0m',
    )
    expect(result.stdout).toContain('\u001B[32mderived\u001B[0m  \u001B[32mexact\u001B[0m')
  })
})

describe('worktree-helper CLI merged command search modes', () => {
  it('reports a bounded partial-or-none result when an older merge falls outside the default search window', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new feature >/dev/null
echo feature > "$WTH_TEST_ROOT/feature/feature.txt"
git -C "$WTH_TEST_ROOT/feature" add feature.txt
git -C "$WTH_TEST_ROOT/feature" commit -m feature >/dev/null
git show feature:feature.txt > feature.txt
git add feature.txt
git commit -m copied >/dev/null
echo rewrite > feature.txt
git add feature.txt
git commit -m rewrite >/dev/null
for i in $(seq 1 51); do
  echo "$i" > "later-$i.txt"
  git add "later-$i.txt"
  git commit -m "later-$i" >/dev/null
done
cd "$WTH_TEST_ROOT/feature"
node "$WTH_CLI" merged main
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain(
      '\u001B[31mmain\u001B[0m  \u001B[31mpartial or none (within latest 50 commits)\u001B[0m',
    )
  })

  it('supports overriding merged search cap with -n', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new feature >/dev/null
echo feature > "$WTH_TEST_ROOT/feature/feature.txt"
git -C "$WTH_TEST_ROOT/feature" add feature.txt
git -C "$WTH_TEST_ROOT/feature" commit -m feature >/dev/null
git show feature:feature.txt > feature.txt
git add feature.txt
git commit -m copied >/dev/null
echo rewrite > feature.txt
git add feature.txt
git commit -m rewrite >/dev/null
for i in $(seq 1 51); do
  echo "$i" > "later-$i.txt"
  git add "later-$i.txt"
  git commit -m "later-$i" >/dev/null
done
cd "$WTH_TEST_ROOT/feature"
node "$WTH_CLI" merged -n 53 main
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('\u001B[32mmain\u001B[0m  \u001B[32mexact\u001B[0m')
  })

  it('supports removing merged search cap with -n all', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" new feature >/dev/null
echo feature > "$WTH_TEST_ROOT/feature/feature.txt"
git -C "$WTH_TEST_ROOT/feature" add feature.txt
git -C "$WTH_TEST_ROOT/feature" commit -m feature >/dev/null
git show feature:feature.txt > feature.txt
git add feature.txt
git commit -m copied >/dev/null
echo rewrite > feature.txt
git add feature.txt
git commit -m rewrite >/dev/null
for i in $(seq 1 51); do
  echo "$i" > "later-$i.txt"
  git add "later-$i.txt"
  git commit -m "later-$i" >/dev/null
done
cd "$WTH_TEST_ROOT/feature"
node "$WTH_CLI" merged -n all main
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('\u001B[32mmain\u001B[0m  \u001B[32mexact\u001B[0m')
  })
})

describe('worktree-helper CLI merged command exact and changed merges', () => {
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
    expect(result.stdout).toContain('\u001B[38;5;214mmain\u001B[0m  \u001B[38;5;214mmerged with changes\u001B[0m')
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
    expect(result.stdout).toContain('\u001B[32mmain\u001B[0m  \u001B[32mexact\u001B[0m')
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
    expect(result.stdout).toContain('\u001B[32mmain\u001B[0m  \u001B[32mexact\u001B[0m')
  })
})

describe('worktree-helper CLI merged command later edits and errors', () => {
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
    expect(result.stdout).toContain('\u001B[38;5;214mmain\u001B[0m  \u001B[38;5;214mmerged with changes\u001B[0m')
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

  it('fails when any requested comparison branch does not exist locally', () => {
    const result = runInTempDir(
      `
${initializeRepositoryScript()}
git branch existing
node "$WTH_CLI" merged existing missing
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('local branch does not exist: missing')
  })
})

describe('worktree-helper CLI merged command validation', () => {
  it.each([
    ['zero', '0'],
    ['negative', '-1'],
    ['non-integer', '1.5'],
    ['non-numeric', 'invalid'],
    ['decimal', '1.0'],
    ['exponential', '1e2'],
    ['hexadecimal', '0x10'],
    ['whitespace-padded', ' 5 '],
    ['unsafe integer', '9007199254740992'],
    ['oversized', '1e30'],
  ])('rejects a %s search limit', (_label, value) => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" merged --number="${value}"
`)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain(`merged requires -n, --number to be a positive integer or "all": ${value}`)
  })

  it('requires the current worktree to be on a local branch', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
git checkout --detach >/dev/null
node "$WTH_CLI" merged
`)

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('merged requires the current worktree to be on a local branch')
  })

  it('reports when there are no other local branches', () => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
node "$WTH_CLI" merged
`)

    expect(result.status).toBe(0)
    expect(result.stdout).toBe('No other local branches to compare\n')
  })
})
