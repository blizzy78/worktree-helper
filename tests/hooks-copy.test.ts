import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
import { replayCopyHook } from '../src/hooks.js'
import { createOutputCapture, pathExists, readTextFile, withTempRepo, writeTextFile } from './helpers.js'

type ConflictEntryKind = 'directory' | 'directory symlink' | 'file' | 'file symlink'

describe.each(['top-level', 'nested'] as const)('copy hook %s file replacement', (location) => {
  it.each([
    ['symlink', 'file'],
    ['file', 'symlink'],
    ['symlink', 'symlink'],
  ] as const)('overwrites a %s source onto a %s target', async (sourceKind, targetKind) => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const prefix = location === 'nested' ? 'bundle' : ''
      const targetRoot = path.join(rootPath, 'target')

      await fs.mkdir(path.join(repoPath, 'bundle'), { recursive: true })
      await writeTextFile(path.join(repoPath, prefix, 'notes.local'), 'local\n')
      await createFileOrSymlink(path.join(repoPath, prefix, 'item'), sourceKind, 'notes.local', 'local\n')

      await fs.mkdir(path.join(targetRoot, 'bundle'), { recursive: true })
      await writeTextFile(path.join(targetRoot, prefix, 'old.txt'), 'stale\n')
      await createFileOrSymlink(path.join(targetRoot, prefix, 'item'), targetKind, 'old.txt', 'stale\n')

      await configureCopyIncludes(repoPath, location === 'nested' ? ['bundle'] : ['notes.local', 'item'])
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetRoot, capture.context)
      await replayCopyHook(targetRoot, capture.context)

      const targetItem = path.join(targetRoot, prefix, 'item')
      await assertFileOrSymlinkTarget(targetItem, sourceKind, 'notes.local')
      await expect(readTextFile(targetItem)).resolves.toBe('local\n')
      await expect(readTextFile(path.join(targetRoot, prefix, 'old.txt'))).resolves.toBe('stale\n')
      await expect(readTextFile(path.join(repoPath, prefix, 'notes.local'))).resolves.toBe('local\n')
      expect(capture.stderr).toBe('')
    })
  })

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
      await expect(fs.readlink(path.join(repoPath, prefix, 'item'))).resolves.toBe('missing')
      expect(capture.stderr).toBe('')
    })
  })
})

describe.each(['top-level', 'nested'] as const)('copy hook %s directory merging', (location) => {
  it.each([
    ['directory', 'directory'],
    ['symlink', 'directory'],
    ['directory', 'symlink'],
    ['symlink', 'symlink'],
  ] as const)('merges a %s source into a %s target', async (sourceKind, targetKind) => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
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
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetRoot, capture.context)
      await replayCopyHook(targetRoot, capture.context)

      await expect(readTextFile(path.join(targetEntry, 'inner', 'replaced.txt'))).resolves.toBe('local\n')
      await expect(readTextFile(path.join(targetDir, 'inner', 'added.txt'))).resolves.toBe('added\n')
      await expect(readTextFile(path.join(targetDir, 'inner', 'kept.txt'))).resolves.toBe('kept\n')
      await assertDirectoryLinkState(targetEntry, targetKind, targetDir)

      if (sourceKind === 'symlink') {
        await expect(fs.readlink(path.join(repoPath, entry))).resolves.toBe(sourceDir)
      }

      await expect(pathExists(path.join(sourceDir, 'inner', 'kept.txt'))).resolves.toBe(false)
      expect(capture.stderr).toBe('')
    })
  })
})

describe('copy hook file and directory conflicts', () => {
  it.each([
    ['directory symlink', 'file'],
    ['file', 'directory symlink'],
    ['file symlink', 'directory'],
    ['directory', 'file symlink'],
  ] as [ConflictEntryKind, ConflictEntryKind][])(
    'rejects a %s source over a %s target without removing either',
    async (sourceKind, targetKind) => {
      await withTempRepo(async ({ repoPath, rootPath }) => {
        const targetRoot = path.join(rootPath, 'target')

        await createConflictEntry(repoPath, 'source', sourceKind)
        await createConflictEntry(targetRoot, 'target', targetKind)
        await addConfigValue('copy.include', 'item', repoPath)
        const capture = createOutputCapture(repoPath)

        await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow(UserError)
        await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow('cannot overwrite')

        const sourceCheck = sourceKind.startsWith('directory')
          ? path.join(repoPath, 'item', 'kept.txt')
          : path.join(repoPath, 'item')
        const targetCheck = targetKind.startsWith('directory')
          ? path.join(targetRoot, 'item', 'kept.txt')
          : path.join(targetRoot, 'item')

        await expect(readTextFile(sourceCheck)).resolves.toBe('source\n')
        await expect(readTextFile(targetCheck)).resolves.toBe('target\n')
      })
    },
  )
})

describe('copy hook source safety', () => {
  it('rejects copying a file symlink onto itself without deleting it', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'source\n')
      await fs.symlink('notes.local', path.join(repoPath, 'item'))
      await addConfigValue('copy.include', 'item', repoPath)
      const capture = createOutputCapture(repoPath)

      await expect(replayCopyHook('.', capture.context)).rejects.toThrow('src and dest cannot be the same')

      await expect(fs.readlink(path.join(repoPath, 'item'))).resolves.toBe('notes.local')
      await expect(readTextFile(path.join(repoPath, 'item'))).resolves.toBe('source\n')
    })
  })

  it('rejects merging a directory through an alias of itself', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'tree', 'kept.txt'), 'source\n')
      await fs.mkdir(targetRoot, { recursive: true })
      await fs.symlink(path.join(repoPath, 'tree'), path.join(targetRoot, 'tree'))
      await addConfigValue('copy.include', 'tree', repoPath)
      const capture = createOutputCapture(repoPath)

      await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow('src and dest cannot be the same')

      await expect(fs.readlink(path.join(targetRoot, 'tree'))).resolves.toBe(path.join(repoPath, 'tree'))
      await expect(readTextFile(path.join(repoPath, 'tree', 'kept.txt'))).resolves.toBe('source\n')
    })
  })

  it.each(['direct', 'indirect'] as const)(
    'rejects overwriting a source symlink referent through %s linking',
    async (kind) => {
      await withTempRepo(async ({ repoPath, rootPath }) => {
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
        const capture = createOutputCapture(repoPath)

        await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow(UserError)
        await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow(
          'cannot overwrite source symlink target',
        )

        expect((await fs.lstat(targetItem)).isSymbolicLink()).toBe(false)
        await expect(readTextFile(targetItem)).resolves.toBe('source\n')
        await expect(readTextFile(path.join(repoPath, 'item'))).resolves.toBe('source\n')
      })
    },
  )

  it('rejects cyclic directory merges without hanging or removing links', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'tree', 'kept.txt'), 'source\n')
      await fs.symlink('.', path.join(repoPath, 'tree', 'loop'))
      await writeTextFile(path.join(targetRoot, 'tree', 'target.txt'), 'target\n')
      await fs.symlink('.', path.join(targetRoot, 'tree', 'loop'))
      await addConfigValue('copy.include', 'tree', repoPath)
      const capture = createOutputCapture(repoPath)

      await expect(replayCopyHook(targetRoot, capture.context)).rejects.toThrow(
        'cannot merge cyclic directory symlinks',
      )

      await expect(fs.readlink(path.join(repoPath, 'tree', 'loop'))).resolves.toBe('.')
      await expect(fs.readlink(path.join(targetRoot, 'tree', 'loop'))).resolves.toBe('.')
      await expect(readTextFile(path.join(repoPath, 'tree', 'kept.txt'))).resolves.toBe('source\n')
      await expect(readTextFile(path.join(targetRoot, 'tree', 'target.txt'))).resolves.toBe('target\n')
    })
  }, 2000)
})

async function createFileOrSymlink(filePath: string, kind: 'file' | 'symlink', linkTarget: string, content: string) {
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

async function assertFileOrSymlinkTarget(targetPath: string, sourceKind: 'file' | 'symlink', linkTarget: string) {
  if (sourceKind === 'symlink') {
    await expect(fs.readlink(targetPath)).resolves.toBe(linkTarget)
    return
  }

  expect((await fs.lstat(targetPath)).isSymbolicLink()).toBe(false)
}

async function assertDirectoryLinkState(targetPath: string, targetKind: 'directory' | 'symlink', linkTarget: string) {
  if (targetKind === 'symlink') {
    await expect(fs.readlink(targetPath)).resolves.toBe(linkTarget)
    return
  }

  expect((await fs.lstat(targetPath)).isSymbolicLink()).toBe(false)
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
