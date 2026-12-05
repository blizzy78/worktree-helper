import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue, setConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
import { resolveRepositoryWorkspace } from '../src/git.js'
import { createWorktree } from '../src/worktrees.js'
import {
  commitFile,
  createOutputCapture,
  git,
  pathExists,
  readTextFile,
  withTempRepo,
  writeTextFile,
} from './helpers.js'

describe('worktree creation basics', () => {
  it('returns the new worktree path', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const createdPath = await createWorktree(workspace, 'feature/demo')

      expect(createdPath).toBe(path.join(rootPath, 'feature/demo'))
    })
  })

  it('creates the new worktree directory', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      await createWorktree(workspace, 'feature/demo')

      await expect(pathExists(path.join(rootPath, 'feature/demo'))).resolves.toBe(true)
    })
  })

  it('checks out the requested branch in the new worktree', async () => {
    await withTempRepo(async ({ workspace }) => {
      const createdPath = await createWorktree(workspace, 'feature/demo')

      await expect(git(['branch', '--show-current'], createdPath)).resolves.toBe('feature/demo')
    })
  })

  it('branches from the current HEAD when from is omitted', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      const createdPath = await createWorktree(workspace, 'feature/demo')

      const [worktreeHead, sourceHead] = await Promise.all([
        git(['rev-parse', 'HEAD'], createdPath),
        git(['rev-parse', 'HEAD'], repoPath),
      ])

      expect(worktreeHead).toBe(sourceHead)
    })
  })

  it('fails when the branch name is invalid', async () => {
    await withTempRepo(async ({ workspace }) => {
      await expect(createWorktree(workspace, 'bad..branch')).rejects.toThrow(
        new UserError('invalid branch name: bad..branch'),
      )
    })
  })

  it('fails when the branch already exists', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await git(['branch', 'alpha'], repoPath)

      await expect(createWorktree(workspace, 'alpha')).rejects.toThrow(
        new UserError('local branch already exists: alpha'),
      )
    })
  })

  it('does not create a directory when the branch already exists', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await git(['branch', 'alpha'], repoPath)

      await expect(createWorktree(workspace, 'alpha')).rejects.toThrow(UserError)

      await expect(pathExists(path.join(rootPath, 'alpha'))).resolves.toBe(false)
    })
  })

  it('does not copy files when no copy.include patterns are configured', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')

      await createWorktree(workspace, 'alpha')

      await expect(pathExists(path.join(rootPath, 'alpha', 'notes.local'))).resolves.toBe(false)
    })
  })
})

describe('worktree creation post-create hooks', () => {
  it('stays silent when no post-create hooks are configured', async () => {
    await withTempRepo(async ({ workspace }) => {
      const capture = createOutputCapture()

      await createWorktree(workspace, 'alpha', capture.output)

      expect(capture.stdout).toBe('')
    })
  })

  it('runs post-create hooks from the new worktree directory', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      await addConfigValue(workspace, 'hook.post-create', 'pwd > hook-pwd')
      const capture = createOutputCapture()

      await createWorktree(workspace, 'alpha', capture.output)

      const worktreePath = path.join(rootPath, 'alpha')
      await expect(readTextFile(path.join(worktreePath, 'hook-pwd'))).resolves.toBe(`${worktreePath}\n`)
    })
  })

  it('runs post-create hooks in configured order', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      await addConfigValue(workspace, 'hook.post-create', 'echo first >> hook-output')
      await addConfigValue(workspace, 'hook.post-create', 'echo second >> hook-output')
      const capture = createOutputCapture()

      await createWorktree(workspace, 'alpha', capture.output)

      await expect(readTextFile(path.join(rootPath, 'alpha', 'hook-output'))).resolves.toBe('first\nsecond\n')
    })
  })

  it('executes post-create hooks with bash', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      await addConfigValue(workspace, 'hook.post-create', '[[ -n "$BASH_VERSION" ]] && echo bash > shell-kind')
      const capture = createOutputCapture()

      await createWorktree(workspace, 'alpha', capture.output)

      await expect(readTextFile(path.join(rootPath, 'alpha', 'shell-kind'))).resolves.toBe('bash\n')
    })
  })

  it('writes progress output when running post-create hooks', async () => {
    await withTempRepo(async ({ workspace }) => {
      await addConfigValue(workspace, 'hook.post-create', 'true')
      const capture = createOutputCapture()

      await createWorktree(workspace, 'alpha', capture.output)

      expect(capture.stdout).toContain('Running post-create hooks')
    })
  })

  it('copies configured files before running post-create hooks', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await writeTextFile(path.join(repoPath, 'settings.local'), 'local-settings\n')
      await addConfigValue(workspace, 'copy.include', 'settings.local')
      await addConfigValue(workspace, 'hook.post-create', 'cat settings.local > hook-settings')
      const capture = createOutputCapture()

      await createWorktree(workspace, 'alpha', capture.output)

      await expect(readTextFile(path.join(rootPath, 'alpha', 'hook-settings'))).resolves.toBe('local-settings\n')
    })
  })
})

describe('worktree creation copy files hook output', () => {
  it('writes copy progress and completion summary before post-create hook output', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await writeTextFile(path.join(repoPath, 'settings.local'), 'local-settings\n')
      await addConfigValue(workspace, 'copy.include', 'settings.local')
      await addConfigValue(workspace, 'hook.post-create', 'echo hook-done')
      const capture = createOutputCapture()

      await createWorktree(workspace, 'alpha', capture.output)

      const worktreePath = path.join(rootPath, 'alpha')
      expect(capture.stdout).toBe(
        `Copying files\nCopied 1 file to ${worktreePath}\nRunning post-create hooks\nhook-done\n`,
      )
    })
  })

  it('writes copy progress and completion summary when copy.include matches nothing', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      await addConfigValue(workspace, 'copy.include', 'missing.local')
      const capture = createOutputCapture()

      await createWorktree(workspace, 'alpha', capture.output)

      const worktreePath = path.join(rootPath, 'alpha')
      expect(capture.stdout).toBe(`Copying files\nCopied 0 files to ${worktreePath}\n`)
    })
  })

  it('stays silent when only copy.exclude is configured', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await writeTextFile(path.join(repoPath, 'settings.local'), 'local-settings\n')
      await addConfigValue(workspace, 'copy.exclude', '*.local')
      const capture = createOutputCapture()

      await createWorktree(workspace, 'alpha', capture.output)

      expect(capture.stdout).toBe('')
    })
  })

  it('uses the logical worktree path in the copy completion summary when worktrees.dir traverses a symlink', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const realTreesDir = path.join(rootPath, 'real-trees')
      const linkedTreesDir = path.join(rootPath, 'linked-trees')
      await fs.mkdir(realTreesDir, { recursive: true })
      await fs.symlink(realTreesDir, linkedTreesDir)
      await writeTextFile(path.join(repoPath, 'settings.local'), 'local-settings\n')
      await setConfigValue(workspace, 'worktrees.dir', linkedTreesDir)
      await addConfigValue(workspace, 'copy.include', 'settings.local')
      const capture = createOutputCapture()

      await createWorktree(workspace, 'alpha', capture.output)

      const expectedLogicalPath = path.join(linkedTreesDir, 'alpha')
      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${expectedLogicalPath}\n`)
    })
  })
})

describe('worktree creation post-create hook output and failures', () => {
  it('fails when a post-create hook command exits non-zero', async () => {
    await withTempRepo(async ({ workspace }) => {
      await addConfigValue(workspace, 'hook.post-create', 'exit 7')
      const capture = createOutputCapture()

      await expect(createWorktree(workspace, 'alpha', capture.output)).rejects.toThrow(
        new UserError('post-create hook failed with exit code 7: exit 7'),
      )
    })
  })

  it('mirrors post-create hook stdout before a later hook fails', async () => {
    await withTempRepo(async ({ workspace }) => {
      await addConfigValue(workspace, 'hook.post-create', 'echo before-fail')
      await addConfigValue(workspace, 'hook.post-create', 'exit 7')
      const capture = createOutputCapture()

      await expect(createWorktree(workspace, 'alpha', capture.output)).rejects.toThrow(UserError)

      expect(capture.stdout).toContain('before-fail')
    })
  })

  it('mirrors post-create hook stderr output', async () => {
    await withTempRepo(async ({ workspace }) => {
      await addConfigValue(workspace, 'hook.post-create', 'echo hook-warning >&2')
      const capture = createOutputCapture()

      await createWorktree(workspace, 'alpha', capture.output)

      expect(capture.stderr).toContain('hook-warning')
    })
  })
})

describe('worktree creation source revisions', () => {
  it('fails when the requested source branch point does not exist', async () => {
    await withTempRepo(async ({ workspace }) => {
      await expect(createWorktree(workspace, 'topic', { from: 'missing-base' })).rejects.toThrow(
        new UserError('source branch point does not exist: missing-base'),
      )
    })
  })

  it('does not create a directory when the requested source branch point does not exist', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      await expect(createWorktree(workspace, 'topic', { from: 'missing-base' })).rejects.toThrow(UserError)

      await expect(pathExists(path.join(rootPath, 'topic'))).resolves.toBe(false)
    })
  })

  it('creates a new worktree from the requested commit-ish', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await git(['branch', 'seed'], repoPath)
      await commitFile(repoPath, 'README.md', 'initial\nsecond\n', 'second')

      await createWorktree(workspace, 'topic', { from: 'seed' })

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
    await withTempRepo(async ({ rootPath, workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', '../trees')
      const alphaPath = await createWorktree(workspace, 'alpha')

      const alphaWorkspace = await resolveRepositoryWorkspace(alphaPath)
      const betaPath = await createWorktree(alphaWorkspace, 'beta')
      const expectedBetaPath = path.join(rootPath, 'trees', 'trees', 'beta')

      expect(betaPath).toBe(expectedBetaPath)
      await expect(pathExists(expectedBetaPath)).resolves.toBe(true)
    })
  })

  it('creates worktrees from the main repository inside a relative worktrees directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', '../trees')

      const alphaPath = await createWorktree(workspace, 'alpha')
      const expectedPath = path.join(rootPath, 'trees', 'alpha')

      expect(alphaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(pathExists(path.join(repoPath, 'trees', 'alpha'))).resolves.toBe(false)
    })
  })

  it('resolves a relative worktrees directory from the linked worktree root even in nested subdirectories', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', '../trees')
      const alphaPath = await createWorktree(workspace, 'alpha')
      const nestedDir = path.join(alphaPath, 'deep', 'nested')
      await fs.mkdir(nestedDir, { recursive: true })

      const nestedWorkspace = await resolveRepositoryWorkspace(nestedDir)
      const betaPath = await createWorktree(nestedWorkspace, 'beta')
      const expectedPath = path.join(rootPath, 'trees', 'trees', 'beta')

      expect(betaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(pathExists(path.join(alphaPath, 'deep', 'trees', 'beta'))).resolves.toBe(false)
    })
  })

  it('resolves a relative worktrees directory from the main worktree root even in nested subdirectories', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const nestedDir = path.join(repoPath, 'sub', 'dir')
      await fs.mkdir(nestedDir, { recursive: true })
      await setConfigValue(workspace, 'worktrees.dir', '../trees')

      const nestedWorkspace = await resolveRepositoryWorkspace(nestedDir)
      const alphaPath = await createWorktree(nestedWorkspace, 'alpha')
      const expectedPath = path.join(rootPath, 'trees', 'alpha')

      expect(alphaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(pathExists(path.join(repoPath, 'sub', 'trees', 'alpha'))).resolves.toBe(false)
    })
  })
})

describe('worktree creation absolute worktrees directory', () => {
  it('creates worktrees inside an absolute worktrees directory from inside a linked worktree', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const absoluteDir = path.join(rootPath, 'abs-trees')
      await fs.mkdir(absoluteDir, { recursive: true })
      await setConfigValue(workspace, 'worktrees.dir', absoluteDir)
      const alphaPath = await createWorktree(workspace, 'alpha')

      const alphaWorkspace = await resolveRepositoryWorkspace(alphaPath)
      const betaPath = await createWorktree(alphaWorkspace, 'beta')
      const expectedPath = path.join(absoluteDir, 'beta')

      expect(betaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
    })
  })

  it('creates worktrees from the main repository inside an absolute worktrees directory', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const absoluteDir = path.join(rootPath, 'abs-trees')
      await fs.mkdir(absoluteDir, { recursive: true })
      await setConfigValue(workspace, 'worktrees.dir', absoluteDir)

      const alphaPath = await createWorktree(workspace, 'alpha')
      const expectedPath = path.join(absoluteDir, 'alpha')

      expect(alphaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
    })
  })
})
