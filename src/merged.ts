import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { UserError } from './errors.js'
import { runGit } from './git.js'
import { registerTempPathForCleanup, unregisterTempPathForCleanup } from './temp-paths.js'

const COLOR_RESET = '\u001B[0m'
const COLOR_GREEN = '\u001B[32m'
const COLOR_ORANGE = '\u001B[38;5;214m'
const COLOR_RED = '\u001B[31m'

export type MergedStatusKind = 'exact' | 'merged-with-changes' | 'partial-or-none'

export interface MergedBranchStatus {
  branch: string
  kind: MergedStatusKind
}

interface BaseCandidate {
  base: string
  depth: number
  strategy: 'fork-point' | 'merge-base'
}

export async function getMergedBranchStatuses(targetBranches?: string[], cwd?: string): Promise<MergedBranchStatus[]> {
  const currentBranch = await getCurrentBranch(cwd)
  const localBranches = await listLocalBranches(cwd)
  const comparisonBranches = resolveComparisonBranches(currentBranch, localBranches, targetBranches)

  if (comparisonBranches.length === 0) {
    return []
  }

  return Promise.all(
    comparisonBranches.map(async (branch) => {
      const comparisonBase = await inferComparisonBase(currentBranch, branch, cwd)

      return {
        branch,
        kind: await classifyBranch(branch, currentBranch, comparisonBase, cwd),
      }
    }),
  )
}

export function formatMergedBranchStatuses(statuses: MergedBranchStatus[]): string {
  return statuses
    .map((status) => `${getStatusColor(status.kind)}${status.branch}\t${formatStatusLabel(status.kind)}${COLOR_RESET}`)
    .join('\n')
}

async function classifyBranch(
  targetBranch: string,
  currentBranch: string,
  comparisonBase: string,
  cwd?: string,
): Promise<MergedStatusKind> {
  if (await targetContainsBranchPatchExactlyAtAnyPoint(comparisonBase, currentBranch, targetBranch, cwd)) {
    return 'exact'
  }

  if (await targetContainsMergedChangesAtAnyPoint(currentBranch, targetBranch, comparisonBase, cwd)) {
    return 'merged-with-changes'
  }

  return 'partial-or-none'
}

async function getCurrentBranch(cwd?: string): Promise<string> {
  const result = await runGit(['branch', '--show-current'], { cwd })
  const currentBranch = result.stdout.trim()

  if (currentBranch.length === 0) {
    throw new UserError('merged requires the current worktree to be on a local branch')
  }

  return currentBranch
}

async function listLocalBranches(cwd?: string): Promise<string[]> {
  const result = await runGit(['for-each-ref', '--format=%(refname:short)', '--sort=refname', 'refs/heads'], { cwd })

  return result.stdout
    .split(/\r?\n/u)
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
}

function resolveComparisonBranches(
  currentBranch: string,
  localBranches: string[],
  requestedBranches: string[] | undefined,
): string[] {
  if (!requestedBranches || requestedBranches.length === 0) {
    return localBranches.filter((branch) => branch !== currentBranch)
  }

  const localBranchSet = new Set(localBranches)
  const dedupedBranches = [...new Set(requestedBranches)]

  for (const branch of dedupedBranches) {
    if (!localBranchSet.has(branch)) {
      throw new UserError(`local branch does not exist: ${branch}`)
    }
  }

  return dedupedBranches.filter((branch) => branch !== currentBranch)
}

async function inferComparisonBase(currentBranch: string, targetBranch: string, cwd?: string): Promise<string> {
  const currentHead = await revParse(currentBranch, cwd)
  const candidates: BaseCandidate[] = []

  const forkPoint = await resolveBaseCandidate(
    ['merge-base', '--fork-point', targetBranch, currentBranch],
    currentHead,
    cwd,
  )

  if (forkPoint !== null) {
    candidates.push({
      base: forkPoint,
      depth: await getCommitDepth(forkPoint, cwd),
      strategy: 'fork-point',
    })
  }

  const mergeBase = await resolveBaseCandidate(['merge-base', targetBranch, currentBranch], currentHead, cwd)

  if (mergeBase !== null) {
    candidates.push({
      base: mergeBase,
      depth: await getCommitDepth(mergeBase, cwd),
      strategy: 'merge-base',
    })
  }

  if (candidates.length > 0) {
    candidates.sort((left, right) => {
      const depthDifference = right.depth - left.depth

      if (depthDifference !== 0) {
        return depthDifference
      }

      if (left.strategy === right.strategy) {
        return left.base.localeCompare(right.base)
      }

      return left.strategy === 'fork-point' ? -1 : 1
    })

    return candidates[0]?.base ?? currentHead
  }

  const firstParent = await tryResolveSingleLine(['rev-parse', `${currentBranch}^`], cwd)
  return firstParent && firstParent !== currentHead ? firstParent : currentHead
}

async function resolveBaseCandidate(args: string[], currentHead: string, cwd?: string): Promise<string | null> {
  const value = await tryResolveSingleLine(args, cwd)

  if (!value || value === currentHead) {
    return null
  }

  return value
}

async function getCommitDepth(commit: string, cwd?: string): Promise<number> {
  const result = await runGit(['rev-list', '--count', commit], { cwd })
  return Number.parseInt(result.stdout.trim(), 10)
}

async function targetContainsBranchPatchExactlyAtAnyPoint(
  comparisonBase: string,
  currentBranch: string,
  targetBranch: string,
  cwd?: string,
): Promise<boolean> {
  const diffResult = await runGit(['diff', '--binary', `${comparisonBase}..${currentBranch}`], { cwd })

  if (diffResult.stdout.length === 0) {
    return true
  }

  const historyCommits = await listTargetHistoryCommits(comparisonBase, targetBranch, cwd)

  if (historyCommits.length === 0) {
    return false
  }

  const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'wth-merged-'))
  const patchPath = path.join(tempDirectory, 'branch.patch')
  const indexPath = path.join(tempDirectory, 'index')
  const env = { ...process.env, GIT_INDEX_FILE: indexPath }
  registerTempPathForCleanup(tempDirectory)

  try {
    await fs.writeFile(patchPath, diffResult.stdout, 'utf8')

    for (const commit of historyCommits) {
      if (await commitContainsPatchExactly(commit, patchPath, env, cwd)) {
        return true
      }
    }

    return false
  } finally {
    await fs.rm(tempDirectory, { force: true, recursive: true })
    unregisterTempPathForCleanup(tempDirectory)
  }
}

async function targetContainsMergedChangesAtAnyPoint(
  currentBranch: string,
  targetBranch: string,
  comparisonBase: string,
  cwd?: string,
): Promise<boolean> {
  const historyCommits = await listTargetHistoryCommits(comparisonBase, targetBranch, cwd)

  for (const commit of historyCommits) {
    if (await mergeIntoTargetIsNoOp(currentBranch, commit, cwd)) {
      return true
    }
  }

  return false
}

async function mergeIntoTargetIsNoOp(currentBranch: string, targetBranch: string, cwd?: string): Promise<boolean> {
  const [targetTree, mergeResult] = await Promise.all([
    revParse(`${targetBranch}^{tree}`, cwd),
    runGit(['merge-tree', '--write-tree', targetBranch, currentBranch], {
      allowFailure: true,
      cwd,
    }),
  ])

  if (mergeResult.exitCode !== 0) {
    return false
  }

  const mergedTree = mergeResult.stdout.split(/\r?\n/u)[0]?.trim() ?? ''
  return mergedTree.length > 0 && mergedTree === targetTree
}

async function revParse(revision: string, cwd?: string): Promise<string> {
  const result = await runGit(['rev-parse', '--verify', revision], { cwd })
  return result.stdout.trim()
}

async function listTargetHistoryCommits(comparisonBase: string, targetBranch: string, cwd?: string): Promise<string[]> {
  const result = await runGit(['rev-list', '--first-parent', '--reverse', `${comparisonBase}..${targetBranch}`], {
    cwd,
  })

  return result.stdout
    .split(/\r?\n/u)
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
}

async function commitContainsPatchExactly(
  commit: string,
  patchPath: string,
  env: NodeJS.ProcessEnv,
  cwd?: string,
): Promise<boolean> {
  await runGit(['read-tree', `${commit}^{tree}`], { cwd, env })

  const applyResult = await runGit(['apply', '--cached', '--reverse', '--check', patchPath], {
    allowFailure: true,
    cwd,
    env,
  })

  return applyResult.exitCode === 0
}

async function tryResolveSingleLine(args: string[], cwd?: string): Promise<string | null> {
  const result = await runGit(args, { allowFailure: true, cwd })

  if (result.exitCode !== 0) {
    return null
  }

  const value = result.stdout.trim()
  return value.length > 0 ? value : null
}

function formatStatusLabel(kind: MergedStatusKind): string {
  switch (kind) {
    case 'exact': {
      return 'exact'
    }
    case 'merged-with-changes': {
      return 'merged with changes'
    }
    case 'partial-or-none': {
      return 'partial or none'
    }
  }
}

function getStatusColor(kind: MergedStatusKind): string {
  switch (kind) {
    case 'exact': {
      return COLOR_GREEN
    }
    case 'merged-with-changes': {
      return COLOR_ORANGE
    }
    case 'partial-or-none': {
      return COLOR_RED
    }
  }
}
