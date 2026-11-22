import { runGit } from '../git.js'
import { listTargetHistoryCommits, type MergeClassificationContext } from './context.js'

export async function classifyMergedWithChanges(context: MergeClassificationContext) {
  const historyCommits = await listTargetHistoryCommits(context)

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

async function revParse(revision: string, cwd?: string) {
  const result = await runGit(['rev-parse', '--verify', revision], { cwd })
  return result.stdout.trim()
}
