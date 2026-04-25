export interface CommandResult {
  exitCode: number
  stderr: string
  stdout: string
}

export interface WorktreeInfo {
  bare: boolean
  branch: string | null
  detached: boolean
  head: string | null
  locked: boolean
  path: string
  prunable: boolean
}
