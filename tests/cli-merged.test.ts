import { describe, expect, it } from 'vitest'

import { invokeCLI, setupOverwrittenMergeHistory, withTempRepo } from './helpers.js'

describe('CLI merged command wiring', () => {
  it('reports when merged finds no other local branches', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const result = await invokeCLI(['merged'], repoPath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe('No other local branches to compare\n')
    })
  })

  it('forwards the -n search limit on merged', async () => {
    await withTempRepo(async ({ runtime, workspace }) => {
      const featurePath = await setupOverwrittenMergeHistory(workspace, runtime, 0)

      const result = await invokeCLI(['merged', '-n', '1', 'main'], featurePath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(
        '\u001B[31mmain\u001B[0m  \u001B[31mpartial or none (within latest 1 commits)\u001B[0m\n',
      )
    })
  })

  it('forwards the unlimited search limit on merged beyond the default search window', async () => {
    await withTempRepo(async ({ runtime, workspace }) => {
      const featurePath = await setupOverwrittenMergeHistory(workspace, runtime, 51)

      const result = await invokeCLI(['merged', '--number', 'all', 'main'], featurePath)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe('\u001B[32mmain\u001B[0m  \u001B[32mexact\u001B[0m\n')
    })
  })

  it('rejects an unsafe integer --number value on merged', async () => {
    await withTempRepo(async ({ repoPath }) => {
      const result = await invokeCLI(['merged', '--number=9007199254740992'], repoPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain(
        "error: option '-n, --number <number>' argument '9007199254740992' is invalid. must be a positive integer or \"all\"",
      )
    })
  })
})
