import { createWorktree } from '../src/worktrees.js'
import { describeCopySourceTests } from './copy-source-suite.js'
import { createOutputCapture } from './helpers.js'

describeCopySourceTests('worktree creation copy sources', async ({ repoPath }) => {
  const capture = createOutputCapture(repoPath)
  return await createWorktree('alpha', undefined, capture.context)
})
