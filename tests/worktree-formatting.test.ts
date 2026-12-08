import { describe, expect, it } from 'vitest'

import { formatWorktreeList, type WorktreeEntry } from '../src/worktrees.js'

describe('core helpers worktree formatting', () => {
  it('aligns branch and path columns for worktree entries', () => {
    const output = formatWorktreeList([
      createWorktreeEntry({ branch: 'main', head: '1111111', path: '/tmp/repo' }),
      createWorktreeEntry({ branch: 'feature/demo', head: '2222222', path: '/tmp/feature/demo' }),
    ])

    expect(output).toBe('main          /tmp/repo\nfeature/demo  /tmp/feature/demo')
  })

  it('uses the detached fallback label for detached worktrees', () => {
    const output = formatWorktreeList([
      createWorktreeEntry({ branch: null, detached: true, head: '2222222', path: '/tmp/detached' }),
    ])

    expect(output.split(/\s{2,}/u)[0]).toBe('(detached)')
  })

  it('appends comma-joined flags for worktree entries', () => {
    const output = formatWorktreeList([
      createWorktreeEntry({ branch: 'main', head: '1111111', locked: true, path: '/tmp/repo', prunable: true }),
    ])

    expect(output).toBe('main  /tmp/repo  locked,prunable')
  })

  it('includes the bare flag for bare worktree entries', () => {
    const output = formatWorktreeList([
      createWorktreeEntry({ bare: true, branch: null, head: null, path: '/tmp/repo.git' }),
    ])

    expect(output.split(/\s{2,}/u)[2]).toBe('bare')
  })

  it('returns an empty string when formatting an empty worktree list', () => {
    expect(formatWorktreeList([])).toBe('')
  })

  it('aligns columns when only some worktree entries have flags', () => {
    const output = formatWorktreeList([
      createWorktreeEntry({ branch: 'main', head: '1111111', path: '/tmp/repo' }),
      createWorktreeEntry({ branch: 'feature', head: '2222222', locked: true, path: '/tmp/feature' }),
    ])

    expect(output).toBe('main     /tmp/repo\nfeature  /tmp/feature  locked')
  })
})

function createWorktreeEntry(overrides: Partial<WorktreeEntry> & Pick<WorktreeEntry, 'path'>) {
  return {
    bare: false,
    branch: 'main',
    detached: false,
    head: '1111111',
    locked: false,
    prunable: false,
    ...overrides,
  } satisfies WorktreeEntry
}
