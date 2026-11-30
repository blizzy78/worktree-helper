import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue, setConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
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
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const createdPath = await createWorktree('feature/demo', { cwd: repoPath })

      expect(createdPath).toBe(path.join(rootPath, 'feature/demo'))
    })
  })

  it('creates the new worktree directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await createWorktree('feature/demo', { cwd: repoPath })

      await expect(pathExists(path.join(rootPath, 'feature/demo'))).resolves.toBe(true)
    })
  })

  it('checks out the requested branch in the new worktree', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const createdPath = await createWorktree('feature/demo', { cwd: repoPath })

      await expect(git(['branch', '--show-current'], createdPath)).resolves.toBe('feature/demo')
    })
  })

  it('branches from the current HEAD when from is omitted', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const createdPath = await createWorktree('feature/demo', { cwd: repoPath })

      const [worktreeHead, sourceHead] = await Promise.all([
        git(['rev-parse', 'HEAD'], createdPath),
        git(['rev-parse', 'HEAD'], repoPath),
      ])

      expect(worktreeHead).toBe(sourceHead)
    })
  })

  it('fails when the branch name is invalid', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(createWorktree('bad..branch', { cwd: repoPath })).rejects.toThrow(
        new UserError('invalid branch name: bad..branch'),
      )
    })
  })

  it('fails when the branch already exists', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await git(['branch', 'alpha'], repoPath)

      await expect(createWorktree('alpha', { cwd: repoPath })).rejects.toThrow(
        new UserError('local branch already exists: alpha'),
      )
    })
  })

  it('does not create a directory when the branch already exists', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await git(['branch', 'alpha'], repoPath)

      await expect(createWorktree('alpha', { cwd: repoPath })).rejects.toThrow(UserError)

      await expect(pathExists(path.join(rootPath, 'alpha'))).resolves.toBe(false)
    })
  })

  it('does not copy files when no copy.include patterns are configured', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'notes.local'), 'local\n')

      await createWorktree('alpha', { cwd: repoPath })

      await expect(pathExists(path.join(rootPath, 'alpha', 'notes.local'))).resolves.toBe(false)
    })
  })
})

describe('worktree creation post-create hooks', () => {
  it('stays silent when no post-create hooks are configured', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', capture.context)

      expect(capture.stdout).toBe('')
    })
  })

  it('runs post-create hooks from the new worktree directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await addConfigValue('hook.post-create', 'pwd > hook-pwd', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', capture.context)

      const worktreePath = path.join(rootPath, 'alpha')
      await expect(readTextFile(path.join(worktreePath, 'hook-pwd'))).resolves.toBe(`${worktreePath}\n`)
    })
  })

  it('runs post-create hooks in configured order', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await addConfigValue('hook.post-create', 'echo first >> hook-output', repoPath)
      await addConfigValue('hook.post-create', 'echo second >> hook-output', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', capture.context)

      await expect(readTextFile(path.join(rootPath, 'alpha', 'hook-output'))).resolves.toBe('first\nsecond\n')
    })
  })

  it('executes post-create hooks with bash', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await addConfigValue('hook.post-create', '[[ -n "$BASH_VERSION" ]] && echo bash > shell-kind', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', capture.context)

      await expect(readTextFile(path.join(rootPath, 'alpha', 'shell-kind'))).resolves.toBe('bash\n')
    })
  })

  it('writes progress output when running post-create hooks', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await addConfigValue('hook.post-create', 'true', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', capture.context)

      expect(capture.stdout).toContain('Running post-create hooks')
    })
  })

  it('copies configured files before running post-create hooks', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'settings.local'), 'local-settings\n')
      await addConfigValue('copy.include', 'settings.local', repoPath)
      await addConfigValue('hook.post-create', 'cat settings.local > hook-settings', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', capture.context)

      await expect(readTextFile(path.join(rootPath, 'alpha', 'hook-settings'))).resolves.toBe('local-settings\n')
    })
  })
})

describe('worktree creation copy files hook output', () => {
  it('writes copy progress and completion summary before post-create hook output', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await writeTextFile(path.join(repoPath, 'settings.local'), 'local-settings\n')
      await addConfigValue('copy.include', 'settings.local', repoPath)
      await addConfigValue('hook.post-create', 'echo hook-done', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', capture.context)

      const worktreePath = path.join(rootPath, 'alpha')
      expect(capture.stdout).toBe(
        `Copying files\nCopied 1 file to ${worktreePath}\nRunning post-create hooks\nhook-done\n`,
      )
    })
  })

  it('writes copy progress and completion summary when copy.include matches nothing', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await addConfigValue('copy.include', 'missing.local', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', capture.context)

      const worktreePath = path.join(rootPath, 'alpha')
      expect(capture.stdout).toBe(`Copying files\nCopied 0 files to ${worktreePath}\n`)
    })
  })

  it('stays silent when only copy.exclude is configured', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await writeTextFile(path.join(repoPath, 'settings.local'), 'local-settings\n')
      await addConfigValue('copy.exclude', '*.local', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', capture.context)

      expect(capture.stdout).toBe('')
    })
  })

  it('uses the logical worktree path in the copy completion summary when worktrees.dir traverses a symlink', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const realTreesDir = path.join(rootPath, 'real-trees')
      const linkedTreesDir = path.join(rootPath, 'linked-trees')
      await fs.mkdir(realTreesDir, { recursive: true })
      await fs.symlink(realTreesDir, linkedTreesDir)
      await writeTextFile(path.join(repoPath, 'settings.local'), 'local-settings\n')
      await setConfigValue('worktrees.dir', linkedTreesDir, repoPath)
      await addConfigValue('copy.include', 'settings.local', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', capture.context)

      const expectedLogicalPath = path.join(linkedTreesDir, 'alpha')
      expect(capture.stdout).toBe(`Copying files\nCopied 1 file to ${expectedLogicalPath}\n`)
    })
  })
})

describe('worktree creation post-create hook output and failures', () => {
  it('fails when a post-create hook command exits non-zero', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await addConfigValue('hook.post-create', 'exit 7', repoPath)
      const capture = createOutputCapture(repoPath)

      await expect(createWorktree('alpha', capture.context)).rejects.toThrow(
        new UserError('post-create hook failed with exit code 7: exit 7'),
      )
    })
  })

  it('mirrors post-create hook stdout before a later hook fails', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await addConfigValue('hook.post-create', 'echo before-fail', repoPath)
      await addConfigValue('hook.post-create', 'exit 7', repoPath)
      const capture = createOutputCapture(repoPath)

      await expect(createWorktree('alpha', capture.context)).rejects.toThrow(UserError)

      expect(capture.stdout).toContain('before-fail')
    })
  })

  it('mirrors post-create hook stderr output', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await addConfigValue('hook.post-create', 'echo hook-warning >&2', repoPath)
      const capture = createOutputCapture(repoPath)

      await createWorktree('alpha', capture.context)

      expect(capture.stderr).toContain('hook-warning')
    })
  })
})

describe('worktree creation source revisions', () => {
  it('fails when the requested source branch point does not exist', async () => {
    await withTempRepo(async ({ repoPath }) => {
      await expect(createWorktree('topic', { cwd: repoPath, from: 'missing-base' })).rejects.toThrow(
        new UserError('source branch point does not exist: missing-base'),
      )
    })
  })

  it('does not create a directory when the requested source branch point does not exist', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await expect(createWorktree('topic', { cwd: repoPath, from: 'missing-base' })).rejects.toThrow(UserError)

      await expect(pathExists(path.join(rootPath, 'topic'))).resolves.toBe(false)
    })
  })

  it('creates a new worktree from the requested commit-ish', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await git(['branch', 'seed'], repoPath)
      await commitFile(repoPath, 'README.md', 'initial\nsecond\n', 'second')

      await createWorktree('topic', { cwd: repoPath, from: 'seed' })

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
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await setConfigValue('worktrees.dir', '../trees', repoPath)
      const alphaPath = await createWorktree('alpha', { cwd: repoPath })

      const betaPath = await createWorktree('beta', { cwd: alphaPath })
      const expectedBetaPath = path.join(rootPath, 'trees', 'trees', 'beta')

      expect(betaPath).toBe(expectedBetaPath)
      await expect(pathExists(expectedBetaPath)).resolves.toBe(true)
    })
  })

  it('creates worktrees from the main repository inside a relative worktrees directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await setConfigValue('worktrees.dir', '../trees', repoPath)

      const alphaPath = await createWorktree('alpha', { cwd: repoPath })
      const expectedPath = path.join(rootPath, 'trees', 'alpha')

      expect(alphaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(pathExists(path.join(repoPath, 'trees', 'alpha'))).resolves.toBe(false)
    })
  })

  it('resolves a relative worktrees directory from the linked worktree root even in nested subdirectories', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      await setConfigValue('worktrees.dir', '../trees', repoPath)
      const alphaPath = await createWorktree('alpha', { cwd: repoPath })
      const nestedDir = path.join(alphaPath, 'deep', 'nested')
      await fs.mkdir(nestedDir, { recursive: true })

      const betaPath = await createWorktree('beta', { cwd: nestedDir })
      const expectedPath = path.join(rootPath, 'trees', 'trees', 'beta')

      expect(betaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(pathExists(path.join(alphaPath, 'deep', 'trees', 'beta'))).resolves.toBe(false)
    })
  })

  it('resolves a relative worktrees directory from the main worktree root even in nested subdirectories', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const nestedDir = path.join(repoPath, 'sub', 'dir')
      await fs.mkdir(nestedDir, { recursive: true })
      await setConfigValue('worktrees.dir', '../trees', repoPath)

      const alphaPath = await createWorktree('alpha', { cwd: nestedDir })
      const expectedPath = path.join(rootPath, 'trees', 'alpha')

      expect(alphaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(pathExists(path.join(repoPath, 'sub', 'trees', 'alpha'))).resolves.toBe(false)
    })
  })
})

describe('worktree creation absolute worktrees directory', () => {
  it('creates worktrees inside an absolute worktrees directory from inside a linked worktree', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const absoluteDir = path.join(rootPath, 'abs-trees')
      await fs.mkdir(absoluteDir, { recursive: true })
      await setConfigValue('worktrees.dir', absoluteDir, repoPath)
      const alphaPath = await createWorktree('alpha', { cwd: repoPath })

      const betaPath = await createWorktree('beta', { cwd: alphaPath })
      const expectedPath = path.join(absoluteDir, 'beta')

      expect(betaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
    })
  })

  it('creates worktrees from the main repository inside an absolute worktrees directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const absoluteDir = path.join(rootPath, 'abs-trees')
      await fs.mkdir(absoluteDir, { recursive: true })
      await setConfigValue('worktrees.dir', absoluteDir, repoPath)

      const alphaPath = await createWorktree('alpha', { cwd: repoPath })
      const expectedPath = path.join(absoluteDir, 'alpha')

      expect(alphaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
    })
  })
})
