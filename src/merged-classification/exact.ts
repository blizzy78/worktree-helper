import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { runGit } from '../git.js'
import { registerTempPathForCleanup, unregisterTempPathForCleanup } from '../temp-paths.js'
import type { MergeClassificationContext } from './context.js'

export async function classifyExactMerge(context: MergeClassificationContext) {
  const diffResult = await runGit(['diff', '--binary', `${context.comparisonBase}..${context.currentBranch}`], {
    cwd: context.cwd,
  })

  if (diffResult.stdout.length === 0) {
    return true
  }

  const historyCommits = await listTargetHistoryCommits(context)

  if (historyCommits.length === 0) {
    return false
  }

  const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'wth-merged-'))
  const patchPath = path.join(tempDirectory, 'branch.patch')
  const indexPath = path.join(tempDirectory, 'index')
  const env = { ...process.env, GIT_INDEX_FILE: indexPath } satisfies NodeJS.ProcessEnv
  registerTempPathForCleanup(tempDirectory)

  try {
    await fs.writeFile(patchPath, diffResult.stdout, 'utf8')

    for (const commit of historyCommits) {
      if (await commitContainsPatchExactly(commit, patchPath, env, context.cwd)) {
        return true
      }
    }

    return false
  } finally {
    await fs.rm(tempDirectory, { force: true, recursive: true })
    unregisterTempPathForCleanup(tempDirectory)
  }
}

async function listTargetHistoryCommits(context: MergeClassificationContext) {
  const result = await runGit(
    ['rev-list', '--first-parent', '--reverse', `${context.comparisonBase}..${context.targetBranch}`],
    {
      cwd: context.cwd,
    },
  )

  return result.stdout
    .split(/\r?\n/u)
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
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