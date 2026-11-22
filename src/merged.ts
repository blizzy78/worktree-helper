import fs from 'node:fs/promises'
import path from 'node:path'

import { UserError } from './errors.js'
import { formatColumns } from './format-columns.js'
import { runGit } from './git.js'
import { withTempDirectory } from './temp-paths.js'

const COLOR_RESET = '\u001B[0m'
const COLOR_GREEN = '\u001B[32m'
const COLOR_ORANGE = '\u001B[38;5;214m'
const COLOR_RED = '\u001B[31m'

export interface MergedBranchStatus {
  branch: string
  kind: MergedStatusKind
  searchLimit?: number
}

type MergedStatusKind = 'exact' | 'merged-with-changes' | 'partial-or-none'
const DEFAULT_TARGET_HISTORY_SEARCH_LIMIT = 50

export async function getMergedBranchStatuses(targetBranches?: string[], cwd?: string, searchLimit?: string | number) {
  const effectiveSearchLimit = parseMergedSearchLimit(searchLimit)
  const currentBranch = await getCurrentBranch(cwd)
  const localBranches = await listLocalBranches(cwd)
  const comparisonBranches = resolveComparisonBranches(currentBranch, localBranches, targetBranches)

  if (comparisonBranches.length === 0) {
    return []
  }

  return await Promise.all(
    comparisonBranches.map(async (branch) => {
      const context = {
        comparisonBase: await inferComparisonBase({ currentBranch, cwd, targetBranch: branch }),
        currentBranch,
        cwd,
        searchLimit: effectiveSearchLimit,
        targetBranch: branch,
      } satisfies MergeClassificationContext

      return {
        branch,
        kind: await classifyMergeStatus(context),
        searchLimit: effectiveSearchLimit,
      } satisfies MergedBranchStatus
    }),
  )
}

export function formatMergedBranchStatuses(statuses: MergedBranchStatus[]) {
  if (statuses.length === 0) {
    return 'No other local branches to compare'
  }

  return formatColumns(
    statuses.map((status) => [
      `${getStatusColor(status.kind)}${status.branch}${COLOR_RESET}`,
      `${getStatusColor(status.kind)}${formatStatusLabel(status.kind, status.searchLimit)}${COLOR_RESET}`,
    ]),
  )
}

async function getCurrentBranch(cwd?: string) {
  const result = await runGit(['branch', '--show-current'], { cwd })
  const currentBranch = result.stdout.trim()

  if (currentBranch.length === 0) {
    throw new UserError('merged requires the current worktree to be on a local branch')
  }

  return currentBranch
}

async function listLocalBranches(cwd?: string) {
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
) {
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

function formatStatusLabel(kind: MergedStatusKind, searchLimit?: number) {
  switch (kind) {
    case 'exact': {
      return 'exact'
    }
    case 'merged-with-changes': {
      return 'merged with changes'
    }
    case 'partial-or-none': {
      if (searchLimit !== undefined) {
        return `partial or none (within latest ${searchLimit} commits)`
      }

      return 'partial or none'
    }
  }
}

function getStatusColor(kind: MergedStatusKind) {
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

function parseMergedSearchLimit(value: string | number | undefined) {
  if (value === undefined) {
    return DEFAULT_TARGET_HISTORY_SEARCH_LIMIT
  }

  if (value === 'all') {
    return undefined
  }

  const parsed = Number(value)

  if ((typeof value === 'string' && !/^\d+$/u.test(value)) || !Number.isSafeInteger(parsed) || parsed < 1) {
    throw new UserError(`merged requires -n, --number to be a positive integer or "all": ${value}`)
  }

  return parsed
}

interface MergeClassificationContext {
  comparisonBase: string
  currentBranch: string
  cwd?: string
  searchLimit?: number
  targetBranch: string
}

async function classifyMergeStatus(context: MergeClassificationContext): Promise<MergedStatusKind> {
  const diffResult = await runGit(['diff', '--binary', `${context.comparisonBase}..${context.currentBranch}`], {
    cwd: context.cwd,
  })

  if (diffResult.stdout.length === 0) {
    return 'exact'
  }

  const historyCommits = await listTargetHistoryCommits(context)

  if (historyCommits.length === 0) {
    return 'partial-or-none'
  }

  if (await classifyExactMerge(historyCommits, diffResult.stdout, context.cwd)) {
    return 'exact'
  }

  if (await classifyMergedWithChanges(context, historyCommits)) {
    return 'merged-with-changes'
  }

  return 'partial-or-none'
}

async function listTargetHistoryCommits(context: MergeClassificationContext) {
  const args = ['rev-list', '--first-parent']

  if (context.searchLimit !== undefined) {
    args.push(`--max-count=${context.searchLimit}`)
  }

  args.push(`${context.comparisonBase}..${context.targetBranch}`)

  const result = await runGit(args, { cwd: context.cwd })

  return result.stdout
    .split(/\r?\n/u)
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .reverse()
}

async function classifyExactMerge(historyCommits: string[], patch: string, cwd?: string) {
  return await withTempDirectory('wth-merged-', async (tempDirectory) => {
    const patchPath = path.join(tempDirectory, 'branch.patch')
    const indexPath = path.join(tempDirectory, 'index')
    const env = { ...process.env, GIT_INDEX_FILE: indexPath } satisfies NodeJS.ProcessEnv

    await fs.writeFile(patchPath, patch, 'utf8')

    for (const commit of historyCommits) {
      if (await commitContainsPatchExactly(commit, patchPath, env, cwd)) {
        return true
      }
    }

    return false
  })
}

async function commitContainsPatchExactly(commit: string, patchPath: string, env: NodeJS.ProcessEnv, cwd?: string) {
  await runGit(['read-tree', `${commit}^{tree}`], { cwd, env })

  const applyResult = await runGit(['apply', '--cached', '--reverse', '--check', patchPath], {
    allowFailure: true,
    cwd,
    env,
  })

  return applyResult.exitCode === 0
}

async function classifyMergedWithChanges(context: MergeClassificationContext, historyCommits: string[]) {
  for (const commit of historyCommits) {
    if (await mergeIntoTargetIsNoOp(context.currentBranch, commit, context.cwd)) {
      return true
    }
  }

  return false
}

async function mergeIntoTargetIsNoOp(currentBranch: string, targetCommit: string, cwd?: string) {
  const [targetTree, mergeResult] = await Promise.all([
    revParse(`${targetCommit}^{tree}`, cwd),
    runGit(['merge-tree', '--write-tree', targetCommit, currentBranch], {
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

interface BaseCandidate {
  base: string
  depth: number
  strategy: 'fork-point' | 'merge-base'
}

interface ComparisonBaseContext {
  currentBranch: string
  cwd?: string
  targetBranch: string
}

async function inferComparisonBase(context: ComparisonBaseContext) {
  const currentHead = await revParse(context.currentBranch, context.cwd)
  const candidates: BaseCandidate[] = []

  const forkPoint = await resolveBaseCandidate(
    ['merge-base', '--fork-point', context.targetBranch, context.currentBranch],
    currentHead,
    context.cwd,
  )

  if (forkPoint !== null) {
    candidates.push({
      base: forkPoint,
      depth: await getCommitDepth(forkPoint, context.cwd),
      strategy: 'fork-point',
    })
  }

  const mergeBase = await resolveBaseCandidate(
    ['merge-base', context.targetBranch, context.currentBranch],
    currentHead,
    context.cwd,
  )

  if (mergeBase !== null) {
    candidates.push({
      base: mergeBase,
      depth: await getCommitDepth(mergeBase, context.cwd),
      strategy: 'merge-base',
    })
  }

  if (candidates.length === 0) {
    const firstParent = await tryResolveSingleLine(['rev-parse', `${context.currentBranch}^`], context.cwd)
    return firstParent && firstParent !== currentHead ? firstParent : currentHead
  }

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

async function revParse(revision: string, cwd?: string) {
  const result = await runGit(['rev-parse', '--verify', revision], { cwd })
  return result.stdout.trim()
}

async function resolveBaseCandidate(args: string[], currentHead: string, cwd?: string) {
  const value = await tryResolveSingleLine(args, cwd)

  if (!value || value === currentHead) {
    return null
  }

  return value
}

async function getCommitDepth(commit: string, cwd?: string) {
  const result = await runGit(['rev-list', '--count', commit], { cwd })
  return Number.parseInt(result.stdout.trim(), 10)
}

async function tryResolveSingleLine(args: string[], cwd?: string) {
  const result = await runGit(args, { allowFailure: true, cwd })

  if (result.exitCode !== 0) {
    return null
  }

  const value = result.stdout.trim()
  return value.length > 0 ? value : null
}
