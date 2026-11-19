import { describe, expect, it } from 'vitest'

import { initializeRepositoryScript, runInTempDir } from './helpers.js'

describe.each(['top-level', 'nested'])('worktree-helper CLI copy hook %s file replacement', (location) => {
  it.each([
    ['symlink', 'file'],
    ['file', 'symlink'],
    ['symlink', 'symlink'],
  ])('overwrites a %s source onto a %s target', (sourceKind, targetKind) => {
    const prefix = location === 'nested' ? 'bundle/' : ''
    const result = runInTempDir(`
${initializeRepositoryScript(`
mkdir bundle
echo local > "${prefix}notes.local"
${sourceKind === 'symlink' ? `ln -s notes.local "${prefix}item"` : `echo local > "${prefix}item"`}
`)}
mkdir -p "$WTH_TEST_ROOT/target/bundle"
echo stale > "$WTH_TEST_ROOT/target/${prefix}old.txt"
${targetKind === 'symlink' ? `ln -s old.txt "$WTH_TEST_ROOT/target/${prefix}item"` : `echo stale > "$WTH_TEST_ROOT/target/${prefix}item"`}
${location === 'nested' ? 'node "$WTH_CLI" config add copy.include bundle' : 'node "$WTH_CLI" config add copy.include notes.local\nnode "$WTH_CLI" config add copy.include item'}
node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target"
node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target"
${sourceKind === 'symlink' ? `test "$(readlink "$WTH_TEST_ROOT/target/${prefix}item")" = notes.local` : `test ! -L "$WTH_TEST_ROOT/target/${prefix}item"`}
test "$(cat "$WTH_TEST_ROOT/target/${prefix}item")" = local
test "$(cat "$WTH_TEST_ROOT/target/${prefix}old.txt")" = stale
test "$(cat "${prefix}notes.local")" = local
`)

    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
  })

  it('replaces existing files with dangling symlinks on repeated replay', () => {
    const prefix = location === 'nested' ? 'bundle/' : ''
    const result = runInTempDir(`
${initializeRepositoryScript(`mkdir bundle; ln -s missing "${prefix}item"`)}
mkdir -p "$WTH_TEST_ROOT/target/bundle"
echo stale > "$WTH_TEST_ROOT/target/${prefix}item"
node "$WTH_CLI" config add copy.include ${location === 'nested' ? 'bundle' : 'item'}
node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target"
node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target"
test "$(readlink "$WTH_TEST_ROOT/target/${prefix}item")" = missing
test "$(readlink "${prefix}item")" = missing
`)

    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
  })
})

describe.each(['top-level', 'nested'])('worktree-helper CLI copy hook %s directory merging', (location) => {
  it.each([
    ['directory', 'directory'],
    ['symlink', 'directory'],
    ['directory', 'symlink'],
    ['symlink', 'symlink'],
  ])('merges a %s source into a %s target', (sourceKind, targetKind) => {
    const entry = location === 'nested' ? 'bundle/tree' : 'tree'
    const sourceDirectory = sourceKind === 'symlink' ? 'source-data' : entry
    const targetDirectory = targetKind === 'symlink' ? '$WTH_TEST_ROOT/existing' : `$WTH_TEST_ROOT/target/${entry}`
    const result = runInTempDir(`
${initializeRepositoryScript(`
mkdir -p "${sourceDirectory}/inner" bundle
echo local > "${sourceDirectory}/inner/replaced.txt"
echo added > "${sourceDirectory}/inner/added.txt"
${sourceKind === 'symlink' ? `ln -s "$WTH_TEST_ROOT/repo/source-data" "${entry}"` : ''}
`)}
mkdir -p "${targetDirectory}/inner" "$WTH_TEST_ROOT/target/bundle"
echo stale > "${targetDirectory}/inner/replaced.txt"
echo kept > "${targetDirectory}/inner/kept.txt"
${targetKind === 'symlink' ? `ln -s "$WTH_TEST_ROOT/existing" "$WTH_TEST_ROOT/target/${entry}"` : ''}
node "$WTH_CLI" config add copy.include ${location === 'nested' ? 'bundle' : 'tree'}
node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target"
node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target"
test "$(cat "$WTH_TEST_ROOT/target/${entry}/inner/replaced.txt")" = local
test "$(cat "${targetDirectory}/inner/added.txt")" = added
test "$(cat "${targetDirectory}/inner/kept.txt")" = kept
${targetKind === 'symlink' ? `test "$(readlink "$WTH_TEST_ROOT/target/${entry}")" = "$WTH_TEST_ROOT/existing"` : `test ! -L "$WTH_TEST_ROOT/target/${entry}"`}
${sourceKind === 'symlink' ? `test "$(readlink "${entry}")" = "$WTH_TEST_ROOT/repo/source-data"` : ''}
test ! -e "${sourceDirectory}/inner/kept.txt"
`)

    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
  })
})

describe('worktree-helper CLI copy hook file and directory conflicts', () => {
  it.each([
    ['directory symlink', 'file'],
    ['file', 'directory symlink'],
    ['file symlink', 'directory'],
    ['directory', 'file symlink'],
  ])('rejects a %s source over a %s target without removing either', (sourceKind, targetKind) => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
mkdir source-directory
echo source > source-file
echo source > source-directory/kept.txt
${sourceKind.includes('symlink') ? `ln -s source-${sourceKind.startsWith('directory') ? 'directory' : 'file'} item` : sourceKind === 'directory' ? 'mkdir item; echo source > item/kept.txt' : 'echo source > item'}
`)}
mkdir -p "$WTH_TEST_ROOT/target/target-directory"
echo target > "$WTH_TEST_ROOT/target/target-directory/kept.txt"
echo target > "$WTH_TEST_ROOT/target/target-file"
${targetKind.includes('symlink') ? `ln -s target-${targetKind.startsWith('directory') ? 'directory' : 'file'} "$WTH_TEST_ROOT/target/item"` : targetKind === 'directory' ? 'mkdir "$WTH_TEST_ROOT/target/item"; echo target > "$WTH_TEST_ROOT/target/item/kept.txt"' : 'echo target > "$WTH_TEST_ROOT/target/item"'}
node "$WTH_CLI" config add copy.include item
if node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target"; then
  exit 1
fi
test "$(cat "item${sourceKind.startsWith('directory') ? '/kept.txt' : ''}")" = source
test "$(cat "$WTH_TEST_ROOT/target/item${targetKind.startsWith('directory') ? '/kept.txt' : ''}")" = target
`)

    expect(result.status).toBe(0)
    expect(result.stderr).toContain('cannot overwrite')
  })
})

describe('worktree-helper CLI copy hook source safety', () => {
  it('rejects copying a file symlink onto itself without deleting it', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
echo source > notes.local
ln -s notes.local item
`)}
node "$WTH_CLI" config add copy.include item
if node "$WTH_CLI" run-hook copy .; then
  exit 1
fi
test "$(readlink item)" = notes.local
test "$(cat item)" = source
`)

    expect(result.status).toBe(0)
    expect(result.stderr).toContain('src and dest cannot be the same')
  })

  it('rejects merging a directory through an alias of itself', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
mkdir tree
echo source > tree/kept.txt
`)}
mkdir "$WTH_TEST_ROOT/target"
ln -s "$WTH_TEST_ROOT/repo/tree" "$WTH_TEST_ROOT/target/tree"
node "$WTH_CLI" config add copy.include tree
if node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target"; then
  exit 1
fi
test "$(readlink "$WTH_TEST_ROOT/target/tree")" = "$WTH_TEST_ROOT/repo/tree"
test "$(cat tree/kept.txt)" = source
`)

    expect(result.status).toBe(0)
    expect(result.stderr).toContain('src and dest cannot be the same')
  })

  it.each(['direct', 'indirect'])('rejects overwriting a source symlink referent through %s linking', (kind) => {
    const result = runInTempDir(`
${initializeRepositoryScript()}
mkdir "$WTH_TEST_ROOT/target"
echo source > "$WTH_TEST_ROOT/target/item"
${kind === 'indirect' ? 'ln -s "$WTH_TEST_ROOT/target/item" referent; ln -s referent item' : 'ln -s "$WTH_TEST_ROOT/target/item" item'}
node "$WTH_CLI" config add copy.include item
if node "$WTH_CLI" run-hook copy "$WTH_TEST_ROOT/target"; then
  exit 1
fi
test ! -L "$WTH_TEST_ROOT/target/item"
test "$(cat "$WTH_TEST_ROOT/target/item")" = source
test "$(cat item)" = source
`)

    expect(result.status).toBe(0)
    expect(result.stderr).toContain('cannot overwrite source symlink target')
  })

  it('rejects cyclic directory merges without hanging or removing links', () => {
    const result = runInTempDir(`
${initializeRepositoryScript(`
mkdir tree
echo source > tree/kept.txt
ln -s . tree/loop
`)}
mkdir -p "$WTH_TEST_ROOT/target/tree"
echo target > "$WTH_TEST_ROOT/target/tree/target.txt"
ln -s . "$WTH_TEST_ROOT/target/tree/loop"
node "$WTH_CLI" config add copy.include tree
if node --input-type=module -e '
  import { spawnSync } from "node:child_process"
  const result = spawnSync(process.execPath, [
    process.env.WTH_CLI, "run-hook", "copy", process.env.WTH_TEST_ROOT + "/target",
  ], { encoding: "utf8", timeout: 2000 })
  process.stdout.write(result.stdout)
  process.stderr.write(result.stderr)
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
'; then
  exit 1
fi
test "$(readlink tree/loop)" = .
test "$(readlink "$WTH_TEST_ROOT/target/tree/loop")" = .
test "$(cat tree/kept.txt)" = source
test "$(cat "$WTH_TEST_ROOT/target/tree/target.txt")" = target
`)

    expect(result.status).toBe(0)
    expect(result.stderr).toContain('cannot merge cyclic directory symlinks')
  })
})
