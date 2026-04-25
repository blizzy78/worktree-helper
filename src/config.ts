import { UserError } from './errors.js'
import { DEFAULT_WORKTREES_DIR, runGit } from './git.js'

export interface ConfigPropertyDefinition {
  key: string
  multiValued: boolean
  purpose: string
}

const CONFIG_PROPERTIES: ConfigPropertyDefinition[] = [
  {
    key: 'copy.exclude',
    multiValued: true,
    purpose: 'Glob patterns for files or directories to exclude from copy candidates when creating a new worktree.',
  },
  {
    key: 'copy.include',
    multiValued: true,
    purpose: 'Glob patterns for files or directories to copy into a newly created worktree.',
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
]

export function normalizeConfigKey(key: string): string {
  return key.startsWith('wth.') ? key : `wth.${key}`
}

export function formatConfigProperties(): string {
  return ['key\tmulti-valued\tpurpose', ...CONFIG_PROPERTIES.map(formatConfigProperty)].join('\n')
}

export async function getConfigValues(key: string, cwd?: string): Promise<string[]> {
  const normalizedKey = normalizeConfigKey(key)
  const values = await readConfiguredValues(normalizedKey, cwd)

  if (values !== null) {
    return values
  }

  if (normalizedKey === 'wth.worktrees.dir') {
    return [DEFAULT_WORKTREES_DIR]
  }

  throw new UserError(`configuration property is not set: ${normalizedKey}`)
}

export async function setConfigValue(key: string, value: string, cwd?: string): Promise<void> {
  const normalizedKey = normalizeConfigKey(key)
  await runGit(['config', '--local', '--replace-all', normalizedKey, value], { cwd })
}

export async function addConfigValue(key: string, value: string, cwd?: string): Promise<void> {
  const normalizedKey = normalizeConfigKey(key)
  await runGit(['config', '--local', '--add', normalizedKey, value], { cwd })
}

export async function removeConfigValue(key: string, cwd?: string): Promise<void> {
  const normalizedKey = normalizeConfigKey(key)
  const result = await runGit(['config', '--local', '--unset-all', normalizedKey], {
    allowFailure: true,
    cwd,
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

export async function getWorktreesDirectory(cwd?: string): Promise<string> {
  const values = await getConfigValues('wth.worktrees.dir', cwd)
  return values[0] ?? DEFAULT_WORKTREES_DIR
}

export async function getCopyIncludePatterns(cwd?: string): Promise<string[]> {
  return getOptionalConfigValues('wth.copy.include', cwd)
}

export async function getCopyExcludePatterns(cwd?: string): Promise<string[]> {
  return getOptionalConfigValues('wth.copy.exclude', cwd)
}

export async function getPostCreateHooks(cwd?: string): Promise<string[]> {
  return getOptionalConfigValues('wth.hook.post-create', cwd)
}

function formatConfigProperty(property: ConfigPropertyDefinition): string {
  return [property.key, property.multiValued ? 'yes' : 'no', property.purpose].join('\t')
}

async function getOptionalConfigValues(key: string, cwd?: string): Promise<string[]> {
  const normalizedKey = normalizeConfigKey(key)
  const values = await readConfiguredValues(normalizedKey, cwd)
  return values ?? []
}

async function readConfiguredValues(normalizedKey: string, cwd?: string): Promise<string[] | null> {
  const result = await runGit(['config', '--local', '--get-all', normalizedKey], {
    allowFailure: true,
    cwd,
  })

  if (result.exitCode === 0) {
    return splitConfigValues(result.stdout)
  }

  return null
}

function splitConfigValues(stdout: string): string[] {
  return stdout
    .split(/\r?\n/)
    .map((value) => value.trimEnd())
    .filter((value) => value.length > 0)
}
