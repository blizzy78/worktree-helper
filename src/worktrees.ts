import fs from 'node:fs/promises'
import path from 'node:path'

import { getCopyExcludePatterns, getCopyIncludePatterns, getPostCreateHooks, getWorktreesDirectory } from './config.js'
import { copyConfiguredSources } from './copy.js'
import { UserError } from './errors.js'
import { formatColumns } from './format-columns.js'
import {
  ensureBranchNameIsValid,
  ensureLocalBranchExists,
  ensureRevisionExists,
  getCurrentWorktreeRoot,
  localBranchExists,
  runGit,
} from './git.js'
import { runPostCreateHooks } from './hooks.js'
import type { WorktreeInfo } from './types.js'

export async function listWorktrees(cwd?: string) {
  const result = await runGit(['worktree', 'list', '--porcelain', '-z'], { cwd })
  return parseWorktreeList(result.stdout)
}

export async function createWorktree(branch: string, from: string | undefined, cwd?: string) {
  await ensureBranchNameIsValid(branch, cwd)
  await ensureBranchDoesNotExist(branch, cwd)

  if (from) {
    await ensureRevisionExists(from, cwd)
  }

  const [targetPath, sourceRoot, includePatterns, excludePatterns, postCreateHooks] = await Promise.all([
    resolveWorktreePath(branch, cwd),
    getCurrentWorktreeRoot(cwd),
    getCopyIncludePatterns(cwd),
    getCopyExcludePatterns(cwd),
    getPostCreateHooks(cwd),
  ])

  await fs.mkdir(path.dirname(targetPath), { recursive: true })

  const args = ['worktree', 'add', '-b', branch, targetPath]

  if (from) {
    args.push(from)
  }

  await runGit(args, { cwd })
  await copyConfiguredSources(sourceRoot, targetPath, includePatterns, excludePatterns)
  await runPostCreateHooks(targetPath, postCreateHooks)
  return targetPath
}

async function ensureBranchDoesNotExist(branch: string, cwd?: string) {
  if (await localBranchExists(branch, cwd)) {
    throw new UserError(`local branch already exists: ${branch}`)
  }
}

export async function removeWorktree(branch: string, force = false, cwd?: string) {
  await ensureLocalBranchExists(branch, cwd)

  const worktrees = await listWorktrees(cwd)
  const target = worktrees.find((worktree) => worktree.branch === branch)

  if (!target) {
    throw new UserError(`worktree does not exist for branch: ${branch}`)
  }

  const mainWorktree = worktrees[0]

  if (mainWorktree?.path === target.path) {
    throw new UserError('cannot remove the main worktree')
  }

  const effectiveCwd = cwd ?? process.cwd()
  const [cwdPath, targetPath] = await Promise.all([fs.realpath(effectiveCwd), fs.realpath(target.path)])

  if (isSameOrNestedPath(cwdPath, targetPath)) {
    throw new UserError(`current working directory is inside worktree: ${target.path}`)
  }

  const args = ['worktree', 'remove']

  if (force) {
    args.push('--force')
  }

  args.push(target.path)

  await runGit(args, { cwd })
  return target.path
}

export async function deleteBranch(branch: string, force = false, cwd?: string) {
  await runGit(['branch', force ? '-D' : '-d', branch], { cwd })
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

export async function resolveWorktreePath(branch: string, cwd?: string) {
  const [rootPath, configuredDirectory] = await Promise.all([getCurrentWorktreeRoot(cwd), getWorktreesDirectory(cwd)])

  return path.resolve(rootPath, configuredDirectory, branch)
}

export function parseWorktreeList(output: string) {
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

function isSameOrNestedPath(candidate: string, root: string) {
  const relativePath = path.relative(root, candidate)
  return relativePath === '' || (!relativePath.startsWith('..') && !path.isAbsolute(relativePath))
}
