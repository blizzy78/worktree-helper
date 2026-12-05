import fs from 'node:fs/promises'
import path from 'node:path'

import { getWorktreesDirectory } from './config.js'
import { UserError } from './errors.js'
import { formatColumns } from './format-columns.js'
import { runWorktreeCreatedHooks } from './hooks.js'
import type { CommandRuntime, RepositoryWorkspace } from './runtime.js'

interface CreateWorktreeOptions {
  dir?: string
  from?: string
}

interface RemoveWorktreeOptions {
  deleteBranch?: boolean
  force?: boolean
}

export interface WorktreeInfo {
  bare: boolean
  branch: string | null
  detached: boolean
  head: string | null
  locked: boolean
  path: string
  prunable: boolean
}

export interface RemoveWorktreeResult {
  branchDeleted: boolean
  path: string
}

export async function createWorktree(
  workspace: RepositoryWorkspace,
  runtime: CommandRuntime,
  branch: string,
  options: CreateWorktreeOptions = {},
) {
  const { dir, from } = options

  await ensureBranchNameIsValid(workspace, branch)
  await ensureBranchDoesNotExist(workspace, branch)

  if (from !== undefined) {
    await ensureRevisionExists(workspace, from)
  }

  const targetPath = await resolveWorktreePath(workspace, branch, dir)

  await workspace.ensureDisjointTarget(targetPath)
  await ensureTargetPathDoesNotExist(targetPath)
  await fs.mkdir(path.dirname(targetPath), { recursive: true })

  const args = ['worktree', 'add', '-b', branch, targetPath]

  if (from !== undefined) {
    args.push(from)
  }

  await workspace.runGit(args)

  await runWorktreeCreatedHooks(workspace, runtime, targetPath)

  return targetPath
}

export async function removeWorktree(
  workspace: RepositoryWorkspace,
  runtime: CommandRuntime,
  branch: string,
  options: RemoveWorktreeOptions = {},
) {
  const force = options.force ?? false
  const shouldDeleteBranch = options.deleteBranch ?? false

  await ensureLocalBranchExists(workspace, branch)

  const worktrees = await listWorktrees(workspace)
  const target = worktrees.find((worktree) => worktree.branch === branch)

  if (!target) {
    throw new UserError(`worktree does not exist for branch: ${branch}`)
  }

  const mainWorktree = worktrees[0]

  if (mainWorktree?.path === target.path) {
    throw new UserError('cannot remove the main worktree')
  }

  await runtime.ensureCWDOutside(target.path)

  const args = ['worktree', 'remove']

  if (force) {
    args.push('--force')
  }

  args.push(target.path)

  await workspace.runGit(args)

  if (shouldDeleteBranch) {
    await deleteBranch(workspace, branch, force)
  }

  return {
    branchDeleted: shouldDeleteBranch,
    path: target.path,
  } satisfies RemoveWorktreeResult
}

export async function listWorktrees(workspace: RepositoryWorkspace) {
  const result = await workspace.runGit(['worktree', 'list', '--porcelain', '-z'])
  return parseWorktreeList(result.stdout)
}

export function formatWorktreeList(worktrees: WorktreeInfo[]) {
  return formatColumns(
    worktrees.map((worktree) => {
      const flags = [
        worktree.detached ? 'detached' : null,
        worktree.bare ? 'bare' : null,
        worktree.locked ? 'locked' : null,
        worktree.prunable ? 'prunable' : null,
      ].filter((value) => value !== null)

      const values = [worktree.branch ?? '(detached)', worktree.path]

      if (flags.length > 0) {
        values.push(flags.join(','))
      }

      return values
    }),
  )
}

async function ensureBranchNameIsValid(workspace: RepositoryWorkspace, branch: string) {
  const result = await workspace.runGit(['check-ref-format', '--branch', branch], {
    allowFailure: true,
  })

  if (result.exitCode !== 0) {
    throw new UserError(`invalid branch name: ${branch}`)
  }
}

async function ensureBranchDoesNotExist(workspace: RepositoryWorkspace, branch: string) {
  if (await localBranchExists(workspace, branch)) {
    throw new UserError(`local branch already exists: ${branch}`)
  }
}

async function ensureRevisionExists(workspace: RepositoryWorkspace, revision: string) {
  const result = await workspace.runGit(['rev-parse', '--verify', '--quiet', `${revision}^{commit}`], {
    allowFailure: true,
  })

  if (result.exitCode !== 0) {
    throw new UserError(`source branch point does not exist: ${revision}`)
  }
}

async function ensureLocalBranchExists(workspace: RepositoryWorkspace, branch: string) {
  if (!(await localBranchExists(workspace, branch))) {
    throw new UserError(`local branch does not exist: ${branch}`)
  }
}

async function localBranchExists(workspace: RepositoryWorkspace, branch: string) {
  const result = await workspace.runGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], {
    allowFailure: true,
  })

  return result.exitCode === 0
}

async function resolveWorktreePath(workspace: RepositoryWorkspace, branch: string, dir?: string) {
  if (dir !== undefined) {
    return path.resolve(workspace.rootPath, dir)
  }

  const configuredDirectory = await getWorktreesDirectory(workspace)

  return path.resolve(workspace.rootPath, configuredDirectory, branch)
}

async function ensureTargetPathDoesNotExist(targetPath: string) {
  try {
    await fs.lstat(targetPath)
  } catch (error) {
    if (isENOENTError(error)) {
      return
    }

    throw error
  }

  throw new UserError(`target path already exists: ${targetPath}`)
}

function isENOENTError(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

async function deleteBranch(workspace: RepositoryWorkspace, branch: string, force: boolean) {
  await workspace.runGit(['branch', force ? '-D' : '-d', branch])
}

function parseWorktreeList(output: string) {
  const worktrees: WorktreeInfo[] = []
  let current: WorktreeInfo | null = null

  for (const entry of output.split('\0')) {
    if (entry.length === 0) {
      if (current) {
        worktrees.push(current)
        current = null
      }

      continue
    }

    const separatorIndex = entry.indexOf(' ')
    const label = separatorIndex === -1 ? entry : entry.slice(0, separatorIndex)
    const value = separatorIndex === -1 ? '' : entry.slice(separatorIndex + 1)

    if (label === 'worktree') {
      if (current) {
        worktrees.push(current)
      }

      current = {
        bare: false,
        branch: null,
        detached: false,
        head: null,
        locked: false,
        path: value,
        prunable: false,
      }

      continue
    }

    if (!current) {
      continue
    }

    switch (label) {
      case 'HEAD': {
        current.head = value
        break
      }
      case 'bare': {
        current.bare = true
        break
      }
      case 'branch': {
        current.branch = value.replace(/^refs\/heads\//u, '')
        break
      }
      case 'detached': {
        current.detached = true
        break
      }
      case 'locked': {
        current.locked = true
        break
      }
      case 'prunable': {
        current.prunable = true
        break
      }
      default: {
        break
      }
    }
  }

  if (current) {
    worktrees.push(current)
  }

  return worktrees
}
