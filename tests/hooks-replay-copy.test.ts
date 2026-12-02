import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { replayCopyHook } from '../src/hooks.js'
import { createOutputCapture, pathExists, readTextFile, withTempRepo, writeTextFile } from './helpers.js'

describe('copy hook replay execution', () => {
  it('replays copy hooks from the current worktree root when invoked in a nested directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const nestedDir = path.join(repoPath, 'sub', 'dir')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(nestedDir, { recursive: true })
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', 'notes.local', repoPath)
      const capture = createOutputCapture(nestedDir)

      await replayCopyHook('../../../target', capture.context)

      await expect(readTextFile(path.join(targetDir, 'notes.local'))).resolves.toBe('local\n')
    })
  })

  it('accepts a symlink to a directory as the copy replay target', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const targetDir = path.join(rootPath, 'target')
      const targetLink = path.join(rootPath, 'target-link')
      await fs.mkdir(targetDir, { recursive: true })
      await fs.symlink(targetDir, targetLink)
      await addConfigValue('copy.include', 'notes.local', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetLink, capture.context)

      await expect(readTextFile(path.join(targetDir, 'notes.local'))).resolves.toBe('local\n')
    })
  })

  it('overwrites existing files in the replay target', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const targetDir = path.join(rootPath, 'target')
      await writeTextFile(path.join(targetDir, 'notes.local'), 'stale\n')
      await addConfigValue('copy.include', 'notes.local', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      await expect(readTextFile(path.join(targetDir, 'notes.local'))).resolves.toBe('local\n')
    })
  })

  it('does not run post-create commands during copy replay', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', 'notes.local', repoPath)
      await addConfigValue('hook.post-create', 'echo ran > post-create-ran', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      await expect(pathExists(path.join(targetDir, 'post-create-ran'))).resolves.toBe(false)
    })
  })
})

describe('copy hook replay output', () => {
  it('writes progress and singular completion summary when a single file is copied', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', 'notes.local', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${targetDir}\n`)
    })
  })

  it('writes only copy files hook output when post-create hooks are also configured', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', 'notes.local', repoPath)
      await addConfigValue('hook.post-create', 'echo ran > post-create-ran', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${targetDir}\n`)
    })
  })

  it('stays silent when no copy.include patterns are configured', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).toBe('')
    })
  })

  it('stays silent when only copy.exclude patterns are configured', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.exclude', '*.local', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).toBe('')
    })
  })

  it('writes progress and plural completion summary when copy.include patterns match nothing', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', 'missing-file', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 0 files to ${targetDir}\n`)
    })
  })
})

describe('copy files hook replay summary counts', () => {
  it('excludes empty directories from the completion summary count', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await fs.mkdir(path.join(repoPath, 'empty-dir', 'nested-empty'), { recursive: true })
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', 'empty-dir', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 0 files to ${targetDir}\n`)
      await expect(pathExists(path.join(targetDir, 'empty-dir', 'nested-empty'))).resolves.toBe(true)
    })
  })

  it('writes one aggregate completion summary across multiple patterns and nested directories', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'root.local'), 'root\n')
      await writeTextFile(path.join(repoPath, 'bundle', 'a.txt'), 'a\n')
      await writeTextFile(path.join(repoPath, 'bundle', 'nested', 'b.txt'), 'b\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', 'root.local', repoPath)
      await addConfigValue('copy.include', 'bundle', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 3 files to ${targetDir}\n`)
    })
  })

  it('counts each copied file once when copy.include patterns overlap', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'bundle', 'a.txt'), 'a\n')
      await writeTextFile(path.join(repoPath, 'bundle', 'b.txt'), 'b\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', 'bundle', repoPath)
      await addConfigValue('copy.include', 'bundle/a.txt', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 2 files to ${targetDir}\n`)
    })
  })

  it('omits paths excluded by copy.exclude from the completion summary count', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'keep.local'), 'keep\n')
      await writeTextFile(path.join(repoPath, 'skip.local'), 'skip\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', '*.local', repoPath)
      await addConfigValue('copy.exclude', 'skip.local', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${targetDir}\n`)
    })
  })

  it('counts overwritten files in the replay completion summary', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'fresh\n')
      const targetDir = path.join(rootPath, 'target')
      await writeTextFile(path.join(targetDir, 'notes.local'), 'stale\n')
      await addConfigValue('copy.include', 'notes.local', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${targetDir}\n`)
    })
  })
})

describe('copy files hook replay recursive excludes', () => {
  it('omits files excluded inside a matched directory from the completion summary count', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'temp', 'public.txt'), 'public\n')
      await writeTextFile(path.join(repoPath, 'temp', 'private.txt'), 'private\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', 'temp', repoPath)
      await addConfigValue('copy.exclude', 'temp/private.txt', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${targetDir}\n`)
    })
  })

  it('removes stale excluded files inside an existing target directory on replay', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'temp', 'public.txt'), 'public\n')
      await writeTextFile(path.join(repoPath, 'temp', 'private.txt'), 'private\n')
      const targetDir = path.join(rootPath, 'target')
      await writeTextFile(path.join(targetDir, 'temp', 'private.txt'), 'stale\n')
      await addConfigValue('copy.include', 'temp', repoPath)
      await addConfigValue('copy.exclude', 'temp/private.txt', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      await expect(readTextFile(path.join(targetDir, 'temp', 'public.txt'))).resolves.toBe('public\n')
      await expect(pathExists(path.join(targetDir, 'temp', 'private.txt'))).resolves.toBe(false)
    })
  })
})

describe('copy files hook replay summary target paths', () => {
  it('normalizes relative target paths with trailing slashes in the completion summary', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const nestedDir = path.join(repoPath, 'sub', 'dir')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(nestedDir, { recursive: true })
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', 'notes.local', repoPath)
      const capture = createOutputCapture(nestedDir)

      await replayCopyHook('../../../target///', capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${targetDir}\n`)
    })
  })

  it('preserves symlink target paths without canonicalizing in the completion summary', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const targetDir = path.join(rootPath, 'target')
      const targetLink = path.join(rootPath, 'target-link')
      await fs.mkdir(targetDir, { recursive: true })
      await fs.symlink(targetDir, targetLink)
      await addConfigValue('copy.include', 'notes.local', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetLink, capture.context)

      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${targetLink}\n`)
    })
  })
})
