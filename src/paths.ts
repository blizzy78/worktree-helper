import fs from 'node:fs/promises'
import path from 'node:path'

import { UserError } from './errors.js'

export async function ensureDisjointRoots(sourceRoot: string, targetRoot: string) {
  const [resolvedSourceRoot, resolvedTargetRoot] = await Promise.all([
    resolveCanonicalPath(sourceRoot),
    resolveCanonicalPath(targetRoot),
  ])

  if (
    isSameOrNestedPath(resolvedTargetRoot, resolvedSourceRoot) ||
    isSameOrNestedPath(resolvedSourceRoot, resolvedTargetRoot)
  ) {
    throw new UserError(`target directory cannot overlap the current worktree root: ${targetRoot}`)
  }
}

async function resolveCanonicalPath(targetPath: string) {
  let currentPath = path.resolve(targetPath)
  const trailingSegments: string[] = []

  for (;;) {
    try {
      const resolvedAncestor = await fs.realpath(currentPath)

      return trailingSegments.length === 0
        ? resolvedAncestor
        : path.join(resolvedAncestor, ...trailingSegments.reverse())
    } catch (error) {
      const parentPath = path.dirname(currentPath)

      if (!isMissingAncestorError(error) || parentPath === currentPath) {
        throw error
      }

      trailingSegments.push(path.basename(currentPath))
      currentPath = parentPath
    }
  }
}

export function isSameOrNestedPath(candidatePath: string, rootPath: string) {
  const relativePath = path.relative(rootPath, candidatePath)

  return (
    relativePath === '' ||
    (relativePath !== '..' && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath))
  )
}

function isMissingAncestorError(error: unknown) {
  return error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}
