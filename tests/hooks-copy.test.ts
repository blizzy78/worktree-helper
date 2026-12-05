import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { replayCopyHook } from '../src/hooks.js'
import { createOutputCapture, pathExists, readTextFile, type TempRepo, withTempRepo, writeTextFile } from './helpers.js'

type ReplacementEntryKind = 'directory' | 'directory symlink' | 'file' | 'file symlink'

const REPLACEMENT_PAIRS: [ReplacementEntryKind, ReplacementEntryKind][] = [
  ['file', 'file'],
  ['file', 'directory'],
  ['file', 'file symlink'],
  ['file', 'directory symlink'],
  ['directory', 'file'],
  ['directory', 'directory'],
  ['directory', 'file symlink'],
  ['directory', 'directory symlink'],
  ['file symlink', 'file'],
  ['file symlink', 'directory'],
  ['file symlink', 'file symlink'],
  ['file symlink', 'directory symlink'],
  ['directory symlink', 'file'],
  ['directory symlink', 'directory'],
  ['directory symlink', 'file symlink'],
  ['directory symlink', 'directory symlink'],
]

describe('copy files hook delete-target-first replacement', () => {
  it.each(REPLACEMENT_PAIRS)('replaces a %s source onto a %s target', async (sourceKind, targetKind) => {
    await withTempRepo(async (repo) => {
      const { capture, targetRoot } = await setupReplacementFixture(repo, sourceKind, targetKind)

      await replayCopyHook(repo.workspace, targetRoot, capture.output)

      await assertReplacementResult(path.join(targetRoot, 'item'), sourceKind)
    })
  })

  it.each(REPLACEMENT_PAIRS)(
    'replaces a %s source onto a %s target idempotently on repeated replay',
    async (sourceKind, targetKind) => {
      await withTempRepo(async (repo) => {
        const { capture, targetRoot } = await setupReplacementFixture(repo, sourceKind, targetKind)

        await replayCopyHook(repo.workspace, targetRoot, capture.output)
        await replayCopyHook(repo.workspace, targetRoot, capture.output)

        await assertReplacementResult(path.join(targetRoot, 'item'), sourceKind)
      })
    },
  )

  it('removes target-only files when replacing a matched directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'bundle', 'fresh.txt'), 'fresh\n')
      await writeTextFile(path.join(targetRoot, 'bundle', 'stale.txt'), 'stale\n')
      await writeTextFile(path.join(targetRoot, 'bundle', 'nested', 'old.txt'), 'old\n')
      await addConfigValue(workspace, 'copy.include', 'bundle')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(readTextFile(path.join(targetRoot, 'bundle', 'fresh.txt'))).resolves.toBe('fresh\n')
      await expect(pathExists(path.join(targetRoot, 'bundle', 'stale.txt'))).resolves.toBe(false)
      await expect(pathExists(path.join(targetRoot, 'bundle', 'nested', 'old.txt'))).resolves.toBe(false)
    })
  })

  it('leaves target symlink referent untouched when replacing a target symlink', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      const externalDir = path.join(rootPath, 'external-target')
      await writeTextFile(path.join(repoPath, 'tree', 'fresh.txt'), 'fresh\n')
      await writeTextFile(path.join(externalDir, 'kept.txt'), 'kept\n')
      await fs.mkdir(targetRoot, { recursive: true })
      await fs.symlink(externalDir, path.join(targetRoot, 'tree'))
      await addConfigValue(workspace, 'copy.include', 'tree')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(readTextFile(path.join(externalDir, 'kept.txt'))).resolves.toBe('kept\n')
      await expect(pathExists(path.join(externalDir, 'fresh.txt'))).resolves.toBe(false)
    })
  })

  it('replaces a target directory symlink pointing to the source directory without mutating the source', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'tree', 'kept.txt'), 'source\n')
      await fs.mkdir(targetRoot, { recursive: true })
      await fs.symlink(path.join(repoPath, 'tree'), path.join(targetRoot, 'tree'))
      await addConfigValue(workspace, 'copy.include', 'tree')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      const targetTree = path.join(targetRoot, 'tree')
      expect((await fs.lstat(targetTree)).isSymbolicLink()).toBe(false)
      await expect(readTextFile(path.join(targetTree, 'kept.txt'))).resolves.toBe('source\n')
      await expect(readTextFile(path.join(repoPath, 'tree', 'kept.txt'))).resolves.toBe('source\n')
    })
  })
})

describe('copy files hook verbatim symlink behavior', () => {
  it('replaces a directory symlink verbatim on replay without mutating its shared target', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const sharedCache = path.join(rootPath, 'shared-cache')
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(sharedCache, 'cached.txt'), 'shared\n')
      await fs.symlink(sharedCache, path.join(repoPath, 'cache-link'))
      await fs.mkdir(targetRoot, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'cache-link')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)
      await replayCopyHook(workspace, targetRoot, capture.output)

      const targetLink = path.join(targetRoot, 'cache-link')
      expect((await fs.lstat(targetLink)).isSymbolicLink()).toBe(true)
      await expect(fs.readlink(targetLink)).resolves.toBe(sharedCache)
      await expect(readTextFile(path.join(sharedCache, 'cached.txt'))).resolves.toBe('shared\n')
    })
  })

  it('counts a directory symlink as a single file on first run and replay', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const sharedCache = path.join(rootPath, 'shared-cache')
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(sharedCache, 'a.txt'), 'a\n')
      await writeTextFile(path.join(sharedCache, 'b.txt'), 'b\n')
      await fs.symlink(sharedCache, path.join(repoPath, 'cache-link'))
      await fs.mkdir(targetRoot, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'cache-link')
      const firstCapture = createOutputCapture()
      const secondCapture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, firstCapture.output)
      await replayCopyHook(workspace, targetRoot, secondCapture.output)

      expect(firstCapture.stdout).toBe(`Copying files\nCopied 1 file to ${targetRoot}\n`)
      expect(secondCapture.stdout).toBe(`Copying files\nCopied 1 file to ${targetRoot}\n`)
    })
  })

  it('copies a dangling symlink verbatim on first run and replay over existing entries', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await fs.symlink('missing-target', path.join(repoPath, 'dangling'))
      await writeTextFile(path.join(targetRoot, 'dangling', 'stale.txt'), 'stale\n')
      await addConfigValue(workspace, 'copy.include', 'dangling')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)
      await replayCopyHook(workspace, targetRoot, capture.output)

      const targetLink = path.join(targetRoot, 'dangling')
      expect((await fs.lstat(targetLink)).isSymbolicLink()).toBe(true)
      await expect(fs.readlink(targetLink)).resolves.toBe('missing-target')
    })
  })

  it('copies a cyclic symlink verbatim on first run and replay without hanging', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'tree', 'kept.txt'), 'source\n')
      await fs.symlink('.', path.join(repoPath, 'tree', 'loop'))
      await writeTextFile(path.join(targetRoot, 'tree', 'stale.txt'), 'stale\n')
      await fs.symlink('.', path.join(targetRoot, 'tree', 'loop'))
      await addConfigValue(workspace, 'copy.include', 'tree')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)
      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(fs.readlink(path.join(targetRoot, 'tree', 'loop'))).resolves.toBe('.')
      await expect(readTextFile(path.join(targetRoot, 'tree', 'kept.txt'))).resolves.toBe('source\n')
      await expect(pathExists(path.join(targetRoot, 'tree', 'stale.txt'))).resolves.toBe(false)
    })
  }, 2000)

  it('copies relative symlinks literally across different target directory depths', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'nested', 'deep', 'target')
      await fs.symlink('../shared-data', path.join(repoPath, 'shared-link'))
      await fs.mkdir(targetRoot, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'shared-link')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(fs.readlink(path.join(targetRoot, 'shared-link'))).resolves.toBe('../shared-data')
    })
  })
})

describe('copy files hook symlink completion summary counts', () => {
  it('counts regular files and verbatim symlinks in the completion summary', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'tree', 'note.txt'), 'note\n')
      await fs.symlink('note.txt', path.join(repoPath, 'tree', 'note-link'))
      await fs.symlink('missing', path.join(repoPath, 'dangling-link'))
      await fs.mkdir(targetRoot, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'tree')
      await addConfigValue(workspace, 'copy.include', 'dangling-link')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      expect(capture.stdout).toBe(`Copying files\nCopied 3 files to ${targetRoot}\n`)
    })
  })
})

async function setupReplacementFixture(
  { repoPath, rootPath, workspace }: TempRepo,
  sourceKind: ReplacementEntryKind,
  targetKind: ReplacementEntryKind,
) {
  const targetRoot = path.join(rootPath, 'target')

  await createReplacementEntry(repoPath, 'source', sourceKind)
  await createReplacementEntry(targetRoot, 'target', targetKind)
  await addConfigValue(workspace, 'copy.include', 'item')

  return {
    capture: createOutputCapture(),
    targetRoot,
  }
}

async function createReplacementEntry(rootDir: string, label: string, kind: ReplacementEntryKind) {
  const dirTarget = `${label}-directory`
  const fileTarget = `${label}-file`

  await writeTextFile(path.join(rootDir, dirTarget, 'kept.txt'), `${label}\n`)
  await writeTextFile(path.join(rootDir, fileTarget), `${label}\n`)

  if (kind === 'directory symlink') {
    await fs.symlink(dirTarget, path.join(rootDir, 'item'))
    return
  }

  if (kind === 'file symlink') {
    await fs.symlink(fileTarget, path.join(rootDir, 'item'))
    return
  }

  if (kind === 'directory') {
    await writeTextFile(path.join(rootDir, 'item', 'kept.txt'), `${label}\n`)
    return
  }

  await writeTextFile(path.join(rootDir, 'item'), `${label}\n`)
}

async function assertReplacementResult(targetItem: string, sourceKind: ReplacementEntryKind) {
  const stats = await fs.lstat(targetItem)

  if (sourceKind === 'file symlink') {
    expect(stats.isSymbolicLink()).toBe(true)
    await expect(fs.readlink(targetItem)).resolves.toBe('source-file')
    return
  }

  if (sourceKind === 'directory symlink') {
    expect(stats.isSymbolicLink()).toBe(true)
    await expect(fs.readlink(targetItem)).resolves.toBe('source-directory')
    return
  }

  if (sourceKind === 'directory') {
    expect(stats.isDirectory()).toBe(true)
    await expect(readTextFile(path.join(targetItem, 'kept.txt'))).resolves.toBe('source\n')
    return
  }

  expect(stats.isFile()).toBe(true)
  await expect(readTextFile(targetItem)).resolves.toBe('source\n')
}
