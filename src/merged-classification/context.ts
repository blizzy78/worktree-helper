import { inferComparisonBase } from './infer-comparison-base.js'

export interface MergeClassificationContext {
  comparisonBase: string
  currentBranch: string
  cwd?: string
  targetBranch: string
}

interface CreateMergeClassificationContextInput {
  currentBranch: string
  cwd?: string
  targetBranch: string
}

export async function createMergeClassificationContext(input: CreateMergeClassificationContextInput) {
  return {
    comparisonBase: await inferComparisonBase(input),
    currentBranch: input.currentBranch,
    cwd: input.cwd,
    targetBranch: input.targetBranch,
  } satisfies MergeClassificationContext
}