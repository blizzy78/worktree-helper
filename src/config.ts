import { UserError } from './errors.js'
import { formatColumns } from './format-columns.js'
import type { RepositoryWorkspace } from './runtime.js'

const DEFAULT_WORKTREES_DIR = '..'

interface ConfigPropertyDefinition {
  key: string
  multiValued: boolean
  purpose: string
}

const CONFIG_PROPERTIES = [
  {
    key: 'copy.exclude',
    multiValued: true,
    purpose: 'Glob patterns for files or directories to exclude recursively during new and run-hook copy.',
  },
  {
    key: 'copy.include',
    multiValued: true,
    purpose: 'Glob patterns for files or directories to copy during new and run-hook copy.',
  },
  {
    key: 'hook.post-create',
    multiValued: true,
    purpose: 'Commands to run from the new worktree after creation and configured copies complete.',
  },
  {
    key: 'worktrees.dir',
    multiValued: false,
    purpose: 'Directory, absolute or relative to the current worktree root, where new worktrees are created.',
  },
] satisfies ConfigPropertyDefinition[]

export function formatConfigProperties() {
  return formatColumns([
    ['key', 'multi-valued', 'purpose'],
    ...CONFIG_PROPERTIES.map((property) => [property.key, property.multiValued ? 'yes' : 'no', property.purpose]),
  ])
}

export async function getConfigValues(workspace: RepositoryWorkspace, key: string) {
  const normalizedKey = normalizeConfigKey(key)
  const values = await readConfiguredValues(workspace, normalizedKey)

  if (values === null) {
    throw new UserError(`configuration property is not set: ${normalizedKey}`)
  }

  return values
}

export async function setConfigValue(workspace: RepositoryWorkspace, key: string, value: string) {
  const normalizedKey = normalizeConfigKey(key)
  await workspace.runGit(['config', '--local', '--replace-all', normalizedKey, value])
}

export async function addConfigValue(workspace: RepositoryWorkspace, key: string, value: string) {
  const normalizedKey = normalizeConfigKey(key)
  await workspace.runGit(['config', '--local', '--add', normalizedKey, value])
}

export async function removeConfigValue(workspace: RepositoryWorkspace, key: string) {
  const normalizedKey = normalizeConfigKey(key)
  const result = await workspace.runGit(['config', '--local', '--unset-all', normalizedKey], {
    allowFailure: true,
  })

  if (result.exitCode === 0) {
    return
  }

  if (result.exitCode === 5) {
    throw new UserError(`configuration property is not set: ${normalizedKey}`)
  }

  throw new UserError(
    result.stderr.trim() || result.stdout.trim() || `failed to remove configuration property: ${normalizedKey}`,
  )
}

export async function getWorktreesDirectory(workspace: RepositoryWorkspace) {
  const values = await readConfiguredValues(workspace, 'wth.worktrees.dir')
  return values?.[0] ?? DEFAULT_WORKTREES_DIR
}

export async function getCopyIncludePatterns(workspace: RepositoryWorkspace) {
  return getOptionalConfigValues(workspace, 'wth.copy.include')
}

export async function getCopyExcludePatterns(workspace: RepositoryWorkspace) {
  return getOptionalConfigValues(workspace, 'wth.copy.exclude')
}

export async function getPostCreateHooks(workspace: RepositoryWorkspace) {
  return getOptionalConfigValues(workspace, 'wth.hook.post-create')
}

function normalizeConfigKey(key: string): string {
  return key.startsWith('wth.') ? key : `wth.${key}`
}

async function getOptionalConfigValues(workspace: RepositoryWorkspace, key: string) {
  const values = await readConfiguredValues(workspace, key)
  return values ?? []
}

async function readConfiguredValues(workspace: RepositoryWorkspace, normalizedKey: string) {
  const result = await workspace.runGit(['config', '--local', '--get-all', normalizedKey], {
    allowFailure: true,
  })

  if (result.exitCode !== 0) {
    return null
  }

  return splitConfigValues(result.stdout)
}

function splitConfigValues(stdout: string) {
  return stdout
    .split(/\r?\n/)
    .map((value) => value.trimEnd())
    .filter((value) => value.length > 0)
}
