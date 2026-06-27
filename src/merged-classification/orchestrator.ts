import type { MergeClassificationContext } from './context.js'
import { classifyExactMerge } from './exact.js'
import { classifyMergedWithChanges } from './merged-with-changes.js'
import type { MergedStatusKind } from './types.js'

export async function classifyMergeStatus(context: MergeClassificationContext): Promise<MergedStatusKind> {
  if (await classifyExactMerge(context)) {
    return 'exact'
  }

  if (await classifyMergedWithChanges(context)) {
    return 'merged-with-changes'
  }

  return 'partial-or-none'
}
