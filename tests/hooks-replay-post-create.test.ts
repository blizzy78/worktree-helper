import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
import { resolveRepositoryWorkspace } from '../src/git.js'
import { replayPostCreateHook } from '../src/hooks.js'
import { createOutputCapture, readTextFile, withTempRepo, writeTextFile } from './helpers.js'

describe('post-create hook replay behavior', () => {
  it('replays post-create hooks from the requested directory', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'hook.post-create', 'pwd > hook-pwd')
      const capture = createOutputCapture()

      await replayPostCreateHook(workspace, targetDir, capture.output)

      await expect(readTextFile(path.join(targetDir, 'hook-pwd'))).resolves.toBe(`${targetDir}\n`)
    })
  })

  it('replays post-create hooks in configured order', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'hook.post-create', 'echo first > hook-output')
      await addConfigValue(workspace, 'hook.post-create', 'echo second >> hook-output')
      const capture = createOutputCapture()

      await replayPostCreateHook(workspace, targetDir, capture.output)

      await expect(readTextFile(path.join(targetDir, 'hook-output'))).resolves.toBe('first\nsecond\n')
    })
  })

  it('executes post-create hooks with bash', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'hook.post-create', '[[ -n "$BASH_VERSION" ]] && echo bash > shell-kind')
      const capture = createOutputCapture()

      await replayPostCreateHook(workspace, targetDir, capture.output)

      await expect(readTextFile(path.join(targetDir, 'shell-kind'))).resolves.toBe('bash\n')
    })
  })

  it('writes progress output when replaying post-create hooks', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'hook.post-create', 'true')
      const capture = createOutputCapture()

      await replayPostCreateHook(workspace, targetDir, capture.output)

      expect(capture.stdout).toContain('Running post-create hooks')
    })
  })

  it('prints an informational message when no post-create hooks are configured', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      const capture = createOutputCapture()

      await replayPostCreateHook(workspace, targetDir, capture.output)

      expect(capture.stdout).toContain('No post-create hooks configured')
    })
  })

  it('resolves a relative replay directory from the invocation cwd', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      const nestedDir = path.join(repoPath, 'sub', 'dir')
      await fs.mkdir(targetDir, { recursive: true })
      await fs.mkdir(nestedDir, { recursive: true })
      await addConfigValue(workspace, 'hook.post-create', 'pwd > hook-pwd')
      const nestedWorkspace = await resolveRepositoryWorkspace(nestedDir)
      const capture = createOutputCapture()

      await replayPostCreateHook(nestedWorkspace, '../../../target', capture.output)

      await expect(readTextFile(path.join(targetDir, 'hook-pwd'))).resolves.toBe(`${targetDir}\n`)
    })
  })

  it('accepts a symlink to a directory as the post-create replay target', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      const targetLink = path.join(rootPath, 'target-link')
      await fs.mkdir(targetDir, { recursive: true })
      await fs.symlink(targetDir, targetLink)
      await addConfigValue(workspace, 'hook.post-create', 'pwd > hook-pwd')
      const capture = createOutputCapture()

      await replayPostCreateHook(workspace, targetLink, capture.output)

      await expect(readTextFile(path.join(targetDir, 'hook-pwd'))).resolves.toBe(`${targetDir}\n`)
    })
  })
})

describe('post-create hook replay target and failure handling', () => {
  it('rejects a missing replay directory', async () => {
    await withTempRepo(async ({ workspace }) => {
      await expect(replayPostCreateHook(workspace, 'missing-dir')).rejects.toThrow(
        new UserError('directory does not exist: missing-dir'),
      )
    })
  })

  it('rejects a file path as the replay target', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const filePath = path.join(rootPath, 'file.txt')
      await writeTextFile(filePath, '')

      await expect(replayPostCreateHook(workspace, filePath)).rejects.toThrow(
        new UserError(`not a directory: ${filePath}`),
      )
    })
  })

  it('reports the exit code and command when a post-create hook fails', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'hook.post-create', 'exit 7')
      const capture = createOutputCapture()

      await expect(replayPostCreateHook(workspace, targetDir, capture.output)).rejects.toThrow(
        new UserError('post-create hook failed with exit code 7: exit 7'),
      )
    })
  })

  it('does not run subsequent post-create hooks after a failing command', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'hook.post-create', 'echo before > hook-order')
      await addConfigValue(workspace, 'hook.post-create', 'exit 7')
      await addConfigValue(workspace, 'hook.post-create', 'echo after >> hook-order')
      const capture = createOutputCapture()

      await expect(replayPostCreateHook(workspace, targetDir, capture.output)).rejects.toThrow(UserError)

      await expect(readTextFile(path.join(targetDir, 'hook-order'))).resolves.toBe('before\n')
    })
  })

  it('mirrors post-create hook stdout during replay before a failing command', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await addConfigValue(workspace, 'hook.post-create', 'echo before-stdout')
      await addConfigValue(workspace, 'hook.post-create', 'exit 7')
      const capture = createOutputCapture()

      await expect(replayPostCreateHook(workspace, targetDir, capture.output)).rejects.toThrow(UserError)

      expect(capture.stdout).toContain('before-stdout')
    })
  })
})
