import fs from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { invokeCLI, withTempDir } from './helpers.js'

describe('CLI repository preflight outside a git repository', () => {
  it.each([
    [['ls']],
    [['new', 'alpha']],
    [['merged']],
    [['rm', 'alpha']],
    [['config', 'get', 'worktrees.dir']],
    [['config', 'set', 'worktrees.dir', '../trees']],
    [['config', 'add', 'copy.include', 'notes.local']],
    [['config', 'unset', 'worktrees.dir']],
  ])('fails %s with repository preflight outside a git repository', async (argv) => {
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

  it.each([[['run-hook', 'post-create', 'missing-dir']], [['run-hook', 'copy', 'missing-dir']]])(
    'fails repository preflight before checking target existence for %s',
    async (argv) => {
      await withTempDir(async (rootPath) => {
        const result = await invokeCLI(argv, rootPath)

        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('current working directory is not inside a git repository')
        expect(result.stderr).not.toContain('directory does not exist')
      })
    },
  )

  it.each([
    [['config', 'get'], "error: missing required argument 'key'"],
    [['new'], "error: missing required argument 'branch'"],
    [['new', 'alpha', '--dir', ''], "error: option '-d, --dir <directory>' argument '' is invalid. must not be empty"],
    [['new', 'alpha', '-d', ''], "error: option '-d, --dir <directory>' argument '' is invalid. must not be empty"],
    [
      ['merged', '-n', '0'],
      'error: option \'-n, --number <number>\' argument \'0\' is invalid. must be a positive integer or "all"',
    ],
    [
      ['merged', '--number', 'invalid'],
      'error: option \'-n, --number <number>\' argument \'invalid\' is invalid. must be a positive integer or "all"',
    ],
    [
      ['merged', '--number='],
      'error: option \'-n, --number <number>\' argument \'\' is invalid. must be a positive integer or "all"',
    ],
    [['run-hook', 'missing', 'anything'], "error: unknown command 'missing'"],
    [['run-hook', 'copy'], "error: missing required argument 'directory'"],
    [['run-hook', 'post-create'], "error: missing required argument 'directory'"],
    [['run-hook', 'copy', 'target', 'extra'], 'error: too many arguments for'],
    [['run-hook', 'post-create', 'target', 'extra'], 'error: too many arguments for'],
  ])('fails argument validation before repository preflight for %s', async (argv, expectedError) => {
    await withTempDir(async (rootPath) => {
      const result = await invokeCLI(argv, rootPath)

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain(expectedError)
      expect(result.stderr).not.toContain('current working directory is not inside a git repository')
    })
  })
})
