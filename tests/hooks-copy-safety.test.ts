import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
import { replayCopyHook } from '../src/hooks.js'
import { createOutputCapture, readTextFile, type TempRepo, withTempRepo, writeTextFile } from './helpers.js'

type ConflictEntryKind = 'directory' | 'directory symlink' | 'file' | 'file symlink'

const CONFLICT_CASES: [ConflictEntryKind, ConflictEntryKind][] = [
  ['directory symlink', 'file'],
  ['file', 'directory symlink'],
  ['file symlink', 'directory'],
  ['directory', 'file symlink'],
]

describe('copy hook file and directory conflicts', () => {
  it.each(CONFLICT_CASES)('rejects a %s source over a %s target', async (sourceKind, targetKind) => {
    await withTempRepo(async (repo) => {
      const { capture, targetRoot } = await setupConflictFixture(repo, sourceKind, targetKind)

      await expectUserError(replayCopyHook(targetRoot, capture.context), 'cannot overwrite')
    })
  })

  it.each(CONFLICT_CASES)(
    'preserves the source entry when rejecting a %s source over a %s target',
    async (sourceKind, targetKind) => {
      await withTempRepo(async (repo) => {
        const { capture, sourceCheck, targetRoot } = await setupConflictFixture(repo, sourceKind, targetKind)

        await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow(UserError)

        await expect(readTextFile(sourceCheck)).resolves.toBe('source\n')
      })
    },
  )

  it.each(CONFLICT_CASES)(
    'preserves the target entry when rejecting a %s source over a %s target',
    async (sourceKind, targetKind) => {
      await withTempRepo(async (repo) => {
        const { capture, targetCheck, targetRoot } = await setupConflictFixture(repo, sourceKind, targetKind)

        await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow(UserError)

        await expect(readTextFile(targetCheck)).resolves.toBe('target\n')
      })
    },
  )
})

describe('copy hook self-copy safety', () => {
  it('rejects copying a file symlink onto itself', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const capture = await setupSelfFileSymlinkFixture(repoPath)

      await expect(replayCopyHook('.', capture.context)).rejects.toThrow('src and dest cannot be the same')
    })
  })

  it('preserves a file symlink when copying onto itself fails', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const capture = await setupSelfFileSymlinkFixture(repoPath)

      await expect(replayCopyHook('.', capture.context)).rejects.toThrow()

      await expect(fs.readlink(path.join(repoPath, 'item'))).resolves.toBe('notes.local')
      await expect(readTextFile(path.join(repoPath, 'item'))).resolves.toBe('source\n')
    })
  })

  it('rejects merging a directory through an alias of itself', async () => {
    await withTempRepo(async (repo) => {
      const { capture, targetRoot } = await setupSelfDirectoryAliasFixture(repo)

      await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow('src and dest cannot be the same')
    })
  })

  it('preserves a directory alias when merging onto itself fails', async () => {
    await withTempRepo(async (repo) => {
      const { capture, targetRoot } = await setupSelfDirectoryAliasFixture(repo)

      await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow()

      await expect(fs.readlink(path.join(targetRoot, 'tree'))).resolves.toBe(path.join(repo.repoPath, 'tree'))
      await expect(readTextFile(path.join(repo.repoPath, 'tree', 'kept.txt'))).resolves.toBe('source\n')
    })
  })
})

describe('copy hook symlink referent and cycle safety', () => {
  it.each(['direct', 'indirect'] as const)(
    'rejects overwriting a source symlink referent through %s linking',
    async (kind) => {
      await withTempRepo(async (repo) => {
        const { capture, targetRoot } = await setupSymlinkReferentOverwriteFixture(repo, kind)

        await expectUserError(replayCopyHook(targetRoot, capture.context), 'cannot overwrite source symlink target')
      })
    },
  )

  it.each(['direct', 'indirect'] as const)(
    'preserves the source symlink referent when %s overwrite fails',
    async (kind) => {
      await withTempRepo(async (repo) => {
        const { capture, targetItem, targetRoot } = await setupSymlinkReferentOverwriteFixture(repo, kind)

        await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow(UserError)

        expect((await fs.lstat(targetItem)).isSymbolicLink()).toBe(false)
        await expect(readTextFile(targetItem)).resolves.toBe('source\n')
      })
    },
  )

  it('rejects cyclic directory merges without hanging', async () => {
    await withTempRepo(async (repo) => {
      const { capture, targetRoot } = await setupCyclicDirectoryFixture(repo)

      await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow(
        'cannot merge cyclic directory symlinks',
      )
    })
  }, 2000)

  it('preserves source cyclic directory entries when merge fails', async () => {
    await withTempRepo(async (repo) => {
      const { capture, targetRoot } = await setupCyclicDirectoryFixture(repo)

      await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow(UserError)

      await expect(fs.readlink(path.join(repo.repoPath, 'tree', 'loop'))).resolves.toBe('.')
      await expect(readTextFile(path.join(repo.repoPath, 'tree', 'kept.txt'))).resolves.toBe('source\n')
    })
  }, 2000)

  it('preserves target cyclic directory entries when merge fails', async () => {
    await withTempRepo(async (repo) => {
      const { capture, targetRoot } = await setupCyclicDirectoryFixture(repo)

      await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow(UserError)

      await expect(fs.readlink(path.join(targetRoot, 'tree', 'loop'))).resolves.toBe('.')
      await expect(readTextFile(path.join(targetRoot, 'tree', 'target.txt'))).resolves.toBe('target\n')
    })
  }, 2000)

  it('omits the completion summary when copying fails on a type conflict partway through', async () => {
    await withTempRepo(async (repo) => {
      await writeTextFile(path.join(repo.repoPath, 'a-before.txt'), 'before\n')
      await addConfigValue('copy.include', 'a-before.txt', repo.repoPath)
      const { capture, targetRoot } = await setupConflictFixture(repo, 'file', 'directory symlink')

      await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow(UserError)

      expect(capture.stdout).toBe('Copying files\n')
    })
  })

  it('omits the completion summary when copying fails on a source symlink referent overwrite', async () => {
    await withTempRepo(async (repo) => {
      const { capture, targetRoot } = await setupSymlinkReferentOverwriteFixture(repo, 'direct')

      await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow(UserError)

      expect(capture.stdout).toBe('Copying files\n')
    })
  })

  it('omits the completion summary when copying fails on a cyclic directory merge', async () => {
    await withTempRepo(async (repo) => {
      const { capture, targetRoot } = await setupCyclicDirectoryFixture(repo)

      await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow(UserError)

      expect(capture.stdout).toBe('Copying files\n')
    })
  }, 2000)
})

async function setupConflictFixture(repo: TempRepo, sourceKind: ConflictEntryKind, targetKind: ConflictEntryKind) {
  const { repoPath, rootPath } = repo
  const targetRoot = path.join(rootPath, 'target')

  await createConflictEntry(repoPath, 'source', sourceKind)
  await createConflictEntry(targetRoot, 'target', targetKind)
  await addConfigValue('copy.include', 'item', repoPath)

  const sourceCheck = sourceKind.startsWith('directory')
    ? path.join(repoPath, 'item', 'kept.txt')
    : path.join(repoPath, 'item')
  const targetCheck = targetKind.startsWith('directory')
    ? path.join(targetRoot, 'item', 'kept.txt')
    : path.join(targetRoot, 'item')

  return {
    capture: createOutputCapture(repoPath),
    sourceCheck,
    targetCheck,
    targetRoot,
  }
}

async function setupSelfFileSymlinkFixture(repoPath: string) {
  await writeTextFile(path.join(repoPath, 'notes.local'), 'source\n')
  await fs.symlink('notes.local', path.join(repoPath, 'item'))
  await addConfigValue('copy.include', 'item', repoPath)

  return createOutputCapture(repoPath)
}

async function setupSelfDirectoryAliasFixture({ repoPath, rootPath }: TempRepo) {
  const targetRoot = path.join(rootPath, 'target')
  await writeTextFile(path.join(repoPath, 'tree', 'kept.txt'), 'source\n')
  await fs.mkdir(targetRoot, { recursive: true })
  await fs.symlink(path.join(repoPath, 'tree'), path.join(targetRoot, 'tree'))
  await addConfigValue('copy.include', 'tree', repoPath)

  return {
    capture: createOutputCapture(repoPath),
    targetRoot,
  }
}

async function setupSymlinkReferentOverwriteFixture({ repoPath, rootPath }: TempRepo, kind: 'direct' | 'indirect') {
  const targetRoot = path.join(rootPath, 'target')
  const targetItem = path.join(targetRoot, 'item')
  await writeTextFile(targetItem, 'source\n')

  if (kind === 'indirect') {
    await fs.symlink(targetItem, path.join(repoPath, 'referent'))
    await fs.symlink('referent', path.join(repoPath, 'item'))
  } else {
    await fs.symlink(targetItem, path.join(repoPath, 'item'))
  }

  await addConfigValue('copy.include', 'item', repoPath)

  return {
    capture: createOutputCapture(repoPath),
    targetItem,
    targetRoot,
  }
}

async function setupCyclicDirectoryFixture({ repoPath, rootPath }: TempRepo) {
  const targetRoot = path.join(rootPath, 'target')
  await writeTextFile(path.join(repoPath, 'tree', 'kept.txt'), 'source\n')
  await fs.symlink('.', path.join(repoPath, 'tree', 'loop'))
  await writeTextFile(path.join(targetRoot, 'tree', 'target.txt'), 'target\n')
  await fs.symlink('.', path.join(targetRoot, 'tree', 'loop'))
  await addConfigValue('copy.include', 'tree', repoPath)

  return {
    capture: createOutputCapture(repoPath),
    targetRoot,
  }
}

async function createConflictEntry(rootDir: string, label: string, kind: ConflictEntryKind) {
  const dirName = `${label}-directory`
  const fileName = `${label}-file`

  await writeTextFile(path.join(rootDir, dirName, 'kept.txt'), `${label}\n`)
  await writeTextFile(path.join(rootDir, fileName), `${label}\n`)

  if (kind === 'directory symlink') {
    await fs.symlink(dirName, path.join(rootDir, 'item'))
    return
  }

  if (kind === 'file symlink') {
    await fs.symlink(fileName, path.join(rootDir, 'item'))
    return
  }

  if (kind === 'directory') {
    await writeTextFile(path.join(rootDir, 'item', 'kept.txt'), `${label}\n`)
    return
  }

  await writeTextFile(path.join(rootDir, 'item'), `${label}\n`)
}

async function expectUserError(promise: Promise<unknown>, expectedMessage: string) {
  let caught: unknown

  try {
    await promise
  } catch (error) {
    caught = error
  }

  expect(caught).toBeInstanceOf(UserError)
  expect((caught as UserError).message).toContain(expectedMessage)
}
