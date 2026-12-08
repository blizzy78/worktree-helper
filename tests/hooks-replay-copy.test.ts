import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
import { replayCopyFilesHook } from '../src/hooks.js'
import { createTestExecutionContext, pathExists, readTextFile, withTempRepo, writeTextFile } from './helpers.js'

describe('copy hook replay execution', () => {
  it('replays copy hooks from the current worktree root when invoked in a nested directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const nestedDir = path.join(repoPath, 'sub', 'dir')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(nestedDir, { recursive: true })
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'notes.local')
      const { context } = createTestExecutionContext(nestedDir)

      await replayCopyFilesHook(workspace, context, '../../../target')

      await expect(readTextFile(path.join(targetDir, 'notes.local'))).resolves.toBe('local\n')
    })
  })

  it('accepts a symlink to a directory as the copy replay target', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const targetDir = path.join(rootPath, 'target')
      const targetLink = path.join(rootPath, 'target-link')
      await fs.mkdir(targetDir, { recursive: true })
      await fs.symlink(targetDir, targetLink)
      await addConfigValue(workspace, 'copy.include', 'notes.local')

      await replayCopyFilesHook(workspace, context, targetLink)

      await expect(readTextFile(path.join(targetDir, 'notes.local'))).resolves.toBe('local\n')
    })
  })

  it('fails fast with UserError when duplicate single-valued config entries exist', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-a'])
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-b'])

      await expect(replayCopyFilesHook(workspace, context, targetDir)).rejects.toThrow(
        new UserError('configuration property is single-valued and has multiple entries: wth.worktrees.dir'),
      )
    })
  })
})

describe('copy hook replay output', () => {
  it('writes progress and singular completion summary when a single file is copied', async () => {
    await withTempRepo(async ({ output, repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'notes.local')

      await replayCopyFilesHook(workspace, context, targetDir)

      expect(output.stdout).toBe(`Copying files\nCopied 1 file to ${targetDir}\n`)
    })
  })

  it('stays silent when no copy.include patterns are configured', async () => {
    await withTempRepo(async ({ output, rootPath, context, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })

      await replayCopyFilesHook(workspace, context, targetDir)

      expect(output.stdout).toBe('')
    })
  })

  it('stays silent when only copy.exclude patterns are configured', async () => {
    await withTempRepo(async ({ output, repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'copy.exclude', '*.local')

      await replayCopyFilesHook(workspace, context, targetDir)

      expect(output.stdout).toBe('')
    })
  })

  it('writes progress and plural completion summary when copy.include patterns match nothing', async () => {
    await withTempRepo(async ({ output, rootPath, context, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'missing-file')

      await replayCopyFilesHook(workspace, context, targetDir)

      expect(output.stdout).toBe(`Copying files\nCopied 0 files to ${targetDir}\n`)
    })
  })
})

describe('copy files hook replay summary counts', () => {
  it('excludes empty directories from the completion summary count', async () => {
    await withTempRepo(async ({ output, repoPath, rootPath, context, workspace }) => {
      await fs.mkdir(path.join(repoPath, 'empty-dir', 'nested-empty'), { recursive: true })
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'empty-dir')

      await replayCopyFilesHook(workspace, context, targetDir)

      expect(output.stdout).toBe(`Copying files\nCopied 0 files to ${targetDir}\n`)
      await expect(pathExists(path.join(targetDir, 'empty-dir', 'nested-empty'))).resolves.toBe(true)
    })
  })

  it('writes one aggregate completion summary across multiple patterns and nested directories', async () => {
    await withTempRepo(async ({ output, repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'root.local'), 'root\n')
      await writeTextFile(path.join(repoPath, 'bundle', 'a.txt'), 'a\n')
      await writeTextFile(path.join(repoPath, 'bundle', 'nested', 'b.txt'), 'b\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'root.local')
      await addConfigValue(workspace, 'copy.include', 'bundle')

      await replayCopyFilesHook(workspace, context, targetDir)

      expect(output.stdout).toBe(`Copying files\nCopied 3 files to ${targetDir}\n`)
    })
  })

  it('counts each copied file once when copy.include patterns overlap', async () => {
    await withTempRepo(async ({ output, repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'bundle', 'a.txt'), 'a\n')
      await writeTextFile(path.join(repoPath, 'bundle', 'b.txt'), 'b\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'bundle')
      await addConfigValue(workspace, 'copy.include', 'bundle/a.txt')

      await replayCopyFilesHook(workspace, context, targetDir)

      expect(output.stdout).toBe(`Copying files\nCopied 2 files to ${targetDir}\n`)
    })
  })
})

describe('copy files hook replay recursive excludes', () => {
  it('omits files excluded inside a matched directory from the completion summary count', async () => {
    await withTempRepo(async ({ output, repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'temp', 'public.txt'), 'public\n')
      await writeTextFile(path.join(repoPath, 'temp', 'private.txt'), 'private\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'copy.include', 'temp')
      await addConfigValue(workspace, 'copy.exclude', 'temp/private.txt')

      await replayCopyFilesHook(workspace, context, targetDir)

      expect(output.stdout).toBe(`Copying files\nCopied 1 file to ${targetDir}\n`)
    })
  })

  it('removes stale excluded files inside an existing target directory on replay', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'temp', 'public.txt'), 'public\n')
      await writeTextFile(path.join(repoPath, 'temp', 'private.txt'), 'private\n')
      const targetDir = path.join(rootPath, 'target')
      await writeTextFile(path.join(targetDir, 'temp', 'private.txt'), 'stale\n')
      await addConfigValue(workspace, 'copy.include', 'temp')
      await addConfigValue(workspace, 'copy.exclude', 'temp/private.txt')

      await replayCopyFilesHook(workspace, context, targetDir)

      await expect(readTextFile(path.join(targetDir, 'temp', 'public.txt'))).resolves.toBe('public\n')
      await expect(pathExists(path.join(targetDir, 'temp', 'private.txt'))).resolves.toBe(false)
    })
  })
})

describe('copy files hook replay summary target paths', () => {
  it('preserves symlink target paths without canonicalizing in the completion summary', async () => {
    await withTempRepo(async ({ output, repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const targetDir = path.join(rootPath, 'target')
      const targetLink = path.join(rootPath, 'target-link')
      await fs.mkdir(targetDir, { recursive: true })
      await fs.symlink(targetDir, targetLink)
      await addConfigValue(workspace, 'copy.include', 'notes.local')

      await replayCopyFilesHook(workspace, context, targetLink)

      expect(output.stdout).toBe(`Copying files\nCopied 1 file to ${targetLink}\n`)
    })
  })
})
