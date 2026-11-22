import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
import { replayCopyHook, replayPostCreateHook } from '../src/hooks.js'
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

describe('post-create hook replay behavior', () => {
  it('replays post-create hooks from the requested directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('hook.post-create', 'pwd > hook-pwd', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayPostCreateHook(targetDir, capture.context)

      await expect(readTextFile(path.join(targetDir, 'hook-pwd'))).resolves.toBe(`${targetDir}\n`)
    })
  })

  it('replays post-create hooks in order using bash semantics', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('hook.post-create', 'echo first > hook-output', repoPath)
      await addConfigValue('hook.post-create', 'false || echo second >> hook-output', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayPostCreateHook(targetDir, capture.context)

      await expect(readTextFile(path.join(targetDir, 'hook-output'))).resolves.toBe('first\nsecond\n')
    })
  })

  it('writes progress output when replaying post-create hooks', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('hook.post-create', 'true', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayPostCreateHook(targetDir, capture.context)

      expect(capture.stdout).toContain('Running post-create hooks')
    })
  })

  it('prints an informational message when no post-create hooks are configured', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      const capture = createOutputCapture(repoPath)

      await replayPostCreateHook(targetDir, capture.context)

      expect(capture.stdout).toContain('No post-create hooks configured')
    })
  })

  it('resolves a relative replay directory from the invocation cwd', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      const nestedDir = path.join(repoPath, 'sub', 'dir')
      await fs.mkdir(targetDir, { recursive: true })
      await fs.mkdir(nestedDir, { recursive: true })
      await addConfigValue('hook.post-create', 'pwd > hook-pwd', repoPath)
      const capture = createOutputCapture(nestedDir)

      await replayPostCreateHook('../../../target', capture.context)

      await expect(readTextFile(path.join(targetDir, 'hook-pwd'))).resolves.toBe(`${targetDir}\n`)
    })
  })

  it('accepts a symlink to a directory as the post-create replay target', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      const targetLink = path.join(rootPath, 'target-link')
      await fs.mkdir(targetDir, { recursive: true })
      await fs.symlink(targetDir, targetLink)
      await addConfigValue('hook.post-create', 'pwd > hook-pwd', repoPath)
      const capture = createOutputCapture(repoPath)

      await replayPostCreateHook(targetLink, capture.context)

      await expect(readTextFile(path.join(targetDir, 'hook-pwd'))).resolves.toBe(`${targetDir}\n`)
    })
  })
})

describe('hook replay target and failure handling', () => {
  it('fails clearly when the replay target does not exist', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(replayPostCreateHook('missing-dir', { cwd: repoPath })).rejects.toThrow(
        new UserError('directory does not exist: missing-dir'),
      )
    })
  })

  it('fails clearly when the replay target is not a directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const filePath = path.join(rootPath, 'file.txt')
      await writeTextFile(filePath, '')

      await expect(replayPostCreateHook(filePath, { cwd: repoPath })).rejects.toThrow(
        new UserError(`not a directory: ${filePath}`),
      )
    })
  })

  it('stops at the first failing post-create command', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('hook.post-create', 'echo before > hook-order', repoPath)
      await addConfigValue('hook.post-create', 'exit 7', repoPath)
      await addConfigValue('hook.post-create', 'echo after >> hook-order', repoPath)
      const capture = createOutputCapture(repoPath)

      await expect(replayPostCreateHook(targetDir, capture.context)).rejects.toThrow(
        new UserError('post-create hook failed with exit code 7: exit 7'),
      )

      await expect(readTextFile(path.join(targetDir, 'hook-order'))).resolves.toBe('before\n')
    })
  })

  it('mirrors post-create hook stdout during replay before a failing command', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue('hook.post-create', 'echo before-stdout', repoPath)
      await addConfigValue('hook.post-create', 'exit 7', repoPath)
      const capture = createOutputCapture(repoPath)

      await expect(replayPostCreateHook(targetDir, capture.context)).rejects.toThrow(UserError)

      expect(capture.stdout).toContain('before-stdout')
    })
  })
})
