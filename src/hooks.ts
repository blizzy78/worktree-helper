import fg from 'fast-glob'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

import { getCopyExcludePatterns, getCopyIncludePatterns, getPostCreateHooks } from './config.js'
import { UserError } from './errors.js'
import { getCurrentWorktreeRoot, runBashCommand } from './git.js'
import type { CommandContext } from './types.js'

const INTERNAL_COPY_EXCLUDES = ['.git', '.git/**']

export async function runWorktreeCreatedHooks(targetPath: string, context: CommandContext = {}) {
  await runConfiguredCopy(targetPath, context)
  await runConfiguredPostCreateHooks(targetPath, context)
}

export async function replayPostCreateHook(directory: string, context: CommandContext = {}) {
  const targetPath = await resolveReplayDirectory(directory, context.cwd)

  await runConfiguredPostCreateHooks(targetPath, context, 'No post-create hooks configured')
}

export async function replayCopyHook(directory: string, context: CommandContext = {}) {
  const targetPath = await resolveReplayDirectory(directory, context.cwd)

  await runConfiguredCopy(targetPath, context)
}

async function runConfiguredPostCreateHooks(targetPath: string, context: CommandContext, emptyMessage?: string) {
  const commands = await getPostCreateHooks(context.cwd)
  const stdout = context.stdout ?? process.stdout

  if (commands.length === 0) {
    if (emptyMessage) {
      stdout.write(`${emptyMessage}\n`)
    }

    return
  }

  stdout.write('Running post-create hooks\n')

  for (const command of commands) {
    const result = await runBashCommand(command, {
      allowFailure: true,
      cwd: targetPath,
      mirrorOutput: true,
      stderr: context.stderr,
      stdout,
    })

    if (result.exitCode !== 0) {
      throw new UserError(`post-create hook failed with exit code ${result.exitCode}: ${command}`)
    }
  }
}

async function runConfiguredCopy(targetRoot: string, context: CommandContext) {
  const [sourceRoot, includePatterns, excludePatterns] = await Promise.all([
    getCurrentWorktreeRoot(context.cwd),
    getCopyIncludePatterns(context.cwd),
    getCopyExcludePatterns(context.cwd),
  ])

  if (includePatterns.length === 0) {
    return
  }

  const sourcePaths = await resolveCopySources(sourceRoot, includePatterns, excludePatterns)

  if (sourcePaths.length === 0) {
    return
  }

  const stdout = context.stdout ?? process.stdout
  stdout.write('Copying files\n')

  for (const relativePath of sourcePaths) {
    const sourcePath = path.join(sourceRoot, relativePath)
    const targetPath = path.join(targetRoot, relativePath)

    await fs.mkdir(path.dirname(targetPath), { recursive: true })
    await copySource(sourcePath, targetPath)
  }
}

async function resolveReplayDirectory(directory: string, cwd?: string) {
  const targetPath = path.resolve(cwd ?? process.cwd(), directory)
  const stats = await getExistingDirectoryStats(targetPath, directory)

  if (!stats.isDirectory()) {
    throw new UserError(`not a directory: ${directory}`)
  }

  return targetPath
}

async function getExistingDirectoryStats(targetPath: string, directory: string) {
  try {
    return await fs.stat(targetPath)
  } catch {
    throw new UserError(`directory does not exist: ${directory}`)
  }
}

async function copySource(sourcePath: string, targetPath: string, activeDirectoryCopies = new Set<string>()) {
  await fs.cp(sourcePath, targetPath, {
    dereference: false,
    filter: (source, target) => prepareCopyTarget(source, target, activeDirectoryCopies),
    force: true,
    mode: constants.COPYFILE_FICLONE,
    preserveTimestamps: true,
    recursive: true,
    verbatimSymlinks: true,
  })
}

async function prepareCopyTarget(sourcePath: string, targetPath: string, activeDirectoryCopies: Set<string>) {
  const [sourceStats, targetStats] = await Promise.all([fs.lstat(sourcePath), getExistingCopyStats(targetPath)])

  if (!targetStats || (!sourceStats.isSymbolicLink() && !targetStats.isSymbolicLink())) {
    return true
  }

  // Let fs.cp reject identical entries before removing anything.
  if (sourceStats.dev === targetStats.dev && sourceStats.ino === targetStats.ino) {
    return true
  }

  const sourceTargetStats = sourceStats.isSymbolicLink() ? await getExistingCopyStats(sourcePath, true) : sourceStats
  const sourceIsDirectory = sourceTargetStats?.isDirectory() === true
  const targetIsDirectory = targetStats.isSymbolicLink()
    ? (await getExistingCopyStats(targetPath, true))?.isDirectory() === true
    : targetStats.isDirectory()

  if (sourceIsDirectory && targetIsDirectory) {
    await mergeDirectoryTargets(sourcePath, targetPath, activeDirectoryCopies)
    return false
  }

  if (sourceIsDirectory !== targetIsDirectory) {
    throw new UserError(
      `cannot overwrite ${targetIsDirectory ? 'directory' : 'non-directory'} ${targetPath} with ${sourceIsDirectory ? 'directory' : 'non-directory'} ${sourcePath}`,
    )
  }

  if (!sourceStats.isSymbolicLink()) {
    return true
  }

  if (sourceTargetStats && !targetStats.isSymbolicLink()) {
    const [resolvedSource, resolvedTarget] = await Promise.all([fs.realpath(sourcePath), fs.realpath(targetPath)])

    if (resolvedSource === resolvedTarget) {
      throw new UserError(`cannot overwrite source symlink target: ${sourcePath} -> ${targetPath}`)
    }
  }

  await fs.unlink(targetPath)

  return true
}

async function mergeDirectoryTargets(sourcePath: string, targetPath: string, activeDirectoryCopies: Set<string>) {
  const [resolvedSource, resolvedTarget] = await Promise.all([fs.realpath(sourcePath), fs.realpath(targetPath)])
  const directoryPair = JSON.stringify([resolvedSource, resolvedTarget])

  if (activeDirectoryCopies.has(directoryPair)) {
    throw new UserError(`cannot merge cyclic directory symlinks: ${sourcePath} -> ${targetPath}`)
  }

  activeDirectoryCopies.add(directoryPair)

  try {
    await copySource(resolvedSource, resolvedTarget, activeDirectoryCopies)
  } finally {
    activeDirectoryCopies.delete(directoryPair)
  }
}

async function getExistingCopyStats(filePath: string, followSymlinks = false) {
  try {
    return await (followSymlinks ? fs.stat(filePath) : fs.lstat(filePath))
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined
    }

    throw error
  }
}

async function resolveCopySources(sourceRoot: string, includePatterns: string[], excludePatterns: string[]) {
  const effectiveExcludes = [...INTERNAL_COPY_EXCLUDES, ...excludePatterns]

  const matches = await fg(includePatterns, {
    braceExpansion: false,
    caseSensitiveMatch: true,
    cwd: sourceRoot,
    dot: true,
    extglob: false,
    followSymbolicLinks: false,
    ignore: effectiveExcludes,
    markDirectories: false,
    onlyFiles: false,
    unique: true,
  })

  const normalizedMatches = matches.flatMap((match) => {
    const normalizedMatch = normalizeRelativePath(match)

    return normalizedMatch === null ? [] : [normalizedMatch]
  })

  return pruneNestedPaths(normalizedMatches)
}

function normalizeRelativePath(value: string) {
  const normalizedValue = value.replaceAll('\\', '/').replace(/\/+$/u, '')

  if (normalizedValue.length === 0 || normalizedValue === '.') {
    return null
  }

  return normalizedValue
}

function pruneNestedPaths(paths: string[]) {
  const sortedPaths = paths.sort(comparePathDepth)
  const keptPaths: string[] = []

  for (const candidatePath of sortedPaths) {
    if (keptPaths.some((existingPath) => isSameOrNestedRelativePath(candidatePath, existingPath))) {
      continue
    }

    keptPaths.push(candidatePath)
  }

  return keptPaths
}

function comparePathDepth(left: string, right: string) {
  const depthDifference = getRelativePathDepth(left) - getRelativePathDepth(right)

  if (depthDifference !== 0) {
    return depthDifference
  }

  return left.localeCompare(right)
}

function getRelativePathDepth(value: string) {
  return value.split('/').length
}

function isSameOrNestedRelativePath(candidate: string, root: string) {
  return candidate === root || candidate.startsWith(`${root}/`)
}
