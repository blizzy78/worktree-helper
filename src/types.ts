export interface CommandContext {
  cwd?: string
  stderr?: OutputWriter
  stdout?: OutputWriter
}

export interface CommandResult {
  exitCode: number
  stderr: string
  stdout: string
}

export interface OutputWriter {
  write(chunk: string): unknown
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
