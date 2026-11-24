import { describe, expect, it } from 'vitest'

import { formatWorktreeList } from '../src/worktrees.js'

describe('core helpers worktree formatting', () => {
  it('aligns branch and path columns for worktree entries', () => {
    const output = formatWorktreeList([
      {
        bare: false,
        branch: 'main',
        detached: false,
        head: '1111111',
        locked: false,
        path: '/tmp/repo',
        prunable: false,
      },
      {
        bare: false,
        branch: 'feature/demo',
        detached: false,
        head: '2222222',
        locked: false,
        path: '/tmp/feature/demo',
        prunable: false,
      },
    ])

    expect(output).toBe('main          /tmp/repo\nfeature/demo  /tmp/feature/demo')
  })

  it('uses the detached fallback label for detached worktrees', () => {
    const output = formatWorktreeList([
      {
        bare: false,
        branch: null,
        detached: true,
        head: '2222222',
        locked: false,
        path: '/tmp/detached',
        prunable: false,
      },
    ])

    expect(output.split(/\s{2,}/u)[0]).toBe('(detached)')
  })

  it('appends comma-joined flags for worktree entries', () => {
    const output = formatWorktreeList([
      {
        bare: false,
        branch: 'main',
        detached: false,
        head: '1111111',
        locked: true,
        path: '/tmp/repo',
        prunable: true,
      },
    ])

    expect(output).toBe('main  /tmp/repo  locked,prunable')
  })
})
