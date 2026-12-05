import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { addConfigValue, getConfigValues, setConfigValue } from '../src/config.js'
import { UserError } from '../src/errors.js'
import { resolveRepositoryWorkspace } from '../src/git.js'
import { createWorktree } from '../src/worktrees.js'
import {
  branchExists,
  commitFile,
  createOutputCapture,
  git,
  pathExists,
  readTextFile,
  withTempRepo,
  writeTextFile,
} from './helpers.js'

interface TargetDestination {
  dir?: string
  path: string
}

describe('worktree creation explicit directory resolution', () => {
  it('creates a worktree at an exact relative directory from the main worktree root without appending the branch name', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const createdPath = await createWorktree(workspace, 'feature/demo', { dir: '../custom-dir' })
      const expectedPath = path.join(rootPath, 'custom-dir')

      expect(createdPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(git(['branch', '--show-current'], expectedPath)).resolves.toBe('feature/demo')
    })
  })

  it('resolves an explicit relative directory from the main worktree root when invoked in a nested subdirectory', async () => {
    await withTempRepo(async ({ repoPath, rootPath }) => {
      const nestedDir = path.join(repoPath, 'sub', 'dir')
      await fs.mkdir(nestedDir, { recursive: true })

      const nestedWorkspace = await resolveRepositoryWorkspace(nestedDir)
      const createdPath = await createWorktree(nestedWorkspace, 'alpha', { dir: '../custom-dir' })
      const expectedPath = path.join(rootPath, 'custom-dir')

      expect(createdPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(pathExists(path.join(repoPath, 'sub', 'custom-dir'))).resolves.toBe(false)
    })
  })

  it('resolves an explicit relative directory from the linked worktree root', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const alphaPath = await createWorktree(workspace, 'alpha', { dir: '../linked/alpha' })

      const alphaWorkspace = await resolveRepositoryWorkspace(alphaPath)
      const betaPath = await createWorktree(alphaWorkspace, 'beta', { dir: '../custom-beta' })
      const expectedPath = path.join(rootPath, 'linked', 'custom-beta')

      expect(betaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
    })
  })

  it('resolves an explicit relative directory from the linked worktree root when invoked in a nested subdirectory', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const alphaPath = await createWorktree(workspace, 'alpha', { dir: '../linked/alpha' })
      const nestedDir = path.join(alphaPath, 'deep', 'nested')
      await fs.mkdir(nestedDir, { recursive: true })

      const nestedWorkspace = await resolveRepositoryWorkspace(nestedDir)
      const betaPath = await createWorktree(nestedWorkspace, 'beta', { dir: '../custom-beta' })
      const expectedPath = path.join(rootPath, 'linked', 'custom-beta')

      expect(betaPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(pathExists(path.join(alphaPath, 'deep', 'custom-beta'))).resolves.toBe(false)
    })
  })

  it('creates a worktree at an exact absolute directory from the main worktree', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'exact-alpha')

      const createdPath = await createWorktree(workspace, 'alpha', { dir: targetDir })

      expect(createdPath).toBe(targetDir)
      await expect(pathExists(targetDir)).resolves.toBe(true)
    })
  })

  it('creates a worktree at an exact absolute directory from a linked worktree', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const alphaPath = await createWorktree(workspace, 'alpha')
      const targetDir = path.join(rootPath, 'exact-beta')

      const alphaWorkspace = await resolveRepositoryWorkspace(alphaPath)
      const createdPath = await createWorktree(alphaWorkspace, 'beta', { dir: targetDir })

      expect(createdPath).toBe(targetDir)
      await expect(pathExists(targetDir)).resolves.toBe(true)
    })
  })
})

describe('worktree creation explicit directory behavior', () => {
  it('bypasses configured worktrees.dir when explicit dir is provided', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', '../configured-trees')

      const createdPath = await createWorktree(workspace, 'alpha', { dir: '../override-dir' })
      const expectedPath = path.join(rootPath, 'override-dir')

      expect(createdPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
      await expect(pathExists(path.join(rootPath, 'configured-trees', 'alpha'))).resolves.toBe(false)
    })
  })

  it('does not modify configured worktrees.dir when explicit dir is provided', async () => {
    await withTempRepo(async ({ workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', '../configured-trees')

      await createWorktree(workspace, 'alpha', { dir: '../override-dir' })

      await expect(getConfigValues(workspace, 'worktrees.dir')).resolves.toEqual(['../configured-trees'])
    })
  })

  it('accepts and resolves a whitespace explicit directory name', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const createdPath = await createWorktree(workspace, 'alpha', { dir: '../   ' })
      const expectedPath = path.join(rootPath, '   ')

      expect(createdPath).toBe(expectedPath)
      await expect(pathExists(expectedPath)).resolves.toBe(true)
    })
  })

  it('creates missing parent directories for a nested explicit directory', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'nested', 'parents', 'custom')

      const createdPath = await createWorktree(workspace, 'alpha', { dir: targetDir })

      expect(createdPath).toBe(targetDir)
      await expect(pathExists(targetDir)).resolves.toBe(true)
    })
  })

  it('copies configured files into an explicit directory', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'custom-copied')
      await writeTextFile(path.join(repoPath, 'settings.local'), 'local-settings\n')
      await addConfigValue(workspace, 'copy.include', 'settings.local')
      const capture = createOutputCapture()

      await createWorktree(workspace, 'alpha', { ...capture.output, dir: targetDir })

      await expect(readTextFile(path.join(targetDir, 'settings.local'))).resolves.toBe('local-settings\n')
    })
  })

  it('runs post-create hooks in an explicit directory', async () => {
    await withTempRepo(async ({ rootPath, workspace }) => {
      const targetDir = path.join(rootPath, 'custom-hooked')
      await addConfigValue(workspace, 'hook.post-create', 'pwd > hook-pwd')
      const capture = createOutputCapture()

      await createWorktree(workspace, 'alpha', { ...capture.output, dir: targetDir })

      await expect(readTextFile(path.join(targetDir, 'hook-pwd'))).resolves.toBe(`${targetDir}\n`)
    })
  })

  it('combines explicit directory with a requested source revision', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      await git(['branch', 'seed'], repoPath)
      await commitFile(repoPath, 'README.md', 'initial\nsecond\n', 'second')
      const targetDir = path.join(rootPath, 'seeded-custom')

      await createWorktree(workspace, 'topic', { dir: targetDir, from: 'seed' })

      const [worktreeHead, seedHead] = await Promise.all([
        git(['rev-parse', 'HEAD'], targetDir),
        git(['rev-parse', 'seed'], repoPath),
      ])

      expect(worktreeHead).toBe(seedHead)
    })
  })
})

describe('worktree creation target non-existence guard', () => {
  const destinationModes = [
    [
      'default worktrees directory',
      (rootPath: string) => ({ dir: undefined, path: path.join(rootPath, 'alpha') }) satisfies TargetDestination,
    ],
    [
      'explicit directory',
      (rootPath: string) => {
        const destinationPath = path.join(rootPath, 'custom-existing')
        return { dir: destinationPath, path: destinationPath } satisfies TargetDestination
      },
    ],
  ] as const

  const existingEntryCases = [
    ['regular file', createExistingFile],
    ['empty directory', createExistingEmptyDir],
    ['non-empty directory', createExistingNonEmptyDir],
    ['valid symlink', createExistingValidSymlink],
    ['broken symlink', createExistingBrokenSymlink],
  ] as const

  const existingTargetCases = destinationModes.flatMap(([modeLabel, resolveDestination]) =>
    existingEntryCases.map(
      ([entryLabel, createEntry]) => [modeLabel, entryLabel, resolveDestination, createEntry] as const,
    ),
  )

  it.each(existingTargetCases)(
    'fails with a user error when a %s target already exists as a %s',
    async (_modeLabel, _entryLabel, resolveDestination, createEntry) => {
      await withTempRepo(async ({ rootPath, workspace }) => {
        const destination = resolveDestination(rootPath)
        await createEntry(destination.path, rootPath)

        await expect(createWorktree(workspace, 'alpha', { dir: destination.dir })).rejects.toThrow(
          new UserError(`target path already exists: ${destination.path}`),
        )
      })
    },
  )

  it.each(destinationModes)(
    'does not create the branch when a %s target path already exists',
    async (_modeLabel, resolveDestination) => {
      await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
        const destination = resolveDestination(rootPath)
        await createExistingEmptyDir(destination.path)

        await expect(createWorktree(workspace, 'alpha', { dir: destination.dir })).rejects.toThrow(UserError)
        await expect(branchExists('alpha', repoPath)).resolves.toBe(false)
      })
    },
  )
})

describe('worktree creation root overlap validation', () => {
  it.each([
    ['current worktree root', '.'],
    ['nested directory inside current worktree', 'nested/alpha'],
    ['dot-prefixed directory inside current worktree', '..cache'],
    ['ancestor directory containing current worktree', '..'],
  ])('rejects explicit dir targeting %s', async (_label, dir) => {
    await withTempRepo(async ({ workspace }) => {
      await expect(createWorktree(workspace, 'alpha', { dir })).rejects.toThrow('cannot overlap')
    })
  })

  it('rejects explicit dir resolving inside the current worktree through a symlink', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const repoLink = path.join(rootPath, 'repo-link')
      await fs.symlink(repoPath, repoLink)

      await expect(
        createWorktree(workspace, 'alpha', { dir: path.join(repoLink, 'nested', 'alpha') }),
      ).rejects.toThrow('cannot overlap')
    })
  })

  it('rejects configured worktrees.dir resolving inside the current worktree', async () => {
    await withTempRepo(async ({ workspace }) => {
      await setConfigValue(workspace, 'worktrees.dir', 'trees')

      await expect(createWorktree(workspace, 'alpha')).rejects.toThrow('cannot overlap')
    })
  })

  it('rejects configured worktrees.dir resolving into the current worktree through a symlink', async () => {
    await withTempRepo(async ({ repoPath, rootPath, workspace }) => {
      const repoLink = path.join(rootPath, 'repo-link')
      await fs.symlink(repoPath, repoLink)
      await setConfigValue(workspace, 'worktrees.dir', repoLink)

      await expect(createWorktree(workspace, 'alpha')).rejects.toThrow('cannot overlap')
    })
  })

  it('does not create the branch when rejecting an overlapping worktree directory', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await expect(createWorktree(workspace, 'alpha', { dir: 'nested/alpha' })).rejects.toThrow(UserError)

      await expect(branchExists('alpha', repoPath)).resolves.toBe(false)
    })
  })

  it('does not create the target directory when rejecting an overlapping worktree directory', async () => {
    await withTempRepo(async ({ repoPath, workspace }) => {
      await expect(createWorktree(workspace, 'alpha', { dir: 'nested/alpha' })).rejects.toThrow(UserError)

      await expect(pathExists(path.join(repoPath, 'nested'))).resolves.toBe(false)
    })
  })
})

async function createExistingFile(targetPath: string) {
  await writeTextFile(targetPath, 'existing\n')
}

async function createExistingEmptyDir(targetPath: string) {
  await fs.mkdir(targetPath, { recursive: true })
}

async function createExistingNonEmptyDir(targetPath: string) {
  await writeTextFile(path.join(targetPath, 'nested.txt'), 'content\n')
}

async function createExistingValidSymlink(targetPath: string, rootPath: string) {
  const linkTarget = path.join(rootPath, 'symlink-target')
  await fs.mkdir(linkTarget, { recursive: true })
  await fs.symlink(linkTarget, targetPath)
}

async function createExistingBrokenSymlink(targetPath: string, rootPath: string) {
  await fs.symlink(path.join(rootPath, 'missing-symlink-target'), targetPath)
}
