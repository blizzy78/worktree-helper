import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { invokeCLI, withTempDir } from './helpers.js'

describe('CLI repository preflight outside a git repository', () => {
  it.each([
    ['ls', ['ls']],
    ['new', ['new', 'alpha']],
    ['merged', ['merged']],
    ['rm', ['rm', 'alpha']],
    ['config get', ['config', 'get', 'worktrees.dir']],
    ['config set', ['config', 'set', 'worktrees.dir', '../trees']],
    ['config add', ['config', 'add', 'copy.include', 'notes.local']],
    ['config unset', ['config', 'unset', 'worktrees.dir']],
  ])('fails %s with repository preflight outside a git repository', async (_label, argv) => {
    await withTempDir(async (rootPath) => {
      const result = await invokeCLI(argv, rootPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('current working directory is not inside a git repository')
    })
  })

  it('fails run-hook post-create with repository preflight outside a git repository', async () => {
    await withTempDir(async (rootPath) => {
      const targetDir = path.join(rootPath, 'target')
      await fs.mkdir(targetDir, { recursive: true })

      const result = await invokeCLI(['run-hook', 'post-create', targetDir], rootPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('current working directory is not inside a git repository')
    })
  })

  it.each([
    ['run-hook post-create', ['run-hook', 'post-create', 'missing-dir']],
    ['run-hook copy', ['run-hook', 'copy', 'missing-dir']],
  ])('fails repository preflight before checking target existence for %s', async (_label, argv) => {
    await withTempDir(async (rootPath) => {
      const result = await invokeCLI(argv, rootPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('current working directory is not inside a git repository')
      expect(result.stderr).not.toContain('directory does not exist')
    })
  })
})

describe('CLI argument validation before repository preflight', () => {
  it.each([
    ['missing required branch argument', ['new'], "error: missing required argument 'branch'"],
    [
      'empty config key',
      ['config', 'get', ''],
      "error: command-argument value '' is invalid for argument 'key'. must not be empty",
    ],
    [
      'empty new branch',
      ['new', ''],
      "error: command-argument value '' is invalid for argument 'branch'. must not be empty",
    ],
    [
      'empty rm branch',
      ['rm', ''],
      "error: command-argument value '' is invalid for argument 'branch'. must not be empty",
    ],
    [
      'empty merged branch',
      ['merged', ''],
      "error: command-argument value '' is invalid for argument 'branches'. must not be empty",
    ],
    [
      'empty --from value',
      ['new', 'alpha', '--from', ''],
      "error: option '-f, --from <commit-ish>' argument '' is invalid. must not be empty",
    ],
    [
      'empty -f value',
      ['new', 'alpha', '-f', ''],
      "error: option '-f, --from <commit-ish>' argument '' is invalid. must not be empty",
    ],
    [
      'empty --dir value',
      ['new', 'alpha', '--dir', ''],
      "error: option '-d, --dir <directory>' argument '' is invalid. must not be empty",
    ],
    [
      'empty -d value',
      ['new', 'alpha', '-d', ''],
      "error: option '-d, --dir <directory>' argument '' is invalid. must not be empty",
    ],
    [
      'empty run-hook copy directory',
      ['run-hook', 'copy', ''],
      "error: command-argument value '' is invalid for argument 'directory'. must not be empty",
    ],
    [
      'empty run-hook post-create directory',
      ['run-hook', 'post-create', ''],
      "error: command-argument value '' is invalid for argument 'directory'. must not be empty",
    ],
    [
      'zero -n value',
      ['merged', '-n', '0'],
      "error: option '-n, --number <number>' argument '0' is invalid. must be a positive integer or \"all\"",
    ],
    [
      'non-numeric --number value',
      ['merged', '--number', 'invalid'],
      "error: option '-n, --number <number>' argument 'invalid' is invalid. must be a positive integer or \"all\"",
    ],
    [
      'empty --number value',
      ['merged', '--number='],
      "error: option '-n, --number <number>' argument '' is invalid. must be a positive integer or \"all\"",
    ],
  ])('fails argument validation before repository preflight for %s', async (_label, argv, expectedError) => {
    await withTempDir(async (rootPath) => {
      const result = await invokeCLI(argv, rootPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain(expectedError)
      expect(result.stderr).not.toContain('current working directory is not inside a git repository')
    })
  })
})
