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
  it('writes progress output when copy.include patterns match files', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', 'notes.local', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).toContain('Copying files')
    })
  })

  it('does not write post-create hook output during copy replay', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', 'notes.local', repoPath)
      await addConfigValue('hook.post-create', 'echo ran > post-create-ran', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).not.toContain('Running post-create hooks')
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

  it('stays silent when copy.include patterns match nothing', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('copy.include', 'missing-file', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayCopyHook(targetDir, capture.context)

      expect(capture.stdout).toBe('')
    })
  })
})
