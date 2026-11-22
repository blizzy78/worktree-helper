import { describe, expect, it } from 'vitest'

import type { WorktreeInfo } from '../src/types.js'
import { formatWorktreeList, parseWorktreeList } from '../src/worktrees.js'

describe('core helpers worktree formatting', () => {
  it('parses git worktree porcelain output', () => {
    const output = [
      'worktree /tmp/repo',
      'HEAD 1111111',
      'branch refs/heads/main',
      '',
      'worktree /tmp/feature/demo',
      'HEAD 2222222',
      'branch refs/heads/feature/demo',
      '',
    ].join('\0')

    expect(parseWorktreeList(output)).toEqual([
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
    ] satisfies WorktreeInfo[])
  })

  it('formats worktree entries for list output', () => {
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
        branch: null,
        detached: true,
        head: '2222222',
        locked: false,
        path: '/tmp/detached',
        prunable: true,
      },
    ])

    expect(output).toBe('main        /tmp/repo\n(detached)  /tmp/detached  detached,prunable')
  })
})
