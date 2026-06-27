import fs from 'node:fs/promises'
import path from 'node:path'

import { getCopyExcludePatterns, getCopyIncludePatterns, getPostCreateHooks } from './config.js'
import { copyConfiguredSources } from './copy.js'
import { UserError } from './errors.js'
import { getCurrentWorktreeRoot, runBashCommand } from './git.js'

export async function runPostCreateHooks(
  targetPath: string,
  commands: string[],
  options: { emptyMessage?: string } = {},
) {
  if (commands.length === 0) {
    if (options.emptyMessage) {
      process.stdout.write(`${options.emptyMessage}\n`)
    }

    return
  }

  process.stdout.write('Running post-create hooks\n')

  for (const command of commands) {
    const result = await runBashCommand(command, {
      allowFailure: true,
      cwd: targetPath,
      mirrorOutput: true,
    })

    if (result.exitCode !== 0) {
      throw new UserError(`post-create hook failed with exit code ${result.exitCode}: ${command}`)
    }
  }
}

export async function replayPostCreateHook(directory: string, cwd?: string) {
  const targetPath = path.resolve(cwd ?? process.cwd(), directory)
  const stats = await getExistingDirectoryStats(targetPath, directory)

  if (!stats.isDirectory()) {
    throw new UserError(`not a directory: ${directory}`)
  }

  const commands = await getPostCreateHooks(cwd)
  await runPostCreateHooks(targetPath, commands, { emptyMessage: 'No post-create hooks configured' })
}

export async function replayCopyHook(directory: string, cwd?: string) {
  const targetPath = path.resolve(cwd ?? process.cwd(), directory)
  const stats = await getExistingDirectoryStats(targetPath, directory)

  if (!stats.isDirectory()) {
    throw new UserError(`not a directory: ${directory}`)
  }

  const [sourceRoot, includePatterns, excludePatterns] = await Promise.all([
    getCurrentWorktreeRoot(cwd),
    getCopyIncludePatterns(cwd),
    getCopyExcludePatterns(cwd),
  ])

  await copyConfiguredSources(sourceRoot, targetPath, includePatterns, excludePatterns)
}

async function getExistingDirectoryStats(targetPath: string, directory: string) {
  try {
    return await fs.stat(targetPath)
  } catch {
    throw new UserError(`directory does not exist: ${directory}`)
  }
}
