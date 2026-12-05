import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
import { replayCopyHook } from '../src/hooks.js'
import { createOutputCapture, pathExists, readTextFile, withTempRepo, writeTextFile } from './helpers.js'

describe('copy files hook root overlap validation', () => {
  it('rejects copying into the current worktree root', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'source\n')
      await addConfigValue(workspace, 'copy.include', 'notes.local')
      const capture = createOutputCapture()

      await expect(replayCopyHook(workspace, '.', capture.output)).rejects.toThrow(UserError)
    })
  })

  it('leaves source files untouched when rejecting copying into the current worktree root', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'source\n')
      await addConfigValue(workspace, 'copy.include', 'notes.local')
      const capture = createOutputCapture()

      await expect(replayCopyHook(workspace, '.', capture.output)).rejects.toThrow(UserError)
      await expect(readTextFile(path.join(repoPath, 'notes.local'))).resolves.toBe('source\n')
    })
  })

  it('rejects copying into the current worktree root even when copy.include is empty', async () => {
    await withTempRepo(async ({ workspace }) => {
      const capture = createOutputCapture()

      await expect(replayCopyHook(workspace, '.', capture.output)).rejects.toThrow(UserError)
    })
  })

  it('rejects copying into a symlink pointing to the current worktree root', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const repoLink = path.join(rootPath, 'repo-link')
      await fs.symlink(repoPath, repoLink)
      await writeTextFile(path.join(repoPath, 'notes.local'), 'source\n')
      await addConfigValue(workspace, 'copy.include', 'notes.local')
      const capture = createOutputCapture()

      await expect(replayCopyHook(workspace, repoLink, capture.output)).rejects.toThrow(UserError)
    })
  })

  it('rejects copying into a subdirectory inside the current worktree root', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const nestedTarget = path.join(repoPath, 'nested-target')
      await fs.mkdir(nestedTarget, { recursive: true })
      await writeTextFile(path.join(repoPath, 'notes.local'), 'source\n')
      await addConfigValue(workspace, 'copy.include', 'notes.local')
      const capture = createOutputCapture()

      await expect(replayCopyHook(workspace, nestedTarget, capture.output)).rejects.toThrow(UserError)
    })
  })

  it('does not write files when rejecting copying into a subdirectory inside the current worktree root', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const nestedTarget = path.join(repoPath, 'nested-target')
      await fs.mkdir(nestedTarget, { recursive: true })
      await writeTextFile(path.join(repoPath, 'notes.local'), 'source\n')
      await addConfigValue(workspace, 'copy.include', 'notes.local')
      const capture = createOutputCapture()

      await expect(replayCopyHook(workspace, nestedTarget, capture.output)).rejects.toThrow(UserError)
      await expect(pathExists(path.join(nestedTarget, 'notes.local'))).resolves.toBe(false)
    })
  })

  it('rejects copying into a symlink pointing to a subdirectory inside the current worktree root', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const nestedTarget = path.join(repoPath, 'nested-target')
      const nestedLink = path.join(rootPath, 'nested-link')
      await fs.mkdir(nestedTarget, { recursive: true })
      await fs.symlink(nestedTarget, nestedLink)
      await addConfigValue(workspace, 'copy.include', 'notes.local')
      const capture = createOutputCapture()

      await expect(replayCopyHook(workspace, nestedLink, capture.output)).rejects.toThrow(UserError)
    })
  })
})

describe('copy files hook ancestor root overlap validation', () => {
  it('rejects copying into an ancestor directory containing the current worktree root', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await writeTextFile(path.join(repoPath, 'repo', 'file.txt'), 'source\n')
      await addConfigValue(workspace, 'copy.include', 'repo')
      const capture = createOutputCapture()

      await expect(replayCopyHook(workspace, rootPath, capture.output)).rejects.toThrow(UserError)
    })
  })

  it('leaves the current worktree intact when rejecting copying into an ancestor directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await writeTextFile(path.join(repoPath, 'repo', 'file.txt'), 'source\n')
      await addConfigValue(workspace, 'copy.include', 'repo')
      const capture = createOutputCapture()

      await expect(replayCopyHook(workspace, rootPath, capture.output)).rejects.toThrow(UserError)
      await expect(pathExists(path.join(repoPath, '.git'))).resolves.toBe(true)
    })
  })

  it('rejects copying into a symlink pointing to an ancestor directory containing the current worktree root', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const parentLink = path.join(rootPath, 'parent-link')
      await fs.symlink(rootPath, parentLink)
      const capture = createOutputCapture()

      await expect(replayCopyHook(workspace, parentLink, capture.output)).rejects.toThrow(UserError)
    })
  })
})

describe('copy files hook target intermediate parent handling', () => {
  it('leaves sibling files in an existing target parent directory untouched when copying a nested file', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'a', 'b.txt'), 'fresh\n')
      await writeTextFile(path.join(targetRoot, 'a', 'b.txt'), 'stale\n')
      await writeTextFile(path.join(targetRoot, 'a', 'sibling.txt'), 'kept\n')
      await addConfigValue(workspace, 'copy.include', 'a/b.txt')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      await expect(readTextFile(path.join(targetRoot, 'a', 'b.txt'))).resolves.toBe('fresh\n')
      await expect(readTextFile(path.join(targetRoot, 'a', 'sibling.txt'))).resolves.toBe('kept\n')
    })
  })

  it('follows an existing intermediate target symlink when deleting and copying a nested entry', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      const externalDir = path.join(rootPath, 'external-dir')
      await writeTextFile(path.join(repoPath, 'a', 'b.txt'), 'fresh\n')
      await writeTextFile(path.join(externalDir, 'b.txt'), 'stale\n')
      await writeTextFile(path.join(externalDir, 'sibling.txt'), 'kept\n')
      await fs.mkdir(targetRoot, { recursive: true })
      await fs.symlink(externalDir, path.join(targetRoot, 'a'))
      await addConfigValue(workspace, 'copy.include', 'a/b.txt')
      const capture = createOutputCapture()

      await replayCopyHook(workspace, targetRoot, capture.output)

      expect((await fs.lstat(path.join(targetRoot, 'a'))).isSymbolicLink()).toBe(true)
      await expect(readTextFile(path.join(externalDir, 'b.txt'))).resolves.toBe('fresh\n')
      await expect(readTextFile(path.join(externalDir, 'sibling.txt'))).resolves.toBe('kept\n')
    })
  })

  it.each([
    ['regular file', 'file'],
    ['file symlink', 'file-symlink'],
    ['dangling symlink', 'dangling-symlink'],
  ] as const)('bubbles a native filesystem error when an intermediate target parent is a %s', async (_label, kind) => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'a', 'b.txt'), 'fresh\n')
      await fs.mkdir(targetRoot, { recursive: true })
      await createBlockedParent(targetRoot, kind)
      await addConfigValue(workspace, 'copy.include', 'a/b.txt')
      const capture = createOutputCapture()

      let caught: unknown

      try {
        await replayCopyHook(workspace, targetRoot, capture.output)
      } catch (error) {
        caught = error
      }

      expect(caught).toBeInstanceOf(Error)
      expect(caught).not.toBeInstanceOf(UserError)
      expect(caught).toHaveProperty('code')
    })
  })

  it('omits the completion summary when copying fails on a blocked intermediate target parent', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetRoot = path.join(rootPath, 'target')
      await writeTextFile(path.join(repoPath, 'a', 'b.txt'), 'fresh\n')
      await fs.mkdir(targetRoot, { recursive: true })
      await createBlockedParent(targetRoot, 'file')
      await addConfigValue(workspace, 'copy.include', 'a/b.txt')
      const capture = createOutputCapture()

      await expect(replayCopyHook(workspace, targetRoot, capture.output)).rejects.toThrow()
      expect(capture.stdout).toBe('Copying files\n')
    })
  })
})

async function createBlockedParent(targetRoot: string, kind: 'dangling-symlink' | 'file' | 'file-symlink') {
  const parentPath = path.join(targetRoot, 'a')

  if (kind === 'file') {
    await writeTextFile(parentPath, 'blocker\n')
    return
  }

  if (kind === 'file-symlink') {
    await writeTextFile(path.join(targetRoot, 'blocker-file'), 'blocker\n')
    await fs.symlink('blocker-file', parentPath)
    return
  }

  await fs.symlink('missing-dir', parentPath)
}
