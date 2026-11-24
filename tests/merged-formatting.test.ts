import { describe, expect, it } from 'vitest'

import { formatMergedBranchStatuses } from '../src/merged.js'

describe('merged branch formatting', () => {
  it('reports when there are no comparison branches', () => {
    expect(formatMergedBranchStatuses([])).toBe('No other local branches to compare')
  })

  it('annotates bounded partial-or-none classification', () => {
    expect(formatMergedBranchStatuses([{ branch: 'main', kind: 'partial-or-none', searchLimit: 12 }])).toBe(
      '\u001B[31mmain\u001B[0m  \u001B[31mpartial or none (within latest 12 commits)\u001B[0m',
    )
  })

  it('formats aligned merged branch statuses with colors', () => {
    const output = formatMergedBranchStatuses([
      { branch: 'main', kind: 'exact' },
      { branch: 'release', kind: 'merged-with-changes' },
      { branch: 'topic', kind: 'partial-or-none' },
    ])

    expect(output).toBe(
      '\u001B[32mmain\u001B[0m     \u001B[32mexact\u001B[0m\n\u001B[38;5;214mrelease\u001B[0m  \u001B[38;5;214mmerged with changes\u001B[0m\n\u001B[31mtopic\u001B[0m    \u001B[31mpartial or none\u001B[0m',
    )
  })
})
