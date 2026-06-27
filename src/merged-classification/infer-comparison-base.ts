import { runGit } from '../git.js'

interface BaseCandidate {
  base: string
  depth: number
  strategy: 'fork-point' | 'merge-base'
}

export interface ComparisonBaseContext {
  currentBranch: string
  cwd?: string
  targetBranch: string
}

export async function inferComparisonBase(context: ComparisonBaseContext) {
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

  const firstParent = await tryResolveSingleLine(['rev-parse', `${context.currentBranch}^`], context.cwd)
  return firstParent && firstParent !== currentHead ? firstParent : currentHead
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
