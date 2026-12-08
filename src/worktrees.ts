import fs from 'node:fs/promises'
import path from 'node:path'

import { readRepositoryConfig } from './config.js'
import { UserError } from './errors.js'
import { formatColumns } from './format-columns.js'
import { runWorktreeInitialization } from './hooks.js'
import type { ExecutionContext, RepositoryWorkspace } from './runtime.js'

interface CreateWorktreeOptions {
  dir?: string
  from?: string
}

interface InitSourceWorktree {
  branch: string
  path: string
}

interface RemoveWorktreeOptions {
  deleteBranch?: boolean
  force?: boolean
}

export interface WorktreeEntry {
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
  context: ExecutionContext,
  branch: string,
  options: CreateWorktreeOptions = {},
) {
  const { dir, from } = options

  await ensureBranchNameIsValid(workspace, branch)
  await ensureBranchDoesNotExist(workspace, branch)

  if (from !== undefined) {
    await ensureRevisionExists(workspace, from)
  }

  const config = await readRepositoryConfig(workspace)
  const targetPath = resolveWorktreePath(workspace, branch, config.worktreesDirectory, dir)

  await workspace.ensureDisjointTarget(targetPath)
  await ensureTargetPathDoesNotExist(targetPath)
  await fs.mkdir(path.dirname(targetPath), { recursive: true })

  const args = ['worktree', 'add', '-b', branch, targetPath]

  if (from !== undefined) {
    args.push(from)
  }

  await workspace.runGit(args)

  await runWorktreeInitialization(context, {
    config,
    sourceRoot: workspace.rootPath,
    targetRoot: targetPath,
  })

  return targetPath
}

export async function initWorktree(workspace: RepositoryWorkspace, context: ExecutionContext, fromBranches: string[]) {
  const config = await readRepositoryConfig(workspace)
  const sourceWorktree = await resolveInitSourceWorktree(workspace, context, fromBranches)

  await runWorktreeInitialization(context, {
    config,
    sourceRoot: sourceWorktree.path,
    targetRoot: workspace.rootPath,
  })

  return sourceWorktree.branch
}

export async function removeWorktree(
  workspace: RepositoryWorkspace,
  context: ExecutionContext,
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

  await context.ensureCWDOutside(target.path)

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

export function formatWorktreeList(worktrees: WorktreeEntry[]) {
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

async function resolveInitSourceWorktree(
  workspace: RepositoryWorkspace,
  context: ExecutionContext,
  fromBranches: string[],
) {
  const currentBranch = await getCurrentBranch(workspace)
  const worktrees = await listWorktrees(workspace)
  const candidateBranches = [...new Set(fromBranches)]

  for (const candidateBranch of candidateBranches) {
    if (currentBranch !== null && candidateBranch === currentBranch) {
      context.stderr.write(`warning: skipping branch ${candidateBranch}: it is the current worktree branch\n`)
      continue
    }

    const candidateWorktree = worktrees.find((worktree) => worktree.branch === candidateBranch && !worktree.prunable)

    if (!candidateWorktree || !(await localBranchExists(workspace, candidateBranch))) {
      continue
    }

    if (await workspace.overlapsRoot(candidateWorktree.path)) {
      context.stderr.write(
        `warning: skipping branch ${candidateBranch}: worktree path overlaps the current worktree root: ${candidateWorktree.path}\n`,
      )
      continue
    }

    return {
      branch: candidateBranch,
      path: candidateWorktree.path,
    } satisfies InitSourceWorktree
  }

  throw new UserError(`no suitable source worktree found for: ${candidateBranches.join(', ')}`)
}

async function getCurrentBranch(workspace: RepositoryWorkspace) {
  const result = await workspace.runGit(['branch', '--show-current'])
  const branch = result.stdout.trim()

  return branch.length > 0 ? branch : null
}

async function localBranchExists(workspace: RepositoryWorkspace, branch: string) {
  const result = await workspace.runGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], {
    allowFailure: true,
  })

  return result.exitCode === 0
}

function resolveWorktreePath(workspace: RepositoryWorkspace, branch: string, worktreesDirectory: string, dir?: string) {
  if (dir !== undefined) {
    return path.resolve(workspace.rootPath, dir)
  }

  return path.resolve(workspace.rootPath, worktreesDirectory, branch)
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
  const worktrees: WorktreeEntry[] = []
  let current: WorktreeEntry | null = null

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
