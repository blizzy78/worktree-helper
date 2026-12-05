import fs from 'node:fs/promises'
import path from 'node:path'

import { replayCopyHook } from '../src/hooks.js'
import { describeCopySourceTests } from './copy-source-suite.js'
import { createOutputCapture } from './helpers.js'

describeCopySourceTests('copy hook replay sources', async ({ rootPath, workspace }) => {
  const targetDir = path.join(rootPath, 'target')
  await fs.mkdir(targetDir, { recursive: true })
  const capture = createOutputCapture()

  await replayCopyHook(workspace, targetDir, capture.output)
  return targetDir
})
