import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
import { replayCopyHook } from '../src/hooks.js'
import { createOutputCapture, readTextFile, withTempRepo, writeTextFile } from './helpers.js'

describe('copy files hook intermediate source symlink preservation', () => {
  it('recreates an intermediate source symlink when its target directory already exists in the target', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'real-dir', 'a.txt'), 'fresh\n')
      await fs.symlink('real-dir', path.join(repoPath, 'linked-dir'))
      await writeTextFile(path.join(targetRoot, 'real-dir', 'existing.txt'), 'kept\n')
      await addConfigValue(workspace, 'copy.include', 'linked-dir/a.txt')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      const targetLink = path.join(targetRoot, 'linked-dir')
      expect((await fs.lstat(targetLink)).isSymbolicLink()).toBe(true)
      await expect(fs.readlink(targetLink)).resolves.toBe('real-dir')
      await expect(readTextFile(path.join(targetRoot, 'real-dir', 'a.txt'))).resolves.toBe('fresh\n')
      await expect(readTextFile(path.join(targetRoot, 'real-dir', 'existing.txt'))).resolves.toBe('kept\n')
    })
  })

  it('copies non-symlink-crossing files before symlink-crossing entries regardless of order', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'z-real', 'first.txt'), 'first\n')
      await writeTextFile(path.join(repoPath, 'z-real', 'second.txt'), 'second\n')
      await fs.symlink('z-real', path.join(repoPath, 'a-linked'))
      await fs.mkdir(targetRoot, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'a-linked/first.txt')
      await addConfigValue(workspace, 'copy.include', 'z-real/second.txt')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(fs.readlink(path.join(targetRoot, 'a-linked'))).resolves.toBe('z-real')
      await expect(readTextFile(path.join(targetRoot, 'z-real', 'first.txt'))).resolves.toBe('first\n')
      await expect(readTextFile(path.join(targetRoot, 'z-real', 'second.txt'))).resolves.toBe('second\n')
    })
  })

  it('copies a co-included target directory before a symlink-crossing entry regardless of alphabetical order', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'z-real', 'a.txt'), 'a\n')
      await fs.symlink('z-real', path.join(repoPath, 'a-linked'))
      await fs.mkdir(targetRoot, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'a-linked/a.txt')
      await addConfigValue(workspace, 'copy.include', 'z-real')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(fs.readlink(path.join(targetRoot, 'a-linked'))).resolves.toBe('z-real')
      await expect(readTextFile(path.join(targetRoot, 'z-real', 'a.txt'))).resolves.toBe('a\n')
    })
  })

  it('copies both a matched directory symlink and a separately matched child path through it', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'real-dir', 'a.txt'), 'fresh\n')
      await fs.symlink('real-dir', path.join(repoPath, 'linked-dir'))
      await fs.mkdir(path.join(targetRoot, 'real-dir'), { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'linked-dir')
      await addConfigValue(workspace, 'copy.include', 'linked-dir/a.txt')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(fs.readlink(path.join(targetRoot, 'linked-dir'))).resolves.toBe('real-dir')
      await expect(readTextFile(path.join(targetRoot, 'real-dir', 'a.txt'))).resolves.toBe('fresh\n')
    })
  })

  it('copies a matched child behind a symlink inside an also-matched real directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'real-dir', 'a.txt'), 'fresh\n')
      await fs.mkdir(path.join(repoPath, 'bundle'), { recursive: true })
      await fs.symlink('../real-dir', path.join(repoPath, 'bundle', 'linked-dir'))
      await fs.mkdir(path.join(targetRoot, 'real-dir'), { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'bundle')
      await addConfigValue(workspace, 'copy.include', 'bundle/linked-dir/a.txt')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(fs.readlink(path.join(targetRoot, 'bundle', 'linked-dir'))).resolves.toBe('../real-dir')
      await expect(readTextFile(path.join(targetRoot, 'real-dir', 'a.txt'))).resolves.toBe('fresh\n')
    })
  })
})

describe('copy files hook intermediate source symlink replacement and nesting', () => {
  it.each(['directory', 'file', 'different-symlink'] as const)(
    'replaces an existing target %s at an intermediate source symlink',
    async (existingKind) => {
      await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
        const targetRoot = path.join(rootPath, 'target')
        await writeTextFile(path.join(repoPath, 'real-dir', 'a.txt'), 'fresh\n')
        await fs.symlink('real-dir', path.join(repoPath, 'linked-dir'))
        await fs.mkdir(path.join(targetRoot, 'real-dir'), { recursive: true })
        await createExistingTargetEntry(path.join(targetRoot, 'linked-dir'), existingKind)
        await addConfigValue(workspace, 'copy.include', 'linked-dir/a.txt')
        const capture = createOutputCapture()

        await replayCopyHook(workspace, targetRoot, capture.output)

        const targetLink = path.join(targetRoot, 'linked-dir')
        expect((await fs.lstat(targetLink)).isSymbolicLink()).toBe(true)
        await expect(fs.readlink(targetLink)).resolves.toBe('real-dir')
        await expect(readTextFile(path.join(targetRoot, 'real-dir', 'a.txt'))).resolves.toBe('fresh\n')
      })
    },
  )

  it('copies multiple matched entries through a shared intermediate source symlink', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'real-dir', 'a.txt'), 'a\n')
      await writeTextFile(path.join(repoPath, 'real-dir', 'b.txt'), 'b\n')
      await fs.symlink('real-dir', path.join(repoPath, 'linked-dir'))
      await fs.mkdir(path.join(targetRoot, 'real-dir'), { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'linked-dir/*')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(fs.readlink(path.join(targetRoot, 'linked-dir'))).resolves.toBe('real-dir')
      await expect(readTextFile(path.join(targetRoot, 'real-dir', 'a.txt'))).resolves.toBe('a\n')
      await expect(readTextFile(path.join(targetRoot, 'real-dir', 'b.txt'))).resolves.toBe('b\n')
    })
  })

  it('prunes nested descendants under a real subdirectory matched through a source symlink', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'real-dir', 'sub', 'a.txt'), 'a\n')
      await fs.symlink('real-dir', path.join(repoPath, 'linked-dir'))
      await fs.mkdir(path.join(targetRoot, 'real-dir'), { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'linked-dir/**')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(readTextFile(path.join(targetRoot, 'real-dir', 'sub', 'a.txt'))).resolves.toBe('a\n')
      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${targetRoot}\n`)
    })
  })

  it('creates missing real parent directories before recreating a nested intermediate source symlink', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'real-dir', 'a.txt'), 'fresh\n')
      await fs.mkdir(path.join(repoPath, 'parent'), { recursive: true })
      await fs.symlink('../real-dir', path.join(repoPath, 'parent', 'linked-dir'))
      await fs.mkdir(path.join(targetRoot, 'real-dir'), { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'parent/linked-dir/a.txt')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(fs.readlink(path.join(targetRoot, 'parent', 'linked-dir'))).resolves.toBe('../real-dir')
      await expect(readTextFile(path.join(targetRoot, 'real-dir', 'a.txt'))).resolves.toBe('fresh\n')
    })
  })
})

describe('copy files hook chained intermediate symlinks and counts', () => {
  it('recreates chained intermediate source symlinks', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'real-a', 'real-b', 'c.txt'), 'deep\n')
      await fs.symlink('real-a', path.join(repoPath, 'link-a'))
      await fs.symlink('real-b', path.join(repoPath, 'real-a', 'link-b'))
      await fs.mkdir(path.join(targetRoot, 'real-a', 'real-b'), { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'link-a/link-b/c.txt')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(fs.readlink(path.join(targetRoot, 'link-a'))).resolves.toBe('real-a')
      await expect(fs.readlink(path.join(targetRoot, 'real-a', 'link-b'))).resolves.toBe('real-b')
      await expect(readTextFile(path.join(targetRoot, 'real-a', 'real-b', 'c.txt'))).resolves.toBe('deep\n')
    })
  })

  it('creates missing real subdirectories beneath an intermediate source symlink', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'real-dir', 'sub', 'c.txt'), 'deep\n')
      await fs.symlink('real-dir', path.join(repoPath, 'linked-dir'))
      await fs.mkdir(path.join(targetRoot, 'real-dir'), { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'linked-dir/sub/c.txt')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(readTextFile(path.join(targetRoot, 'real-dir', 'sub', 'c.txt'))).resolves.toBe('deep\n')
    })
  })

  it('excludes recreated intermediate parent symlinks from the completion summary count', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'real-dir', 'a.txt'), 'a\n')
      await fs.symlink('real-dir', path.join(repoPath, 'linked-dir'))
      await fs.mkdir(path.join(targetRoot, 'real-dir'), { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'linked-dir/a.txt')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${targetRoot}\n`)
    })
  })
})

describe('copy files hook missing intermediate symlink targets', () => {
  it('fails with a descriptive user error when an intermediate source symlink target does not exist in the target', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'real-dir', 'a.txt'), 'fresh\n')
      await fs.symlink('real-dir', path.join(repoPath, 'linked-dir'))
      await fs.mkdir(targetRoot, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'linked-dir/a.txt')
      const capture = createOutputCapture()

      await expectMissingTargetDirectoryError(replayCopyHook(workspace, targetRoot, capture.output))
    })
  })

  it('omits the completion summary when an intermediate source symlink target does not exist in the target', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'real-dir', 'a.txt'), 'fresh\n')
      await fs.symlink('real-dir', path.join(repoPath, 'linked-dir'))
      await fs.mkdir(targetRoot, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'linked-dir/a.txt')
      const capture = createOutputCapture()

      await expect(replayCopyHook(workspace, targetRoot, capture.output)).rejects.toThrow(UserError)
      expect(capture.stdout).toBe('Copying files\n')
    })
  })

  it('fails with a descriptive user error when an intermediate source symlink resolves to a regular file in the target', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'real-dir', 'a.txt'), 'fresh\n')
      await fs.symlink('real-dir', path.join(repoPath, 'linked-dir'))
      await writeTextFile(path.join(targetRoot, 'real-dir'), 'not-a-directory\n')
      await addConfigValue(workspace, 'copy.include', 'linked-dir/a.txt')
      const capture = createOutputCapture()

      await expectMissingTargetDirectoryError(replayCopyHook(workspace, targetRoot, capture.output))
    })
  })

  it('leaves the blocking file untouched when an intermediate source symlink resolves to a regular file', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'real-dir', 'a.txt'), 'fresh\n')
      await fs.symlink('real-dir', path.join(repoPath, 'linked-dir'))
      await writeTextFile(path.join(targetRoot, 'real-dir'), 'not-a-directory\n')
      await addConfigValue(workspace, 'copy.include', 'linked-dir/a.txt')
      const capture = createOutputCapture()

      await expect(replayCopyHook(workspace, targetRoot, capture.output)).rejects.toThrow(UserError)
      await expect(readTextFile(path.join(targetRoot, 'real-dir'))).resolves.toBe('not-a-directory\n')
    })
  })
})

async function expectMissingTargetDirectoryError(promise: Promise<unknown>) {
  let caught: unknown

  try {
    await promise
  } catch (error) {
    caught = error
  }

  expect(caught).toBeInstanceOf(UserError)
  const message = (caught as UserError).message
  expect(message).toContain('linked-dir')
  expect(message).toContain('real-dir')
  expect(message).toContain('linked-dir/a.txt')
}

async function createExistingTargetEntry(entryPath: string, kind: 'different-symlink' | 'directory' | 'file') {
  if (kind === 'directory') {
    await writeTextFile(path.join(entryPath, 'stale.txt'), 'stale\n')
    return
  }

  if (kind === 'file') {
    await writeTextFile(entryPath, 'stale\n')
    return
  }

  await fs.symlink('other-dir', entryPath)
}
