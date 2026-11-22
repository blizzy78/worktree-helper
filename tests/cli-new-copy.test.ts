import { describe, expect, it } from 'vitest'

import { initializeRepositoryScript, runInTempDir } from './helpers.js'

describe('worktree-helper CLI new command copy sources', () => {
  it('copies matched files', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
echo local > notes.local
`)}
node "$WTH_CLI" config add copy.include 'notes.local'
node "$WTH_CLI" new alpha
test "$(cat "$WTH_TEST_ROOT/alpha/notes.local")" = local
`)

    expect(result.status).toBe(0)
  })

  it('copies matched directories', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
mkdir -p cache/data
echo cached > cache/data/one.txt
`)}
node "$WTH_CLI" config add copy.include 'cache'
node "$WTH_CLI" new alpha
test "$(cat "$WTH_TEST_ROOT/alpha/cache/data/one.txt")" = cached
`)

    expect(result.status).toBe(0)
  })

  it('excludes paths from glob matches', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
mkdir -p temp
echo public > temp/public.txt
echo private > temp/private.txt
`)}
node "$WTH_CLI" config add copy.include 'temp/*'
node "$WTH_CLI" config add copy.exclude temp/private.txt
node "$WTH_CLI" new alpha
test -f "$WTH_TEST_ROOT/alpha/temp/public.txt"
test ! -e "$WTH_TEST_ROOT/alpha/temp/private.txt"
`)

    expect(result.status).toBe(0)
  })

  it('preserves file symlinks', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
echo local > notes.local
ln -s notes.local local-link
`)}
node "$WTH_CLI" config add copy.include 'local-link'
node "$WTH_CLI" new alpha
test -L "$WTH_TEST_ROOT/alpha/local-link"
test "$(readlink "$WTH_TEST_ROOT/alpha/local-link")" = notes.local
`)

    expect(result.status).toBe(0)
  })

  it('preserves directory symlinks', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
mkdir -p cache
ln -s cache linked-cache
`)}
node "$WTH_CLI" config add copy.include 'linked-cache'
node "$WTH_CLI" new alpha
test -L "$WTH_TEST_ROOT/alpha/linked-cache"
test "$(readlink "$WTH_TEST_ROOT/alpha/linked-cache")" = cache
`)

    expect(result.status).toBe(0)
  })
})
