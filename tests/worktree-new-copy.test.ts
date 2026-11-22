import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { createWorktree } from '../src/worktrees.js'
import { createOutputCapture, pathExists, readTextFile, withTempRepo, writeTextFile } from './helpers.js'

describe('worktree creation copy sources', () => {
  it('copies matched files', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      await addConfigValue('copy.include', 'notes.local', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', undefined, capture.context)

      await expect(readTextFile(path.join(rootPath, 'alpha', 'notes.local'))).resolves.toBe('local\n')
    })
  })

  it('copies matched directories', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'cache', 'data', 'one.txt'), 'cached\n')
      await addConfigValue('copy.include', 'cache', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', undefined, capture.context)

      await expect(readTextFile(path.join(rootPath, 'alpha', 'cache', 'data', 'one.txt'))).resolves.toBe('cached\n')
    })
  })

  it('excludes paths from glob matches', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'temp', 'public.txt'), 'public\n')
      await writeTextFile(path.join(repoPath, 'temp', 'private.txt'), 'private\n')
      await addConfigValue('copy.include', 'temp/*', repoPath)
      await addConfigValue('copy.exclude', 'temp/private.txt', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', undefined, capture.context)

      await expect(pathExists(path.join(rootPath, 'alpha', 'temp', 'public.txt'))).resolves.toBe(true)
      await expect(pathExists(path.join(rootPath, 'alpha', 'temp', 'private.txt'))).resolves.toBe(false)
    })
  })

  it('preserves file symlinks', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      await fs.symlink('notes.local', path.join(repoPath, 'local-link'))
      await addConfigValue('copy.include', 'local-link', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', undefined, capture.context)

      const linkPath = path.join(rootPath, 'alpha', 'local-link')
      expect((await fs.lstat(linkPath)).isSymbolicLink()).toBe(true)
      await expect(fs.readlink(linkPath)).resolves.toBe('notes.local')
    })
  })

  it('preserves directory symlinks', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await fs.mkdir(path.join(repoPath, 'cache'), { recursive: true })
      await fs.symlink('cache', path.join(repoPath, 'linked-cache'))
      await addConfigValue('copy.include', 'linked-cache', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', undefined, capture.context)

      const linkPath = path.join(rootPath, 'alpha', 'linked-cache')
      expect((await fs.lstat(linkPath)).isSymbolicLink()).toBe(true)
      await expect(fs.readlink(linkPath)).resolves.toBe('cache')
    })
  })
})
