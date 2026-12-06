import { UserError } from './errors.js'
import { formatColumns } from './format-columns.js'
import type { RepositoryWorkspace } from './runtime.js'

const DEFAULT_WORKTREES_DIR = '..'

export interface RepositoryConfig {
  copyExcludePatterns: string[]
  copyIncludePatterns: string[]
  postCreateHooks: string[]
  worktreesDirectory: string
}

type MultiValuedConfigField = {
  [K in keyof RepositoryConfig]: RepositoryConfig[K] extends string[] ? K : never
}[keyof RepositoryConfig]

type SingleValuedConfigField = {
  [K in keyof RepositoryConfig]: RepositoryConfig[K] extends string ? K : never
}[keyof RepositoryConfig]

type ConfigPropertyDefinition =
  | {
      field: MultiValuedConfigField
      key: string
      multiValued: true
      purpose: string
    }
  | {
      field: SingleValuedConfigField
      key: string
      multiValued: false
      purpose: string
    }

const CONFIG_PROPERTIES = [
  {
    field: 'copyExcludePatterns',
    key: 'copy.exclude',
    multiValued: true,
    purpose: 'Glob patterns for files or directories to exclude recursively during new, init, and run-hook copy.',
  },
  {
    field: 'copyIncludePatterns',
    key: 'copy.include',
    multiValued: true,
    purpose: 'Glob patterns for files or directories to copy during new, init, and run-hook copy.',
  },
  {
    field: 'postCreateHooks',
    key: 'hook.post-create',
    multiValued: true,
    purpose:
      'Commands to run from the worktree during new, init, and run-hook post-create after configured copies complete.',
  },
  {
    field: 'worktreesDirectory',
    key: 'worktrees.dir',
    multiValued: false,
    purpose: 'Directory, absolute or relative to the current worktree root, where new worktrees are created.',
  },
] as const satisfies readonly ConfigPropertyDefinition[]

const RECOGNIZED_CONFIG_PROPERTIES = new Map<string, ConfigPropertyDefinition>(
  CONFIG_PROPERTIES.map((property) => [normalizeConfigKey(property.key), property]),
)

export function formatConfigProperties() {
  return formatColumns([
    ['key', 'multi-valued', 'purpose'],
    ...CONFIG_PROPERTIES.map((property) => [property.key, property.multiValued ? 'yes' : 'no', property.purpose]),
  ])
}

export async function readRepositoryConfig(workspace: RepositoryWorkspace): Promise<RepositoryConfig> {
  const config: RepositoryConfig = {
    copyExcludePatterns: [],
    copyIncludePatterns: [],
    postCreateHooks: [],
    worktreesDirectory: DEFAULT_WORKTREES_DIR,
  }

  const result = await workspace.runGit(['config', '--local', '--get-regexp', '--null', '^wth\\.'], {
    allowFailure: true,
  })

  if (result.exitCode === 1) {
    return config
  }

  if (result.exitCode !== 0) {
    throw new UserError(formatGitConfigError(result, 'failed to read repository configuration'))
  }

  const seenSingleValuedKeys = new Set<string>()

  for (const entry of result.stdout.split('\0')) {
    if (entry.length === 0) {
      continue
    }

    const separatorIndex = entry.indexOf('\n')
    const key = separatorIndex === -1 ? entry : entry.slice(0, separatorIndex)
    const value = separatorIndex === -1 ? '' : entry.slice(separatorIndex + 1)
    const property = RECOGNIZED_CONFIG_PROPERTIES.get(key)

    if (!property) {
      continue
    }

    if (property.multiValued) {
      config[property.field].push(value)
      continue
    }

    if (seenSingleValuedKeys.has(key)) {
      throw new UserError(`configuration property is single-valued and has multiple entries: ${key}`)
    }

    seenSingleValuedKeys.add(key)
    config[property.field] = value
  }

  return config
}

export async function getConfigValues(workspace: RepositoryWorkspace, key: string) {
  const normalizedKey = normalizeConfigKey(key)
  const result = await workspace.runGit(['config', '--local', '--get-all', normalizedKey], {
    allowFailure: true,
  })

  if (result.exitCode === 1) {
    throw new UserError(`configuration property is not set: ${normalizedKey}`)
  }

  if (result.exitCode !== 0) {
    throw new UserError(formatGitConfigError(result, `failed to read configuration property: ${normalizedKey}`))
  }

  return splitConfigValues(result.stdout)
}

export async function setConfigValue(workspace: RepositoryWorkspace, key: string, value: string) {
  const normalizedKey = normalizeConfigKey(key)
  await workspace.runGit(['config', '--local', '--replace-all', normalizedKey, value])
}

export async function addConfigValue(workspace: RepositoryWorkspace, key: string, value: string) {
  const normalizedKey = normalizeConfigKey(key)
  const property = RECOGNIZED_CONFIG_PROPERTIES.get(canonicalizeConfigKey(normalizedKey))

  if (property && !property.multiValued) {
    throw new UserError(`configuration property is single-valued; use config set instead: ${normalizedKey}`)
  }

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

  throw new UserError(formatGitConfigError(result, `failed to remove configuration property: ${normalizedKey}`))
}

function normalizeConfigKey(key: string): string {
  return key.startsWith('wth.') ? key : `wth.${key}`
}

function canonicalizeConfigKey(normalizedKey: string): string {
  const firstDotIndex = normalizedKey.indexOf('.')
  const lastDotIndex = normalizedKey.lastIndexOf('.')
  const section = normalizedKey.slice(0, firstDotIndex).toLowerCase()
  const variable = normalizedKey.slice(lastDotIndex + 1).toLowerCase()

  if (firstDotIndex === lastDotIndex) {
    return `${section}.${variable}`
  }

  const subsection = normalizedKey.slice(firstDotIndex + 1, lastDotIndex)

  return `${section}.${subsection}.${variable}`
}

function formatGitConfigError(result: { stderr: string; stdout: string }, fallbackMessage: string) {
  return result.stderr.trim() || result.stdout.trim() || fallbackMessage
}

function splitConfigValues(stdout: string) {
  return stdout
    .split(/\r?\n/)
    .map((value) => value.trimEnd())
    .filter((value) => value.length > 0)
}
