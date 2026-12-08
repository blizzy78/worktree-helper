import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { replayCopyFilesHook } from '../src/hooks.js'
import type { ExecutionContext, RepositoryWorkspace } from '../src/runtime.js'
import { pathExists, readTextFile, withTempRepo, writeTextFile } from './helpers.js'

describe('copy hook replay sources', () => {
  it('copies matched files', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      await addConfigValue(workspace, 'copy.include', 'notes.local')

      const targetRoot = await runCopy(rootPath, workspace, context)

      await expect(readTextFile(path.join(targetRoot, 'notes.local'))).resolves.toBe('local\n')
    })
  })

  it('copies matched directories', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'cache', 'data', 'one.txt'), 'cached\n')
      await addConfigValue(workspace, 'copy.include', 'cache')

      const targetRoot = await runCopy(rootPath, workspace, context)

      await expect(readTextFile(path.join(targetRoot, 'cache', 'data', 'one.txt'))).resolves.toBe('cached\n')
    })
  })

  it('preserves file symlinks', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      await fs.symlink('notes.local', path.join(repoPath, 'local-link'))
      await addConfigValue(workspace, 'copy.include', 'local-link')

      const targetRoot = await runCopy(rootPath, workspace, context)

      const linkPath = path.join(targetRoot, 'local-link')
      expect((await fs.lstat(linkPath)).isSymbolicLink()).toBe(true)
      await expect(fs.readlink(linkPath)).resolves.toBe('notes.local')
    })
  })

  it('preserves directory symlinks', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await fs.mkdir(path.join(repoPath, 'cache'), { recursive: true })
      await fs.symlink('cache', path.join(repoPath, 'linked-cache'))
      await addConfigValue(workspace, 'copy.include', 'linked-cache')

      const targetRoot = await runCopy(rootPath, workspace, context)

      const linkPath = path.join(targetRoot, 'linked-cache')
      expect((await fs.lstat(linkPath)).isSymbolicLink()).toBe(true)
      await expect(fs.readlink(linkPath)).resolves.toBe('cache')
    })
  })
})

describe('copy hook replay exclusions', () => {
  it('excludes paths from glob matches', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'temp', 'public.txt'), 'public\n')
      await writeTextFile(path.join(repoPath, 'temp', 'private.txt'), 'private\n')
      await addConfigValue(workspace, 'copy.include', 'temp/*')
      await addConfigValue(workspace, 'copy.exclude', 'temp/private.txt')

      const targetRoot = await runCopy(rootPath, workspace, context)

      await expect(pathExists(path.join(targetRoot, 'temp', 'public.txt'))).resolves.toBe(true)
      await expect(pathExists(path.join(targetRoot, 'temp', 'private.txt'))).resolves.toBe(false)
    })
  })

  it('excludes matching files inside a matched directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'temp', 'public.txt'), 'public\n')
      await writeTextFile(path.join(repoPath, 'temp', 'private.txt'), 'private\n')
      await addConfigValue(workspace, 'copy.include', 'temp')
      await addConfigValue(workspace, 'copy.exclude', 'temp/private.txt')

      const targetRoot = await runCopy(rootPath, workspace, context)

      await expect(readTextFile(path.join(targetRoot, 'temp', 'public.txt'))).resolves.toBe('public\n')
      await expect(pathExists(path.join(targetRoot, 'temp', 'private.txt'))).resolves.toBe(false)
    })
  })

  it('excludes nested directories matching recursive exclude globs inside a matched directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'temp', 'app', 'index.js'), 'app\n')
      await writeTextFile(path.join(repoPath, 'temp', 'app', 'node_modules', 'pkg', 'index.js'), 'pkg\n')
      await addConfigValue(workspace, 'copy.include', 'temp')
      await addConfigValue(workspace, 'copy.exclude', '**/node_modules')

      const targetRoot = await runCopy(rootPath, workspace, context)

      await expect(readTextFile(path.join(targetRoot, 'temp', 'app', 'index.js'))).resolves.toBe('app\n')
      await expect(pathExists(path.join(targetRoot, 'temp', 'app', 'node_modules'))).resolves.toBe(false)
    })
  })

  it('excludes directories matching a trailing-slash exclude pattern inside a matched directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'temp', 'public.txt'), 'public\n')
      await writeTextFile(path.join(repoPath, 'temp', 'secret', 'token.txt'), 'token\n')
      await addConfigValue(workspace, 'copy.include', 'temp')
      await addConfigValue(workspace, 'copy.exclude', 'temp/secret/')

      const targetRoot = await runCopy(rootPath, workspace, context)

      await expect(readTextFile(path.join(targetRoot, 'temp', 'public.txt'))).resolves.toBe('public\n')
      await expect(pathExists(path.join(targetRoot, 'temp', 'secret'))).resolves.toBe(false)
    })
  })
})

async function runCopy(rootPath: string, workspace: RepositoryWorkspace, context: ExecutionContext): Promise<string> {
  const targetDir = path.join(rootPath, 'target')
  await fs.mkdir(targetDir, { recursive: true })

  await replayCopyFilesHook(workspace, context, targetDir)

  return targetDir
}
