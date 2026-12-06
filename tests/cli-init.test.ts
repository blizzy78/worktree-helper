import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { addConfigValue } from '../src/config.js'
import { git, invokeCLI, pathExists, readTextFile, withTempDir, withTempRepo, writeTextFile } from './helpers.js'

describe('wth init worktree initialization', () => {
  it('initializes an existing linked worktree with configured copies and post-create hooks', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const featurePath = path.join(rootPath, 'feature')
      await writeTextFile(path.join(repoPath, '.env.local'), 'TOKEN=secret\n')
      await addConfigValue(workspace, 'copy.include', '.env.local')
      await addConfigValue(workspace, 'hook.post-create', 'cat .env.local > hook-saw.txt')
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)

      const result = await invokeCLI(['init', '-f', 'main'], featurePath)

      expect(result.exitCode).toBe(0)
      expect(result.stderr).toBe('')
      expect(result.stdout).toContain('Copying files\n')
      expect(result.stdout).toContain(`Copied 1 file to ${featurePath}\n`)
      expect(result.stdout).toContain('Running post-create hooks\n')
      expect(result.stdout.endsWith('Initialized worktree from main\n')).toBe(true)
      await expect(readTextFile(path.join(featurePath, '.env.local'))).resolves.toBe('TOKEN=secret\n')
      await expect(readTextFile(path.join(featurePath, 'hook-saw.txt'))).resolves.toBe('TOKEN=secret\n')
    })
  })

  it('targets the current worktree root when invoked from a nested subdirectory', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const featurePath = path.join(rootPath, 'feature')
      const nestedDirectory = path.join(featurePath, 'packages', 'app')
      await writeTextFile(path.join(repoPath, '.env.local'), 'NESTED=1\n')
      await addConfigValue(workspace, 'copy.include', '.env.local')
      await addConfigValue(workspace, 'hook.post-create', 'pwd > hook-cwd.txt')
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)
      await fs.mkdir(nestedDirectory, { recursive: true })

      const result = await invokeCLI(['init', '--from', 'main'], nestedDirectory)

      expect(result.exitCode).toBe(0)
      await expect(readTextFile(path.join(featurePath, '.env.local'))).resolves.toBe('NESTED=1\n')
      await expect(readTextFile(path.join(featurePath, 'hook-cwd.txt'))).resolves.toBe(`${featurePath}\n`)
    })
  })

  it('initializes a detached-HEAD worktree', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const detachedPath = path.join(rootPath, 'detached')
      await writeTextFile(path.join(repoPath, '.env.local'), 'DETACHED=1\n')
      await addConfigValue(workspace, 'copy.include', '.env.local')
      await git(['worktree', 'add', '--detach', detachedPath], repoPath)

      const result = await invokeCLI(['init', '-f', 'main'], detachedPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout.endsWith('Initialized worktree from main\n')).toBe(true)
      await expect(readTextFile(path.join(detachedPath, '.env.local'))).resolves.toBe('DETACHED=1\n')
    })
  })

  it('initializes the main worktree from a linked worktree', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const sourcePath = path.join(rootPath, 'source')
      await git(['worktree', 'add', '-b', 'source', sourcePath], repoPath)
      await writeTextFile(path.join(sourcePath, '.env.local'), 'FROM_LINKED=1\n')
      await addConfigValue(workspace, 'copy.include', '.env.local')

      const result = await invokeCLI(['init', '-f', 'source'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout.endsWith('Initialized worktree from source\n')).toBe(true)
      await expect(readTextFile(path.join(repoPath, '.env.local'))).resolves.toBe('FROM_LINKED=1\n')
    })
  })
})

describe('wth init candidate selection', () => {
  it('accepts variadic --from values and selects the first suitable candidate', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const secondaryPath = path.join(rootPath, 'secondary')
      const featurePath = path.join(rootPath, 'feature')
      await git(['worktree', 'add', '-b', 'secondary', secondaryPath], repoPath)
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)

      const result = await invokeCLI(['init', '-f', 'missing', 'secondary', 'main'], featurePath)

      expect(result.exitCode).toBe(0)
      expect(result.stderr).toBe('')
      expect(result.stdout).toBe('Initialized worktree from secondary\n')
    })
  })

  it('accepts repeated --from options in priority order', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const secondaryPath = path.join(rootPath, 'secondary')
      const featurePath = path.join(rootPath, 'feature')
      await git(['worktree', 'add', '-b', 'secondary', secondaryPath], repoPath)
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)

      const result = await invokeCLI(['init', '-f', 'missing', '-f', 'main', '-f', 'secondary'], featurePath)

      expect(result.exitCode).toBe(0)
      expect(result.stderr).toBe('')
      expect(result.stdout).toBe('Initialized worktree from main\n')
    })
  })

  it('stops evaluating remaining candidates once a suitable source worktree wins', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const featurePath = path.join(rootPath, 'feature')
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)

      const result = await invokeCLI(['init', '-f', 'main', 'feature'], featurePath)

      expect(result.exitCode).toBe(0)
      expect(result.stderr).toBe('')
      expect(result.stdout).toBe('Initialized worktree from main\n')
    })
  })

  it('silently ignores local branches without a worktree', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const featurePath = path.join(rootPath, 'feature')
      await git(['branch', 'no-worktree'], repoPath)
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)

      const result = await invokeCLI(['init', '-f', 'no-worktree', 'main'], featurePath)

      expect(result.exitCode).toBe(0)
      expect(result.stderr).toBe('')
      expect(result.stdout).toBe('Initialized worktree from main\n')
    })
  })

  it('silently ignores unborn orphan branches without a local ref', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const orphanPath = path.join(rootPath, 'orphan')
      const featurePath = path.join(rootPath, 'feature')
      await git(['worktree', 'add', '--orphan', '-b', 'orphan', orphanPath], repoPath)
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)

      const result = await invokeCLI(['init', '-f', 'orphan', 'main'], featurePath)

      expect(result.exitCode).toBe(0)
      expect(result.stderr).toBe('')
      expect(result.stdout).toBe('Initialized worktree from main\n')
    })
  })

  it('silently ignores prunable worktrees whose directories are missing on disk', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const stalePath = path.join(rootPath, 'stale')
      const featurePath = path.join(rootPath, 'feature')
      await git(['worktree', 'add', '-b', 'stale', stalePath], repoPath)
      await fs.rm(stalePath, { force: true, recursive: true })
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)

      const result = await invokeCLI(['init', '-f', 'stale', 'main'], featurePath)

      expect(result.exitCode).toBe(0)
      expect(result.stderr).toBe('')
      expect(result.stdout).toBe('Initialized worktree from main\n')
    })
  })
})

describe('wth init candidate warnings and overlap checks', () => {
  it('warns and skips a candidate matching the current worktree branch', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const featurePath = path.join(rootPath, 'feature')
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)

      const result = await invokeCLI(['init', '-f', 'feature', 'main'], featurePath)

      expect(result.exitCode).toBe(0)
      expect(result.stderr).toMatch(/^warning: .*feature/u)
      expect(result.stdout).toBe('Initialized worktree from main\n')
    })
  })

  it('warns and skips a candidate worktree nested inside the current worktree root', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const nestedPath = path.join(repoPath, 'nested-wt')
      const siblingPath = path.join(rootPath, 'sibling')
      await git(['worktree', 'add', '-b', 'nested', nestedPath], repoPath)
      await git(['worktree', 'add', '-b', 'sibling', siblingPath], repoPath)

      const result = await invokeCLI(['init', '-f', 'nested', 'sibling'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stderr).toMatch(/^warning: .*nested/u)
      expect(result.stdout).toBe('Initialized worktree from sibling\n')
    })
  })

  it('warns and skips an ancestor candidate worktree overlapping the current worktree root', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const nestedPath = path.join(repoPath, 'nested-wt')
      const siblingPath = path.join(rootPath, 'sibling')
      await git(['worktree', 'add', '-b', 'nested', nestedPath], repoPath)
      await git(['worktree', 'add', '-b', 'sibling', siblingPath], repoPath)

      const result = await invokeCLI(['init', '-f', 'main', 'sibling'], nestedPath)

      expect(result.exitCode).toBe(0)
      expect(result.stderr).toMatch(/^warning: .*main/u)
      expect(result.stdout).toBe('Initialized worktree from sibling\n')
    })
  })

  it('warns and skips a symlinked overlapping candidate worktree', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const nestedDir = path.join(repoPath, 'nested-parent')
      const symlinkToNestedDir = path.join(rootPath, 'nested-link')
      const nestedViaSymlinkPath = path.join(symlinkToNestedDir, 'linked-wt')
      const siblingPath = path.join(rootPath, 'sibling')
      await fs.mkdir(nestedDir, { recursive: true })
      await fs.symlink(nestedDir, symlinkToNestedDir)
      await git(['worktree', 'add', '-b', 'linked', nestedViaSymlinkPath], repoPath)
      await git(['worktree', 'add', '-b', 'sibling', siblingPath], repoPath)

      const result = await invokeCLI(['init', '-f', 'linked', 'sibling'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stderr).toMatch(/^warning: .*linked/u)
      expect(result.stdout).toBe('Initialized worktree from sibling\n')
    })
  })

  it('deduplicates repeated candidate branches in first-seen order', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const featurePath = path.join(rootPath, 'feature')
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)

      const result = await invokeCLI(['init', '-f', 'feature', 'feature', 'main', 'feature'], featurePath)
      const warningLines = result.stderr.trim().split('\n')

      expect(result.exitCode).toBe(0)
      expect(warningLines).toHaveLength(1)
      expect(warningLines[0]).toMatch(/^warning: .*feature/u)
      expect(result.stdout).toBe('Initialized worktree from main\n')
    })
  })
})

describe('wth init errors and hook behavior', () => {
  it('fails when no candidate resolves to a suitable source worktree', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const featurePath = path.join(rootPath, 'feature')
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)

      const result = await invokeCLI(['init', '-f', 'missing', 'feature'], featurePath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('warning: ')
      expect(result.stderr).toContain('no suitable source worktree found')
      expect(result.stdout).toBe('')
    })
  })

  it('fails repository preflight inside a bare repository', async () => {
    await withTempDir(async (rootPath) => {
      const bareRepoPath = path.join(rootPath, 'bare.git')
      await git(['init', '--bare', bareRepoPath], rootPath)

      const result = await invokeCLI(['init', '-f', 'main'], bareRepoPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('current working directory is not inside a git repository')
    })
  })

  it('fails repository preflight inside a .git directory', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const result = await invokeCLI(['init', '-f', 'main'], path.join(repoPath, '.git'))

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('current working directory is not inside a git repository')
    })
  })

  it('validates repository configuration eagerly before emitting warnings or modifying files', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const featurePath = path.join(rootPath, 'feature')
      await writeTextFile(path.join(repoPath, '.env.local'), 'SHOULD_NOT_COPY=1\n')
      await addConfigValue(workspace, 'copy.include', '.env.local')
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-a'])
      await workspace.runGit(['config', '--local', '--add', 'wth.worktrees.dir', '../trees-b'])

      const result = await invokeCLI(['init', '-f', 'feature', 'main'], featurePath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain(
        'configuration property is single-valued and has multiple entries: wth.worktrees.dir',
      )
      expect(result.stderr).not.toContain('warning: ')
      expect(result.stdout).toBe('')
      await expect(pathExists(path.join(featurePath, '.env.local'))).resolves.toBe(false)
    })
  })

  it('stops further post-create hooks and omits the success line when a hook fails', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const featurePath = path.join(rootPath, 'feature')
      await addConfigValue(workspace, 'hook.post-create', 'echo first > ran-first.txt')
      await addConfigValue(workspace, 'hook.post-create', 'exit 7')
      await addConfigValue(workspace, 'hook.post-create', 'echo third > ran-third.txt')
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)

      const result = await invokeCLI(['init', '-f', 'main'], featurePath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('post-create hook failed with exit code 7: exit 7')
      expect(result.stdout).not.toContain('Initialized worktree from main')
      await expect(pathExists(path.join(featurePath, 'ran-first.txt'))).resolves.toBe(true)
      await expect(pathExists(path.join(featurePath, 'ran-third.txt'))).resolves.toBe(false)
    })
  })
})

describe('wth init copy behavior', () => {
  it('applies copy exclude patterns recursively during init', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const featurePath = path.join(rootPath, 'feature')
      await writeTextFile(path.join(repoPath, 'config', 'keep.txt'), 'kept\n')
      await writeTextFile(path.join(repoPath, 'config', 'skip.log'), 'ignored\n')
      await addConfigValue(workspace, 'copy.include', 'config')
      await addConfigValue(workspace, 'copy.exclude', '**/*.log')
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)

      const result = await invokeCLI(['init', '-f', 'main'], featurePath)

      expect(result.exitCode).toBe(0)
      await expect(readTextFile(path.join(featurePath, 'config', 'keep.txt'))).resolves.toBe('kept\n')
      await expect(pathExists(path.join(featurePath, 'config', 'skip.log'))).resolves.toBe(false)
    })
  })

  it('preserves symlinks literally during init', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const featurePath = path.join(rootPath, 'feature')
      await writeTextFile(path.join(repoPath, 'config', 'keep.txt'), 'kept\n')
      await fs.symlink('keep.txt', path.join(repoPath, 'config', 'link.txt'))
      await addConfigValue(workspace, 'copy.include', 'config')
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)

      const result = await invokeCLI(['init', '-f', 'main'], featurePath)

      expect(result.exitCode).toBe(0)
      const linkStats = await fs.lstat(path.join(featurePath, 'config', 'link.txt'))
      expect(linkStats.isSymbolicLink()).toBe(true)
      await expect(fs.readlink(path.join(featurePath, 'config', 'link.txt'))).resolves.toBe('keep.txt')
    })
  })

  it('overwrites existing files at matched paths during init', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const featurePath = path.join(rootPath, 'feature')
      await writeTextFile(path.join(repoPath, 'config', 'keep.txt'), 'new-value\n')
      await addConfigValue(workspace, 'copy.include', 'config')
      await git(['worktree', 'add', '-b', 'feature', featurePath], repoPath)
      await writeTextFile(path.join(featurePath, 'config', 'keep.txt'), 'old-value\n')

      const result = await invokeCLI(['init', '-f', 'main'], featurePath)

      expect(result.exitCode).toBe(0)
      await expect(readTextFile(path.join(featurePath, 'config', 'keep.txt'))).resolves.toBe('new-value\n')
    })
  })
})
