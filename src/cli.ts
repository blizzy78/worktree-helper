import { Command, CommanderError, InvalidArgumentError } from 'commander'

import { addConfigValue, formatConfigProperties, getConfigValues, setConfigValue, unsetConfigValue } from './config.js'
import { UserError } from './errors.js'
import { replayCopyFilesHook, replayPostCreateHook } from './hooks.js'
import { formatMergeClassifications, getMergeClassifications, type MergedSearchLimit } from './merged.js'
import { type ExecutionContext, type RepositoryWorkspace, resolveRepositoryWorkspace } from './runtime.js'
import { createWorktree, formatWorktreeList, initWorktree, listWorktrees, removeWorktree } from './worktrees.js'

export async function runCLI(argv: string[], context: ExecutionContext) {
  const program = createProgram(context)

  try {
    await program.parseAsync(argv, { from: 'user' })
    return 0
  } catch (error) {
    if (error instanceof CommanderError) {
      return error.exitCode
    }

    if (error instanceof UserError) {
      context.stderr.write(`${error.message}\n`)
      return 1
    }

    throw error
  }
}

function createProgram(context: ExecutionContext) {
  const program = new Command()
  const repositoryIndependentCommands = new Set<Command>()
  let workspace: RepositoryWorkspace | null = null
  const getWorkspace = () => {
    if (!workspace) {
      throw new Error('Repository workspace was not resolved before command execution')
    }

    return workspace
  }

  program
    .name('worktree-helper')
    .description('Manage git worktrees with repository-scoped configuration')
    .showHelpAfterError()
    .showSuggestionAfterError()
    .exitOverride()
    .configureOutput({
      writeErr: (str) => {
        context.stderr.write(str)
      },
      writeOut: (str) => {
        context.stdout.write(str)
      },
    })

  configureConfigCommands(program, repositoryIndependentCommands, context, getWorkspace)
  configureWorktreeCommands(program, context, getWorkspace)

  program.hook('preAction', async (_thisCommand, actionCommand) => {
    if (repositoryIndependentCommands.has(actionCommand)) {
      return
    }

    workspace = await resolveRepositoryWorkspace(context.cwd)
  })

  return program
}

function configureConfigCommands(
  program: Command,
  repositoryIndependentCommands: Set<Command>,
  context: ExecutionContext,
  getWorkspace: () => RepositoryWorkspace,
) {
  const configCommand = program.command('config').description('Read and update worktree-helper configuration')

  configCommand
    .command('set')
    .description('Set a repository-scoped configuration value')
    .argument('<key>', 'configuration property name', parseNonEmptyValue)
    .argument('<value>', 'configuration property value')
    .action(async (key: string, value: string) => {
      await setConfigValue(getWorkspace(), key, value)
    })

  configCommand
    .command('get')
    .description('Read a repository-scoped configuration value')
    .argument('<key>', 'configuration property name', parseNonEmptyValue)
    .action(async (key: string) => {
      const values = await getConfigValues(getWorkspace(), key)
      writeLines(values, context)
    })

  configCommand
    .command('add')
    .description('Add a value to a multi-valued repository-scoped configuration key')
    .argument('<key>', 'configuration property name', parseNonEmptyValue)
    .argument('<value>', 'configuration property value')
    .action(async (key: string, value: string) => {
      await addConfigValue(getWorkspace(), key, value)
    })

  configCommand
    .command('unset')
    .description('Unset a repository-scoped configuration property')
    .argument('<key>', 'configuration property name', parseNonEmptyValue)
    .action(async (key: string) => {
      await unsetConfigValue(getWorkspace(), key)
    })

  const propsCommand = configCommand
    .command('props')
    .description('List recognized configuration properties')
    .action(() => {
      context.stdout.write(`${formatConfigProperties()}\n`)
    })

  repositoryIndependentCommands.add(propsCommand)
}

function configureWorktreeCommands(
  program: Command,
  context: ExecutionContext,
  getWorkspace: () => RepositoryWorkspace,
) {
  const runHookCommand = program.command('run-hook').description('Run a named hook on demand')

  runHookCommand
    .command('copy')
    .description('Copy files')
    .argument('<directory>', 'directory to copy files into', parseNonEmptyValue)
    .addHelpText(
      'after',
      '\nExisting target entries at matched paths are deleted before copying, preserving symlinks literally.\nCopy exclude patterns apply recursively inside matched directories, and overlapping source and target roots fail.',
    )
    .action(async (directory: string) => {
      await replayCopyFilesHook(getWorkspace(), context, directory)
    })

  runHookCommand
    .command('post-create')
    .description('Run post-create commands')
    .argument('<directory>', 'directory to run commands in', parseNonEmptyValue)
    .action(async (directory: string) => {
      await replayPostCreateHook(getWorkspace(), context, directory)
    })

  program
    .command('init')
    .description('Initialize the current worktree from an existing worktree')
    .requiredOption(
      '-f, --from <branches...>',
      'branches to initialize from (first match wins)',
      parseNonEmptyVariadicValue,
    )
    .action(async (options: { from: string[] }) => {
      const sourceBranch = await initWorktree(getWorkspace(), context, options.from)
      context.stdout.write(`Initialized worktree from ${sourceBranch}\n`)
    })

  program
    .command('new')
    .description('Create a new worktree for a branch')
    .argument('<branch>', 'branch to create', parseNonEmptyValue)
    .option('-f, --from <commit-ish>', 'commit-ish to branch from', parseNonEmptyValue)
    .option(
      '-d, --dir <directory>',
      'directory where the new worktree is created (absolute or relative to the current worktree root)',
      parseNonEmptyValue,
    )
    .action(async (branch: string, options: { dir?: string; from?: string }) => {
      const worktreePath = await createWorktree(getWorkspace(), context, branch, {
        dir: options.dir,
        from: options.from,
      })
      context.stdout.write(`Created worktree for branch ${branch} in ${worktreePath}\n`)
    })

  program
    .command('ls')
    .description('List worktrees in the current repository')
    .action(async () => {
      const worktrees = await listWorktrees(getWorkspace())
      context.stdout.write(`${formatWorktreeList(worktrees)}\n`)
    })

  program
    .command('merged')
    .description('Check whether the current worktree branch has been merged into other local branches')
    .option(
      '-n, --number <number>',
      'maximum target branch commits to check (default: 50, use "all" for no cap)',
      parseMergedNumberOption,
    )
    .argument('[branches...]', 'optional local branches to compare against', parseNonEmptyVariadicValue)
    .action(async (branches: string[], options: { number?: MergedSearchLimit }) => {
      const classifications = await getMergeClassifications(getWorkspace(), context, branches, options.number)
      context.stdout.write(`${formatMergeClassifications(classifications)}\n`)
    })

  program
    .command('rm')
    .description('Remove a worktree by branch name')
    .argument('<branch>', 'branch to remove', parseNonEmptyValue)
    .option('-B, --delete-branch', 'also delete the branch after removing its worktree')
    .option('-f, --force', 'force removal of dirty or locked worktrees')
    .action(async (branch: string, options: { deleteBranch?: boolean; force?: boolean }) => {
      const result = await removeWorktree(getWorkspace(), context, branch, {
        deleteBranch: options.deleteBranch,
        force: options.force,
      })

      if (result.branchDeleted) {
        context.stdout.write(`Deleted worktree ${result.path} and branch ${branch}\n`)
        return
      }

      context.stdout.write(`Deleted worktree ${result.path} for branch ${branch}\n`)
    })
}

function parseNonEmptyVariadicValue(value: string, previous: string[] = []) {
  return [...previous, parseNonEmptyValue(value)]
}

function parseNonEmptyValue(value: string) {
  if (value === '') {
    throw new InvalidArgumentError('must not be empty')
  }

  return value
}

function parseMergedNumberOption(value: string): MergedSearchLimit {
  if (value === 'all') {
    return 'all'
  }

  const parsed = Number(value)

  if (!/^\d+$/u.test(value) || !Number.isSafeInteger(parsed) || parsed < 1) {
    throw new InvalidArgumentError('must be a positive integer or "all"')
  }

  return parsed
}

function writeLines(values: string[], context: ExecutionContext) {
  context.stdout.write(`${values.join('\n')}\n`)
}
