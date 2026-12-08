import fs from 'node:fs/promises'
import path from 'node:path'

import { UserError } from './errors.js'
import { formatColumns } from './format-columns.js'
import type { ExecutionContext, RepositoryWorkspace } from './runtime.js'

const COLOR_RESET = '\u001B[0m'
const COLOR_GREEN = '\u001B[32m'
const COLOR_ORANGE = '\u001B[38;5;214m'
const COLOR_RED = '\u001B[31m'
const DEFAULT_TARGET_HISTORY_SEARCH_LIMIT = 50

export interface MergeClassification {
  branch: string
  kind: MergeClassificationKind
  searchLimit?: number
}

export type MergedSearchLimit = number | 'all'

type MergeClassificationKind = 'exact' | 'merged-with-changes' | 'partial-or-none'

export async function getMergeClassifications(
  workspace: RepositoryWorkspace,
  context: ExecutionContext,
  targetBranches?: string[],
  searchLimit?: MergedSearchLimit,
) {
  const effectiveSearchLimit = searchLimit === 'all' ? undefined : (searchLimit ?? DEFAULT_TARGET_HISTORY_SEARCH_LIMIT)
  const currentBranch = await getCurrentBranch(workspace)
  const localBranches = await listLocalBranches(workspace)
  const comparisonBranches = resolveComparisonBranches(currentBranch, localBranches, targetBranches)

  if (comparisonBranches.length === 0) {
    return []
  }

  return await Promise.all(
    comparisonBranches.map(async (branch) => {
      const options = {
        comparisonBase: await inferComparisonBase({ currentBranch, targetBranch: branch, workspace }),
        context,
        currentBranch,
        searchLimit: effectiveSearchLimit,
        targetBranch: branch,
        workspace,
      } satisfies MergeClassificationOptions

      return {
        branch,
        kind: await classifyMerge(options),
        searchLimit: effectiveSearchLimit,
      } satisfies MergeClassification
    }),
  )
}

export function formatMergeClassifications(classifications: MergeClassification[]) {
  if (classifications.length === 0) {
    return 'No other local branches to compare'
  }

  return formatColumns(
    classifications.map((classification) => [
      `${getClassificationColor(classification.kind)}${classification.branch}${COLOR_RESET}`,
      `${getClassificationColor(classification.kind)}${formatClassificationLabel(classification.kind, classification.searchLimit)}${COLOR_RESET}`,
    ]),
  )
}

async function getCurrentBranch(workspace: RepositoryWorkspace) {
  const result = await workspace.runGit(['branch', '--show-current'])
  const currentBranch = result.stdout.trim()

  if (currentBranch.length === 0) {
    throw new UserError('merged requires the current worktree to be on a local branch')
  }

  return currentBranch
}

async function listLocalBranches(workspace: RepositoryWorkspace) {
  const result = await workspace.runGit(['for-each-ref', '--format=%(refname:short)', '--sort=refname', 'refs/heads'])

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

function formatClassificationLabel(kind: MergeClassificationKind, searchLimit?: number) {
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

function getClassificationColor(kind: MergeClassificationKind) {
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

interface MergeClassificationOptions {
  comparisonBase: string
  context: ExecutionContext
  currentBranch: string
  searchLimit?: number
  targetBranch: string
  workspace: RepositoryWorkspace
}

async function classifyMerge(options: MergeClassificationOptions): Promise<MergeClassificationKind> {
  const diffResult = await options.workspace.runGit([
    'diff',
    '--binary',
    `${options.comparisonBase}..${options.currentBranch}`,
  ])

  if (diffResult.stdout.length === 0) {
    return 'exact'
  }

  const historyCommits = await listTargetHistoryCommits(options)

  if (historyCommits.length === 0) {
    return 'partial-or-none'
  }

  if (await hasExactMergeEvidence(options, historyCommits, diffResult.stdout)) {
    return 'exact'
  }

  if (await hasMergedWithChangesEvidence(options, historyCommits)) {
    return 'merged-with-changes'
  }

  return 'partial-or-none'
}

async function listTargetHistoryCommits(options: MergeClassificationOptions) {
  const args = ['rev-list', '--first-parent']

  if (options.searchLimit !== undefined) {
    args.push(`--max-count=${options.searchLimit}`)
  }

  args.push(`${options.comparisonBase}..${options.targetBranch}`)

  const result = await options.workspace.runGit(args)

  return result.stdout
    .split(/\r?\n/u)
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .reverse()
}

async function hasExactMergeEvidence(options: MergeClassificationOptions, historyCommits: string[], patch: string) {
  return await options.context.withTempDirectory('wth-merged-', async (tempDirectory) => {
    const patchPath = path.join(tempDirectory, 'branch.patch')
    const indexPath = path.join(tempDirectory, 'index')
    const env = { ...process.env, GIT_INDEX_FILE: indexPath } satisfies NodeJS.ProcessEnv

    await fs.writeFile(patchPath, patch, 'utf8')

    for (const commit of historyCommits) {
      if (await commitContainsPatchExactly(options.workspace, commit, patchPath, env)) {
        return true
      }
    }

    return false
  })
}

async function commitContainsPatchExactly(
  workspace: RepositoryWorkspace,
  commit: string,
  patchPath: string,
  env: NodeJS.ProcessEnv,
) {
  await workspace.runGit(['read-tree', `${commit}^{tree}`], { env })

  const applyResult = await workspace.runGit(['apply', '--cached', '--reverse', '--check', patchPath], {
    allowFailure: true,
    env,
  })

  return applyResult.exitCode === 0
}

async function hasMergedWithChangesEvidence(options: MergeClassificationOptions, historyCommits: string[]) {
  for (const commit of historyCommits) {
    if (await mergeIntoTargetIsNoOp(options.workspace, options.currentBranch, commit)) {
      return true
    }
  }

  return false
}

async function mergeIntoTargetIsNoOp(workspace: RepositoryWorkspace, currentBranch: string, targetCommit: string) {
  const [targetTree, mergeResult] = await Promise.all([
    revParse(workspace, `${targetCommit}^{tree}`),
    workspace.runGit(['merge-tree', '--write-tree', targetCommit, currentBranch], {
      allowFailure: true,
    }),
  ])

  if (mergeResult.exitCode !== 0) {
    return false
  }

  const mergedTree = mergeResult.stdout.split(/\r?\n/u)[0]?.trim() ?? ''
  return mergedTree === targetTree
}

interface BaseCandidate {
  commit: string
  depth: number
  strategy: 'fork-point' | 'merge-base'
}

interface ComparisonBaseOptions {
  currentBranch: string
  targetBranch: string
  workspace: RepositoryWorkspace
}

async function inferComparisonBase(options: ComparisonBaseOptions) {
  const currentHead = await revParse(options.workspace, options.currentBranch)
  const candidates: BaseCandidate[] = []
  const baseStrategies: Array<{ args: string[]; strategy: BaseCandidate['strategy'] }> = [
    {
      args: ['merge-base', '--fork-point', options.targetBranch, options.currentBranch],
      strategy: 'fork-point',
    },
    {
      args: ['merge-base', options.targetBranch, options.currentBranch],
      strategy: 'merge-base',
    },
  ]

  for (const { args, strategy } of baseStrategies) {
    const candidate = await resolveBaseCandidate(options.workspace, args, currentHead, strategy)

    if (candidate !== null) {
      candidates.push(candidate)
    }
  }

  if (candidates.length === 0) {
    const firstParent = await tryResolveSingleLine(options.workspace, ['rev-parse', `${options.currentBranch}^`])
    return firstParent ?? currentHead
  }

  candidates.sort((left, right) => {
    const depthDifference = right.depth - left.depth

    if (depthDifference !== 0) {
      return depthDifference
    }

    return left.strategy === 'fork-point' ? -1 : 1
  })

  return candidates[0]?.commit ?? currentHead
}

async function revParse(workspace: RepositoryWorkspace, revision: string) {
  const result = await workspace.runGit(['rev-parse', '--verify', revision])
  return result.stdout.trim()
}

async function resolveBaseCandidate(
  workspace: RepositoryWorkspace,
  args: string[],
  currentHead: string,
  strategy: BaseCandidate['strategy'],
): Promise<BaseCandidate | null> {
  const commit = await tryResolveSingleLine(workspace, args)

  if (!commit || commit === currentHead) {
    return null
  }

  return {
    commit,
    depth: await getCommitDepth(workspace, commit),
    strategy,
  }
}

async function getCommitDepth(workspace: RepositoryWorkspace, commit: string) {
  const result = await workspace.runGit(['rev-list', '--count', commit])
  return Number.parseInt(result.stdout.trim(), 10)
}

async function tryResolveSingleLine(workspace: RepositoryWorkspace, args: string[]) {
  const result = await workspace.runGit(args, { allowFailure: true })

  if (result.exitCode !== 0) {
    return null
  }

  const value = result.stdout.trim()
  return value.length > 0 ? value : null
}
