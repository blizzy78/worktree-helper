import { runGit } from '../git.js'

import { inferComparisonBase } from './infer-comparison-base.js'

export interface MergeClassificationContext {
  comparisonBase: string
  currentBranch: string
  cwd?: string
  searchLimit?: number
  targetBranch: string
}

interface CreateMergeClassificationContextInput {
  currentBranch: string
  cwd?: string
  searchLimit?: number
  targetBranch: string
}

export async function createMergeClassificationContext(input: CreateMergeClassificationContextInput) {
  return {
    comparisonBase: await inferComparisonBase(input),
    currentBranch: input.currentBranch,
    cwd: input.cwd,
    searchLimit: input.searchLimit,
    targetBranch: input.targetBranch,
  } satisfies MergeClassificationContext
}

export async function listTargetHistoryCommits(context: MergeClassificationContext) {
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
