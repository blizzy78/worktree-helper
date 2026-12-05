import fg from 'fast-glob'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import picomatch from 'picomatch'

import { getCopyExcludePatterns, getCopyIncludePatterns, getPostCreateHooks } from './config.js'
import { UserError } from './errors.js'
import { type RepositoryWorkspace, runBashCommand } from './git.js'
import type { OutputStreams } from './types.js'

const INTERNAL_COPY_EXCLUDES = ['.git', '.git/**']

type ExcludeMatcher = (relativePath: string, isDirectory: boolean) => boolean

interface CopyState {
  fileCount: number
  isExcluded: ExcludeMatcher
  sourceRoot: string
}

interface RealDirectoryParentSegment {
  linkTarget: null
  relativePath: string
}

interface SymlinkParentSegment {
  linkTarget: string
  relativePath: string
}

type SourceParentSegment = RealDirectoryParentSegment | SymlinkParentSegment

interface CopyPlanEntry {
  hasSymlinkParent: boolean
  parentSegments: SourceParentSegment[]
  relativePath: string
}

export async function runWorktreeCreatedHooks(
  workspace: RepositoryWorkspace,
  targetPath: string,
  output: OutputStreams = {},
) {
  await runConfiguredCopy(workspace, targetPath, output)
  await runConfiguredPostCreateHooks(workspace, targetPath, output)
}

export async function replayPostCreateHook(
  workspace: RepositoryWorkspace,
  directory: string,
  output: OutputStreams = {},
) {
  const targetPath = await resolveReplayDirectory(directory, workspace.cwd)

  await runConfiguredPostCreateHooks(workspace, targetPath, output, 'No post-create hooks configured')
}

export async function replayCopyHook(workspace: RepositoryWorkspace, directory: string, output: OutputStreams = {}) {
  const targetPath = await resolveReplayDirectory(directory, workspace.cwd)
  await workspace.ensureDisjointTarget(targetPath)

  await runConfiguredCopy(workspace, targetPath, output)
}

async function runConfiguredPostCreateHooks(
  workspace: RepositoryWorkspace,
  targetPath: string,
  output: OutputStreams,
  emptyMessage?: string,
) {
  const commands = await getPostCreateHooks(workspace)
  const stdout = output.stdout ?? process.stdout

  if (commands.length === 0) {
    if (emptyMessage) {
      stdout.write(`${emptyMessage}\n`)
    }

    return
  }

  stdout.write('Running post-create hooks\n')

  for (const command of commands) {
    const result = await runBashCommand(command, {
      cwd: targetPath,
      mirrorOutput: true,
      stderr: output.stderr,
      stdout,
    })

    if (result.exitCode !== 0) {
      throw new UserError(`post-create hook failed with exit code ${result.exitCode}: ${command}`)
    }
  }
}

async function runConfiguredCopy(workspace: RepositoryWorkspace, targetRoot: string, output: OutputStreams) {
  const [includePatterns, excludePatterns] = await Promise.all([
    getCopyIncludePatterns(workspace),
    getCopyExcludePatterns(workspace),
  ])

  if (includePatterns.length === 0) {
    return
  }

  const sourceRoot = workspace.rootPath
  const stdout = output.stdout ?? process.stdout
  stdout.write('Copying files\n')

  const effectiveExcludes = [...INTERNAL_COPY_EXCLUDES, ...excludePatterns]
  const sourcePaths = await resolveCopySources(sourceRoot, includePatterns, effectiveExcludes)
  const copyPlan = await buildCopyPlan(sourceRoot, sourcePaths)
  const copyState = {
    fileCount: 0,
    isExcluded: createExcludeMatcher(effectiveExcludes),
    sourceRoot,
  } satisfies CopyState

  for (const entry of copyPlan) {
    await copyPlannedEntry(targetRoot, entry, copyState)
  }

  stdout.write(`${formatCopySummary(copyState.fileCount, targetRoot)}\n`)
}

async function copyPlannedEntry(targetRoot: string, entry: CopyPlanEntry, copyState: CopyState) {
  const sourcePath = path.join(copyState.sourceRoot, entry.relativePath)
  const targetPath = path.join(targetRoot, entry.relativePath)

  if (entry.hasSymlinkParent) {
    await prepareSymlinkParents(targetRoot, entry)
  }

  await fs.rm(targetPath, { force: true, recursive: true })

  if (!entry.hasSymlinkParent) {
    await fs.mkdir(path.dirname(targetPath), { recursive: true })
  }

  await copySource(sourcePath, targetPath, copyState)
}

async function buildCopyPlan(sourceRoot: string, sourcePaths: string[]) {
  const sortedPaths = sourcePaths.sort(comparePathDepth)
  const inspectedEntries = await Promise.all(
    sortedPaths.map((relativePath) => inspectCopyPlanEntry(sourceRoot, relativePath)),
  )
  const prunedEntries = pruneCoveredEntries(inspectedEntries)
  const directEntries: CopyPlanEntry[] = []
  const symlinkParentEntries: CopyPlanEntry[] = []

  for (const entry of prunedEntries) {
    if (entry.hasSymlinkParent) {
      symlinkParentEntries.push(entry)
    } else {
      directEntries.push(entry)
    }
  }

  return [...directEntries, ...symlinkParentEntries]
}

async function inspectCopyPlanEntry(sourceRoot: string, relativePath: string): Promise<CopyPlanEntry> {
  const segments = relativePath.split('/')
  const parentSegments: SourceParentSegment[] = []
  let hasSymlinkParent = false

  for (let index = 0; index < segments.length - 1; index += 1) {
    const segmentRelativePath = segments.slice(0, index + 1).join('/')
    const sourceSegmentPath = path.join(sourceRoot, segmentRelativePath)
    const stats = await fs.lstat(sourceSegmentPath)

    if (stats.isSymbolicLink()) {
      hasSymlinkParent = true
      parentSegments.push({
        linkTarget: await fs.readlink(sourceSegmentPath),
        relativePath: segmentRelativePath,
      })
      continue
    }

    parentSegments.push({
      linkTarget: null,
      relativePath: segmentRelativePath,
    })
  }

  return {
    hasSymlinkParent,
    parentSegments,
    relativePath,
  }
}

function pruneCoveredEntries(entries: CopyPlanEntry[]) {
  const keptEntries: CopyPlanEntry[] = []

  for (const candidate of entries) {
    if (keptEntries.some((existing) => isCoveredByAncestor(candidate, existing.relativePath))) {
      continue
    }

    keptEntries.push(candidate)
  }

  return keptEntries
}

function isCoveredByAncestor(candidate: CopyPlanEntry, ancestorPath: string) {
  if (candidate.relativePath === ancestorPath) {
    return true
  }

  const ancestorIndex = candidate.parentSegments.findIndex((segment) => segment.relativePath === ancestorPath)

  if (ancestorIndex === -1) {
    return false
  }

  return candidate.parentSegments.slice(ancestorIndex).every((segment) => segment.linkTarget === null)
}

async function prepareSymlinkParents(targetRoot: string, entry: CopyPlanEntry) {
  for (const segment of entry.parentSegments) {
    const targetSegmentPath = path.join(targetRoot, segment.relativePath)

    if (segment.linkTarget === null) {
      await fs.mkdir(targetSegmentPath, { recursive: true })
      continue
    }

    await fs.rm(targetSegmentPath, { force: true, recursive: true })
    await fs.symlink(segment.linkTarget, targetSegmentPath)
    await ensureResolvedTargetDirectory(targetSegmentPath, segment, entry.relativePath)
  }
}

async function ensureResolvedTargetDirectory(
  targetSegmentPath: string,
  segment: SymlinkParentSegment,
  entryRelativePath: string,
) {
  const isDirectory = await resolvesToExistingDirectory(targetSegmentPath)

  if (!isDirectory) {
    throw new UserError(
      `cannot copy ${entryRelativePath}: symlink ${segment.relativePath} points to ${segment.linkTarget}, which does not exist as a directory in the target`,
    )
  }
}

async function resolvesToExistingDirectory(targetPath: string) {
  try {
    return (await fs.stat(targetPath)).isDirectory()
  } catch (error) {
    if (isTargetResolutionError(error)) {
      return false
    }

    throw error
  }
}

function isTargetResolutionError(error: unknown) {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error.code === 'ELOOP')
  )
}

function formatCopySummary(fileCount: number, targetRoot: string) {
  const unit = fileCount === 1 ? 'file' : 'files'

  return `Copied ${fileCount} ${unit} to ${targetRoot}`
}

async function resolveReplayDirectory(directory: string, cwd: string) {
  const targetPath = path.resolve(cwd, directory)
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

async function copySource(sourcePath: string, targetPath: string, copyState: CopyState) {
  await fs.cp(sourcePath, targetPath, {
    dereference: false,
    filter: (source) => includeAndCountCopyEntry(source, copyState),
    force: true,
    mode: constants.COPYFILE_FICLONE,
    preserveTimestamps: true,
    recursive: true,
    verbatimSymlinks: true,
  })
}

async function includeAndCountCopyEntry(sourcePath: string, copyState: CopyState) {
  const sourceStats = await fs.lstat(sourcePath)
  const relativePath = toPOSIXRelativePath(copyState.sourceRoot, sourcePath)

  if (copyState.isExcluded(relativePath, sourceStats.isDirectory())) {
    return false
  }

  if (!sourceStats.isDirectory()) {
    copyState.fileCount += 1
  }

  return true
}

function createExcludeMatcher(excludePatterns: string[]): ExcludeMatcher {
  const match = picomatch(excludePatterns, {
    dot: true,
    nobrace: true,
    nocase: false,
    noext: true,
  })

  return (relativePath, isDirectory) => match(relativePath) || (isDirectory && match(`${relativePath}/`))
}

function toPOSIXRelativePath(rootPath: string, entryPath: string) {
  return path.relative(rootPath, entryPath).replaceAll('\\', '/')
}

async function resolveCopySources(sourceRoot: string, includePatterns: string[], effectiveExcludes: string[]) {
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

  return matches.flatMap((match) => {
    const normalizedMatch = normalizeRelativePath(match)

    return normalizedMatch === null ? [] : [normalizedMatch]
  })
}

function normalizeRelativePath(value: string) {
  const normalizedValue = value.replaceAll('\\', '/').replace(/\/+$/u, '')

  if (normalizedValue.length === 0 || normalizedValue === '.') {
    return null
  }

  return normalizedValue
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
