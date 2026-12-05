import { createWorktree } from '../src/worktrees.js'
import { describeCopySourceTests } from './copy-source-suite.js'
import { createOutputCapture } from './helpers.js'

describeCopySourceTests('worktree creation copy sources', async ({ workspace }) => {
  const capture = createOutputCapture()
  return await createWorktree(workspace, 'alpha', capture.output)
})
