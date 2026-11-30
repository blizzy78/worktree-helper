import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { replayCopyHook } from '../src/hooks.js'
import { createOutputCapture, pathExists, readTextFile, type TempRepo, withTempRepo, writeTextFile } from './helpers.js'

type CopyLocation = 'nested' | 'top-level'
type FileOrSymlinkKind = 'file' | 'symlink'
type DirectoryOrSymlinkKind = 'directory' | 'symlink'

interface FileReplacementFixtureOptions {
  location: CopyLocation
  repo: TempRepo
  sourceKind: FileOrSymlinkKind
  targetKind: FileOrSymlinkKind
}

interface DirectoryMergeFixtureOptions {
  location: CopyLocation
  repo: TempRepo
  sourceKind: DirectoryOrSymlinkKind
  targetKind: DirectoryOrSymlinkKind
}

const FILE_REPLACEMENT_CASES: [FileOrSymlinkKind, FileOrSymlinkKind][] = [
  ['symlink', 'file'],
  ['file', 'symlink'],
  ['symlink', 'symlink'],
]

const DIRECTORY_MERGE_CASES: [DirectoryOrSymlinkKind, DirectoryOrSymlinkKind][] = [
  ['directory', 'directory'],
  ['symlink', 'directory'],
  ['directory', 'symlink'],
  ['symlink', 'symlink'],
]

describe.each(['top-level', 'nested'] as const)('copy hook %s file replacement', (location) => {
  it.each(FILE_REPLACEMENT_CASES)('overwrites a %s source onto a %s target', async (sourceKind, targetKind) => {
    await withTempRepo(async (repo) => {
      const { capture, prefix, targetRoot } = await setupFileReplacementFixture({
        location,
        repo,
        sourceKind,
        targetKind,
      })

      await replayCopyHook(targetRoot, capture.context)

      await assertFileReplacementResult(path.join(targetRoot, prefix, 'item'), sourceKind)
    })
  })

  it.each(FILE_REPLACEMENT_CASES)(
    'replaces a %s source onto a %s target idempotently on repeated replay',
    async (sourceKind, targetKind) => {
      await withTempRepo(async (repo) => {
        const { capture, prefix, targetRoot } = await setupFileReplacementFixture({
          location,
          repo,
          sourceKind,
          targetKind,
        })

        await replayCopyHook(targetRoot, capture.context)
        await replayCopyHook(targetRoot, capture.context)

        await assertFileReplacementResult(path.join(targetRoot, prefix, 'item'), sourceKind)
      })
    },
  )

  it.each(['file', 'symlink'] as const)(
    'leaves target symlink referent untouched when overwriting a target symlink with a %s source',
    async (sourceKind) => {
      await withTempRepo(async (repo) => {
        const { capture, prefix, targetRoot } = await setupFileReplacementFixture({
          location,
          repo,
          sourceKind,
          targetKind: 'symlink',
        })

        await replayCopyHook(targetRoot, capture.context)

        await expect(readTextFile(path.join(targetRoot, prefix, 'old.txt'))).resolves.toBe('stale\n')
      })
    },
  )

  it('replaces existing files with dangling symlinks on repeated replay', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const prefix = location === 'nested' ? 'bundle' : ''
      const targetRoot = path.join(rootPath, 'target')

      await fs.mkdir(path.join(repoPath, 'bundle'), { recursive: true })
      await fs.symlink('missing', path.join(repoPath, prefix, 'item'))
      await writeTextFile(path.join(targetRoot, prefix, 'item'), 'stale\n')

      await addConfigValue('copy.include', location === 'nested' ? 'bundle' : 'item', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetRoot, capture.context)
      await replayCopyHook(targetRoot, capture.context)

      await expect(fs.readlink(path.join(targetRoot, prefix, 'item'))).resolves.toBe('missing')
    })
  })
})

describe.each(['top-level', 'nested'] as const)('copy hook %s directory merging', (location) => {
  it.each(DIRECTORY_MERGE_CASES)('merges a %s source into a %s target', async (sourceKind, targetKind) => {
    await withTempRepo(async (repo) => {
      const { capture, targetDir, targetEntry, targetRoot } = await setupDirectoryMergeFixture({
        location,
        repo,
        sourceKind,
        targetKind,
      })

      await replayCopyHook(targetRoot, capture.context)

      await assertDirectoryMergeResult(targetEntry, targetDir)
    })
  })

  it.each(DIRECTORY_MERGE_CASES)(
    'merges a %s source into a %s target idempotently on repeated replay',
    async (sourceKind, targetKind) => {
      await withTempRepo(async (repo) => {
        const { capture, targetDir, targetEntry, targetRoot } = await setupDirectoryMergeFixture({
          location,
          repo,
          sourceKind,
          targetKind,
        })

        await replayCopyHook(targetRoot, capture.context)
        await replayCopyHook(targetRoot, capture.context)

        await assertDirectoryMergeResult(targetEntry, targetDir)
      })
    },
  )

  it.each(['directory', 'symlink'] as const)(
    'preserves a target directory symlink when merging a %s source',
    async (sourceKind) => {
      await withTempRepo(async (repo) => {
        const { capture, targetDir, targetEntry, targetRoot } = await setupDirectoryMergeFixture({
          location,
          repo,
          sourceKind,
          targetKind: 'symlink',
        })

        await replayCopyHook(targetRoot, capture.context)

        await expect(fs.readlink(targetEntry)).resolves.toBe(targetDir)
      })
    },
  )

  it.each(['directory', 'symlink'] as const)(
    'does not copy target-only files back into a %s source directory',
    async (sourceKind) => {
      await withTempRepo(async (repo) => {
        const { capture, sourceDir, targetRoot } = await setupDirectoryMergeFixture({
          location,
          repo,
          sourceKind,
          targetKind: 'directory',
        })

        await replayCopyHook(targetRoot, capture.context)

        await expect(pathExists(path.join(sourceDir, 'inner', 'kept.txt'))).resolves.toBe(false)
      })
    },
  )

  it.each(DIRECTORY_MERGE_CASES)(
    'counts only copied entries when merging a %s source into a %s target',
    async (sourceKind, targetKind) => {
      await withTempRepo(async (repo) => {
        const { capture, targetRoot } = await setupDirectoryMergeFixture({
          location,
          repo,
          sourceKind,
          targetKind,
        })

        await replayCopyHook(targetRoot, capture.context)

        expect(capture.stdout).toBe(`Copying files\nCopied 2 files to ${targetRoot}\n`)
      })
    },
  )
})

describe('copy files hook symlink completion summary counts', () => {
  it('counts a copied file symlink in the completion summary', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      await fs.symlink('notes.local', path.join(repoPath, 'notes-link'))
      await fs.mkdir(targetRoot, { recursive: true })
      await addConfigValue('copy.include', 'notes-link', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetRoot, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${targetRoot}\n`)
    })
  })

  it('counts a copied dangling symlink in the completion summary', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetRoot = path.join(rootPath, 'target')
      await fs.symlink('missing-target', path.join(repoPath, 'dangling-link'))
      await fs.mkdir(targetRoot, { recursive: true })
      await addConfigValue('copy.include', 'dangling-link', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetRoot, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${targetRoot}\n`)
    })
  })

  it('counts a verbatim-copied directory symlink without counting files behind its referent', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetRoot = path.join(rootPath, 'target')
      const sourceDataDir = path.join(repoPath, 'source-data')
      await writeTextFile(path.join(sourceDataDir, 'a.txt'), 'a\n')
      await writeTextFile(path.join(sourceDataDir, 'b.txt'), 'b\n')
      await fs.symlink(sourceDataDir, path.join(repoPath, 'linked-dir'))
      await fs.mkdir(targetRoot, { recursive: true })
      await addConfigValue('copy.include', 'linked-dir', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetRoot, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${targetRoot}\n`)
    })
  })

  it.each(FILE_REPLACEMENT_CASES)(
    'counts overwritten %s source onto %s target entries in the completion summary',
    async (sourceKind, targetKind) => {
      await withTempRepo(async (repo) => {
        const { capture, targetRoot } = await setupFileReplacementFixture({
          location: 'top-level',
          repo,
          sourceKind,
          targetKind,
        })

        await replayCopyHook(targetRoot, capture.context)

        expect(capture.stdout).toBe(`Copying files\nCopied 2 files to ${targetRoot}\n`)
      })
    },
  )

  it('counts regular files and symlinks inside a merged directory symlink without counting the traversed symlink', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const sourceDataDir = path.join(repoPath, 'source-data')
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(sourceDataDir, 'note.txt'), 'note\n')
      await fs.symlink('note.txt', path.join(sourceDataDir, 'note-link'))
      await fs.symlink(sourceDataDir, path.join(repoPath, 'tree'))
      await writeTextFile(path.join(targetRoot, 'tree', 'kept.txt'), 'kept\n')
      await addConfigValue('copy.include', 'tree', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetRoot, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 2 files to ${targetRoot}\n`)
    })
  })
})

async function setupFileReplacementFixture({ location, repo, sourceKind, targetKind }: FileReplacementFixtureOptions) {
  const { repoPath, rootPath } = repo
  const prefix = location === 'nested' ? 'bundle' : ''
  const targetRoot = path.join(rootPath, 'target')

  await fs.mkdir(path.join(repoPath, 'bundle'), { recursive: true })
  await writeTextFile(path.join(repoPath, prefix, 'notes.local'), 'local\n')
  await createFileOrSymlink(path.join(repoPath, prefix, 'item'), sourceKind, 'notes.local', 'local\n')

  await fs.mkdir(path.join(targetRoot, 'bundle'), { recursive: true })
  await writeTextFile(path.join(targetRoot, prefix, 'old.txt'), 'stale\n')
  await createFileOrSymlink(path.join(targetRoot, prefix, 'item'), targetKind, 'old.txt', 'stale\n')

  await configureCopyIncludes(repoPath, location === 'nested' ? ['bundle'] : ['notes.local', 'item'])

  return {
    capture: createOutputCapture(repoPath),
    prefix,
    targetRoot,
  }
}

async function setupDirectoryMergeFixture({ location, repo, sourceKind, targetKind }: DirectoryMergeFixtureOptions) {
  const { repoPath, rootPath } = repo
  const entry = location === 'nested' ? path.join('bundle', 'tree') : 'tree'
  const sourceDir = sourceKind === 'symlink' ? path.join(repoPath, 'source-data') : path.join(repoPath, entry)
  const targetRoot = path.join(rootPath, 'target')
  const targetEntry = path.join(targetRoot, entry)
  const targetDir = targetKind === 'symlink' ? path.join(rootPath, 'existing') : targetEntry

  await fs.mkdir(path.join(repoPath, 'bundle'), { recursive: true })
  await writeTextFile(path.join(sourceDir, 'inner', 'replaced.txt'), 'local\n')
  await writeTextFile(path.join(sourceDir, 'inner', 'added.txt'), 'added\n')

  if (sourceKind === 'symlink') {
    await fs.symlink(sourceDir, path.join(repoPath, entry))
  }

  await fs.mkdir(path.join(targetRoot, 'bundle'), { recursive: true })
  await writeTextFile(path.join(targetDir, 'inner', 'replaced.txt'), 'stale\n')
  await writeTextFile(path.join(targetDir, 'inner', 'kept.txt'), 'kept\n')

  if (targetKind === 'symlink') {
    await fs.symlink(targetDir, targetEntry)
  }

  await addConfigValue('copy.include', location === 'nested' ? 'bundle' : 'tree', repoPath)

  return {
    capture: createOutputCapture(repoPath),
    sourceDir,
    targetDir,
    targetEntry,
    targetRoot,
  }
}

async function assertFileReplacementResult(targetItem: string, sourceKind: FileOrSymlinkKind) {
  await assertSymlinkState(targetItem, sourceKind === 'symlink', 'notes.local')
  await expect(readTextFile(targetItem)).resolves.toBe('local\n')
}

async function assertDirectoryMergeResult(targetEntry: string, targetDir: string) {
  await expect(readTextFile(path.join(targetEntry, 'inner', 'replaced.txt'))).resolves.toBe('local\n')
  await expect(readTextFile(path.join(targetDir, 'inner', 'added.txt'))).resolves.toBe('added\n')
  await expect(readTextFile(path.join(targetDir, 'inner', 'kept.txt'))).resolves.toBe('kept\n')
}

async function createFileOrSymlink(filePath: string, kind: FileOrSymlinkKind, linkTarget: string, content: string) {
  if (kind === 'symlink') {
    await fs.symlink(linkTarget, filePath)
    return
  }

  await writeTextFile(filePath, content)
}

async function configureCopyIncludes(repoPath: string, patterns: string[]) {
  for (const pattern of patterns) {
    await addConfigValue('copy.include', pattern, repoPath)
  }
}

async function assertSymlinkState(targetPath: string, isSymlink: boolean, linkTarget: string) {
  if (isSymlink) {
    await expect(fs.readlink(targetPath)).resolves.toBe(linkTarget)
    return
  }

  expect((await fs.lstat(targetPath)).isSymbolicLink()).toBe(false)
}
