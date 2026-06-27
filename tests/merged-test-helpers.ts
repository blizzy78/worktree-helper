import { mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'

import { runBashCommand, runGit } from '../src/git.js'

export async function withGitRepository(commands: string[], run: (cwd: string) => Promise<void>) {
  const cwd = mkdtempSync(path.join('/tmp', 'worktree-helper-merged-'))

  try {
    await runBashCommand(
      [
        'git init -b main >/dev/null',
        'git config user.name tester',
        'git config user.email tester@example.com',
        'echo initial > README.md',
        'git add README.md',
        'git commit -m init >/dev/null',
        ...commands,
      ].join('\n'),
      { cwd },
    )

    await run(cwd)
  } finally {
    rmSync(cwd, { force: true, recursive: true })
  }
}

export async function resolveRevision(revision: string, cwd: string) {
  const result = await runGit(['rev-parse', '--verify', revision], { cwd })
  return result.stdout.trim()
}
