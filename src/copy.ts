import fg from 'fast-glob'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

import { UserError } from './errors.js'

const INTERNAL_COPY_EXCLUDES = ['.git', '.git/**']

export async function copyConfiguredSources(
  sourceRoot: string,
  targetRoot: string,
  includePatterns: string[],
  excludePatterns: string[],
) {
  if (includePatterns.length === 0) {
    return
  }

  const sourcePaths = await resolveCopySources(sourceRoot, includePatterns, excludePatterns)

  if (sourcePaths.length === 0) {
    return
  }

  process.stdout.write('Copying files\n')

  for (const relativePath of sourcePaths) {
    const sourcePath = path.join(sourceRoot, relativePath)
    const targetPath = path.join(targetRoot, relativePath)
    await fs.mkdir(path.dirname(targetPath), { recursive: true })
    await copySource(sourcePath, targetPath)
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

    return false
  }

  if (sourceIsDirectory !== targetIsDirectory) {
    throw new UserError(
      `cannot overwrite ${targetIsDirectory ? 'directory' : 'non-directory'} ${targetPath} with ${sourceIsDirectory ? 'directory' : 'non-directory'} ${sourcePath}`,
    )
  }

  if (sourceStats.isSymbolicLink()) {
    if (sourceTargetStats && !targetStats.isSymbolicLink()) {
      const [resolvedSource, resolvedTarget] = await Promise.all([fs.realpath(sourcePath), fs.realpath(targetPath)])

      if (resolvedSource === resolvedTarget) {
        throw new UserError(`cannot overwrite source symlink target: ${sourcePath} -> ${targetPath}`)
      }
    }

    await fs.unlink(targetPath)
  }

  return true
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
  const sortedPaths = [...paths].sort(comparePathDepth)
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
