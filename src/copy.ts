import fg from 'fast-glob'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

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
    const sourceStats = await fs.lstat(sourcePath)

    await fs.mkdir(path.dirname(targetPath), { recursive: true })
    await fs.cp(sourcePath, targetPath, {
      dereference: false,
      force: true,
      mode: constants.COPYFILE_FICLONE,
      preserveTimestamps: true,
      recursive: sourceStats.isDirectory(),
      verbatimSymlinks: true,
    })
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
