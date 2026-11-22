import fs from 'node:fs/promises'
import path from 'node:path'

import { replayCopyHook } from '../src/hooks.js'
import { describeCopySourceTests } from './copy-source-suite.js'
import { createOutputCapture } from './helpers.js'

describeCopySourceTests('copy hook replay sources', async ({ repoPath, rootPath }) => {
  const targetDir = path.join(rootPath, 'target')
  await fs.mkdir(targetDir, { recursive: true })
  const capture = createOutputCapture(repoPath)

  await replayCopyHook(targetDir, capture.context)
  return targetDir
})
