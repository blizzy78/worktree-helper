import { UserError } from './errors.js'
import { formatColumns } from './format-columns.js'
import { runGit } from './git.js'
import { createMergeClassificationContext } from './merged-classification/context.js'
import { classifyMergeStatus } from './merged-classification/orchestrator.js'
import type { MergedStatusKind } from './merged-classification/types.js'
export type { MergedStatusKind } from './merged-classification/types.js'

const COLOR_RESET = '\u001B[0m'
const COLOR_GREEN = '\u001B[32m'
const COLOR_ORANGE = '\u001B[38;5;214m'
const COLOR_RED = '\u001B[31m'

export interface MergedBranchStatus {
  branch: string
  kind: MergedStatusKind
  searchLimit?: number
}

export const ALL_MERGED_HISTORY = 'all'
type MergedHistorySearchLimit = number | typeof ALL_MERGED_HISTORY
const DEFAULT_TARGET_HISTORY_SEARCH_LIMIT = 50

export async function getMergedBranchStatuses(
  targetBranches?: string[],
  cwd?: string,
  searchLimit?: MergedHistorySearchLimit,
) {
  const currentBranch = await getCurrentBranch(cwd)
  const localBranches = await listLocalBranches(cwd)
  const comparisonBranches = resolveComparisonBranches(currentBranch, localBranches, targetBranches)
  const effectiveSearchLimit =
    searchLimit === ALL_MERGED_HISTORY ? undefined : (searchLimit ?? DEFAULT_TARGET_HISTORY_SEARCH_LIMIT)

  if (comparisonBranches.length === 0) {
    return []
  }

  return await Promise.all(
    comparisonBranches.map(async (branch) => {
      const context = await createMergeClassificationContext({
        currentBranch,
        cwd,
        searchLimit: effectiveSearchLimit,
        targetBranch: branch,
      })

      return {
        branch,
        kind: await classifyMergeStatus(context),
        searchLimit: effectiveSearchLimit,
      } satisfies MergedBranchStatus
    }),
  )
}

export function formatMergedBranchStatuses(statuses: MergedBranchStatus[]) {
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
