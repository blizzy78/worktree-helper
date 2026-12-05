import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { invokeCLI, withTempRepo, writeTextFile } from './helpers.js'

describe('CLI run-hook command wiring', () => {
  it('writes copy files hook progress and completion summary to stdout through run-hook copy', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      await addConfigValue(workspace, 'copy.include', 'notes.local')

      const result = await invokeCLI(['run-hook', 'copy', targetDir], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(`Copying files\nCopied 1 file to ${targetDir}\n`)
    })
  })

  it('stays silent through run-hook copy when only copy.exclude is configured', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')
      await addConfigValue(workspace, 'copy.exclude', '*.local')

      const result = await invokeCLI(['run-hook', 'copy', targetDir], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe('')
    })
  })

  it('rejects run-hook copy targeting the current worktree root', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const result = await invokeCLI(['run-hook', 'copy', '.'], repoPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('cannot overlap')
    })
  })

  it('writes post-create hook status to stdout through run-hook post-create', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })

      const result = await invokeCLI(['run-hook', 'post-create', targetDir], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('No post-create hooks configured')
    })
  })
})
