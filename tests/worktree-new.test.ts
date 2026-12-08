import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue, setConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
import { resolveRepositoryWorkspace } from '../src/runtime.js'
import { createWorktree } from '../src/worktrees.js'
import {
  commitFile,
  createTestExecutionContext,
  git,
  pathExists,
  readTextFile,
  withTempRepo,
  writeTextFile,
} from './helpers.js'

describe('worktree creation basics', () => {
  it('returns the new worktree path', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      const createdPath = await createWorktree(workspace, context, 'feature/demo')

      expect(createdPath).toBe(path.join(rootPath, 'feature/demo'))
    })
  })

  it('creates the new worktree directory', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      await createWorktree(workspace, context, 'feature/demo')

      await expect(pathExists(path.join(rootPath, 'feature/demo'))).resolves.toBe(true)
    })
  })

  it('checks out the requested branch in the new worktree', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      const createdPath = await createWorktree(workspace, context, 'feature/demo')

      await expect(git(['branch', '--show-current'], createdPath)).resolves.toBe('feature/demo')
    })
  })

  it('branches from the current HEAD when from is omitted', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      const createdPath = await createWorktree(workspace, context, 'feature/demo')

      const [worktreeHead, sourceHead] = await Promise.all([
        git(['rev-parse', 'HEAD'], createdPath),
        git(['rev-parse', 'HEAD'], repoPath),
      ])

      expect(worktreeHead).toBe(sourceHead)
    })
  })

  it('fails when the branch name is invalid', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      await expect(createWorktree(workspace, context, 'bad..branch')).rejects.toThrow(
        new UserError('invalid branch name: bad..branch'),
      )
    })
  })

  it('fails when the branch already exists', async () => {
    await withTempRepo(async ({ repoPath, context, workspace }) => {
      await git(['branch', 'alpha'], repoPath)

      await expect(createWorktree(workspace, context, 'alpha')).rejects.toThrow(
        new UserError('local branch already exists: alpha'),
      )
    })
  })

  it('does not create a directory when the branch already exists', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await git(['branch', 'alpha'], repoPath)

      await expect(createWorktree(workspace, context, 'alpha')).rejects.toThrow(UserError)

      await expect(pathExists(path.join(rootPath, 'alpha'))).resolves.toBe(false)
    })
  })

  it('does not copy files when no copy.include patterns are configured', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')

      await createWorktree(workspace, context, 'alpha')

      await expect(pathExists(path.join(rootPath, 'alpha', 'notes.local'))).resolves.toBe(false)
    })
  })
})

describe('worktree creation post-create hooks', () => {
  it('stays silent when no post-create hooks are configured', async () => {
    await withTempRepo(async ({ output, context, workspace }) => {
      await createWorktree(workspace, context, 'alpha')

      expect(output.stdout).toBe('')
    })
  })

  it('runs post-create hooks from the new worktree directory', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      await addConfigValue(workspace, 'hook.post-create', 'pwd > hook-pwd')

      await createWorktree(workspace, context, 'alpha')

      const worktreePath = path.join(rootPath, 'alpha')
      await expect(readTextFile(path.join(worktreePath, 'hook-pwd'))).resolves.toBe(`${worktreePath}\n`)
    })
  })

  it('copies configured files before running post-create hooks', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'settings.local'), 'local-settings\n')
      await addConfigValue(workspace, 'copy.include', 'settings.local')
      await addConfigValue(workspace, 'hook.post-create', 'cat settings.local > hook-settings')

      await createWorktree(workspace, context, 'alpha')

      await expect(readTextFile(path.join(rootPath, 'alpha', 'hook-settings'))).resolves.toBe('local-settings\n')
    })
  })
})

describe('worktree creation copy files hook output', () => {
  it('writes copy progress and completion summary before post-create hook output', async () => {
    await withTempRepo(async ({ output, repoPath, rootPath, context, workspace }) => {
      await writeTextFile(path.join(repoPath, 'settings.local'), 'local-settings\n')
      await addConfigValue(workspace, 'copy.include', 'settings.local')
      await addConfigValue(workspace, 'hook.post-create', 'echo hook-done')

      await createWorktree(workspace, context, 'alpha')

      const worktreePath = path.join(rootPath, 'alpha')
      expect(output.stdout).toBe(
        `Copying files\nCopied 1 file to ${worktreePath}\nRunning post-create hooks\nhook-done\n`,
      )
    })
  })

  it('uses the logical worktree path in the copy completion summary when worktrees.dir traverses a symlink', async () => {
    await withTempRepo(async ({ output, repoPath, rootPath, context, workspace }) => {
      const realTreesDir = path.join(rootPath, 'real-trees')
      const linkedTreesDir = path.join(rootPath, 'linked-trees')
      await fs.mkdir(realTreesDir, { recursive: true })
      await fs.symlink(realTreesDir, linkedTreesDir)
      await writeTextFile(path.join(repoPath, 'settings.local'), 'local-settings\n')
      await setConfigValue(workspace, 'worktrees.dir', linkedTreesDir)
      await addConfigValue(workspace, 'copy.include', 'settings.local')

      await createWorktree(workspace, context, 'alpha')

      const expectedLogicalPath = path.join(linkedTreesDir, 'alpha')
      expect(output.stdout).toBe(`Copying files\nCopied 1 file to ${expectedLogicalPath}\n`)
    })
  })
})

describe('worktree creation post-create hook output', () => {
  it('mirrors post-create hook stderr output', async () => {
    await withTempRepo(async ({ output, context, workspace }) => {
      await addConfigValue(workspace, 'hook.post-create', 'echo hook-warning >&2')

      await createWorktree(workspace, context, 'alpha')

      expect(output.stderr).toContain('hook-warning')
    })
  })
})

describe('worktree creation source revisions', () => {
  it('fails when the requested source branch point does not exist', async () => {
    await withTempRepo(async ({ context, workspace }) => {
      await expect(createWorktree(workspace, context, 'topic', { from: 'missing-base' })).rejects.toThrow(
        new UserError('source branch point does not exist: missing-base'),
      )
    })
  })

  it('does not create a directory when the requested source branch point does not exist', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      await expect(createWorktree(workspace, context, 'topic', { from: 'missing-base' })).rejects.toThrow(UserError)

      await expect(pathExists(path.join(rootPath, 'topic'))).resolves.toBe(false)
    })
  })

  it('creates a new worktree from the requested commit-ish', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await git(['branch', 'seed'], repoPath)
      await commitFile(repoPath, 'README.md', 'initial\nsecond\n', 'second')

      await createWorktree(workspace, context, 'topic', { from: 'seed' })

      const [worktreeHead, seedHead] = await Promise.all([
        git(['rev-parse', 'HEAD'], path.join(rootPath, 'topic')),
        git(['rev-parse', 'seed'], repoPath),
      ])

      expect(worktreeHead).toBe(seedHead)
    })
  })
})

describe('worktree creation relative worktrees directory', () => {
  it('resolves a relative worktrees directory from the linked worktree root', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', '../trees')
      const alphaPath = await createWorktree(workspace, context, 'alpha')

      const alphaWorkspace = await resolveRepositoryWorkspace(alphaPath)
      const betaPath = await createWorktree(alphaWorkspace, createTestExecutionContext(alphaPath).context, 'beta')
      const expectedBetaPath = path.join(rootPath, 'trees', 'trees', 'beta')

      expect(betaPath).toBe(expectedBetaPath)
      await expect(pathExists(expectedBetaPath)).resolves.toBe(true)
    })
  })

  it('creates worktrees from the main repository inside a relative worktrees directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath, context, workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', '../trees')

      const alphaPath = await createWorktree(workspace, context, 'alpha')
      const expectedPath = path.join(rootPath, 'trees', 'alpha')

      expect(alphaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(pathExists(path.join(repoPath, 'trees', 'alpha'))).resolves.toBe(false)
    })
  })

  it('resolves a relative worktrees directory from the main worktree root even in nested subdirectories', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const nestedDir = path.join(repoPath, 'sub', 'dir')
      await fs.mkdir(nestedDir, { recursive: true })
      await setConfigValue(workspace, 'worktrees.dir', '../trees')

      const nestedWorkspace = await resolveRepositoryWorkspace(nestedDir)
      const alphaPath = await createWorktree(nestedWorkspace, createTestExecutionContext(nestedDir).context, 'alpha')
      const expectedPath = path.join(rootPath, 'trees', 'alpha')

      expect(alphaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(pathExists(path.join(repoPath, 'sub', 'trees', 'alpha'))).resolves.toBe(false)
    })
  })
})

describe('worktree creation absolute worktrees directory', () => {
  it('creates worktrees from the main repository inside an absolute worktrees directory', async () => {
    await withTempRepo(async ({ rootPath, context, workspace }) => {
      const absoluteDir = path.join(rootPath, 'abs-trees')
      await fs.mkdir(absoluteDir, { recursive: true })
      await setConfigValue(workspace, 'worktrees.dir', absoluteDir)

      const alphaPath = await createWorktree(workspace, context, 'alpha')
      const expectedPath = path.join(absoluteDir, 'alpha')

      expect(alphaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
    })
  })
})
