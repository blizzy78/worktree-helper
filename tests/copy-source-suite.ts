import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { type TempRepo, pathExists, readTextFile, withTempRepo, writeTextFile } from './helpers.js'

export function describeCopySourceTests(suiteName: string, runCopy: (repo: TempRepo) => Promise<string>) {
  describe(suiteName, () => {
    it('copies matched files', async () => {
      await withTempRepo(async (repo) => {
        await writeTextFile(path.join(repo.repoPath, 'notes.local'), 'local\n')
        await addConfigValue('copy.include', 'notes.local', repo.repoPath)

        const targetRoot = await runCopy(repo)

        await expect(readTextFile(path.join(targetRoot, 'notes.local'))).resolves.toBe('local\n')
      })
    })

    it('copies matched directories', async () => {
      await withTempRepo(async (repo) => {
        await writeTextFile(path.join(repo.repoPath, 'cache', 'data', 'one.txt'), 'cached\n')
        await addConfigValue('copy.include', 'cache', repo.repoPath)

        const targetRoot = await runCopy(repo)

        await expect(readTextFile(path.join(targetRoot, 'cache', 'data', 'one.txt'))).resolves.toBe('cached\n')
      })
    })

    describeCopyExclusionTests(runCopy)

    it('preserves file symlinks', async () => {
      await withTempRepo(async (repo) => {
        await writeTextFile(path.join(repo.repoPath, 'notes.local'), 'local\n')
        await fs.symlink('notes.local', path.join(repo.repoPath, 'local-link'))
        await addConfigValue('copy.include', 'local-link', repo.repoPath)

        const targetRoot = await runCopy(repo)

        const linkPath = path.join(targetRoot, 'local-link')
        expect((await fs.lstat(linkPath)).isSymbolicLink()).toBe(true)
        await expect(fs.readlink(linkPath)).resolves.toBe('notes.local')
      })
    })

    it('preserves directory symlinks', async () => {
      await withTempRepo(async (repo) => {
        await fs.mkdir(path.join(repo.repoPath, 'cache'), { recursive: true })
        await fs.symlink('cache', path.join(repo.repoPath, 'linked-cache'))
        await addConfigValue('copy.include', 'linked-cache', repo.repoPath)

        const targetRoot = await runCopy(repo)

        const linkPath = path.join(targetRoot, 'linked-cache')
        expect((await fs.lstat(linkPath)).isSymbolicLink()).toBe(true)
        await expect(fs.readlink(linkPath)).resolves.toBe('cache')
      })
    })
  })
}

function describeCopyExclusionTests(runCopy: (repo: TempRepo) => Promise<string>) {
  it('excludes paths from glob matches', async () => {
    await withTempRepo(async (repo) => {
      await writeTextFile(path.join(repo.repoPath, 'temp', 'public.txt'), 'public\n')
      await writeTextFile(path.join(repo.repoPath, 'temp', 'private.txt'), 'private\n')
      await addConfigValue('copy.include', 'temp/*', repo.repoPath)
      await addConfigValue('copy.exclude', 'temp/private.txt', repo.repoPath)

      const targetRoot = await runCopy(repo)

      await expect(pathExists(path.join(targetRoot, 'temp', 'public.txt'))).resolves.toBe(true)
      await expect(pathExists(path.join(targetRoot, 'temp', 'private.txt'))).resolves.toBe(false)
    })
  })

  it('excludes matching files inside a matched directory', async () => {
    await withTempRepo(async (repo) => {
      await writeTextFile(path.join(repo.repoPath, 'temp', 'public.txt'), 'public\n')
      await writeTextFile(path.join(repo.repoPath, 'temp', 'private.txt'), 'private\n')
      await addConfigValue('copy.include', 'temp', repo.repoPath)
      await addConfigValue('copy.exclude', 'temp/private.txt', repo.repoPath)

      const targetRoot = await runCopy(repo)

      await expect(readTextFile(path.join(targetRoot, 'temp', 'public.txt'))).resolves.toBe('public\n')
      await expect(pathExists(path.join(targetRoot, 'temp', 'private.txt'))).resolves.toBe(false)
    })
  })

  it('excludes nested directories matching recursive exclude globs inside a matched directory', async () => {
    await withTempRepo(async (repo) => {
      await writeTextFile(path.join(repo.repoPath, 'temp', 'app', 'index.js'), 'app\n')
      await writeTextFile(path.join(repo.repoPath, 'temp', 'app', 'node_modules', 'pkg', 'index.js'), 'pkg\n')
      await addConfigValue('copy.include', 'temp', repo.repoPath)
      await addConfigValue('copy.exclude', '**/node_modules', repo.repoPath)

      const targetRoot = await runCopy(repo)

      await expect(readTextFile(path.join(targetRoot, 'temp', 'app', 'index.js'))).resolves.toBe('app\n')
      await expect(pathExists(path.join(targetRoot, 'temp', 'app', 'node_modules'))).resolves.toBe(false)
    })
  })

  it('excludes directories matching a trailing-slash exclude pattern inside a matched directory', async () => {
    await withTempRepo(async (repo) => {
      await writeTextFile(path.join(repo.repoPath, 'temp', 'public.txt'), 'public\n')
      await writeTextFile(path.join(repo.repoPath, 'temp', 'secret', 'token.txt'), 'token\n')
      await addConfigValue('copy.include', 'temp', repo.repoPath)
      await addConfigValue('copy.exclude', 'temp/secret/', repo.repoPath)

      const targetRoot = await runCopy(repo)

      await expect(readTextFile(path.join(targetRoot, 'temp', 'public.txt'))).resolves.toBe('public\n')
      await expect(pathExists(path.join(targetRoot, 'temp', 'secret'))).resolves.toBe(false)
    })
  })
}
