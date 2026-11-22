import { describe, expect, it } from 'vitest'

import { runInTempDir } from './helpers.js'

describe('worktree-helper CLI repository preflight outside a git repository', () => {
  it.each([
    'ls',
    'new alpha',
    'merged',
    'rm alpha',
    'config set worktrees.dir ../trees',
    'config add copy.include notes.local',
    'config unset worktrees.dir',
  ])('fails %s with repository preflight outside a git repository', (command) => {
    const result = runInTempDir(
      `
node "$WTH_CLI" ${command}
`,
      { strict: false },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('current working directory is not inside a git repository')
  })
})
