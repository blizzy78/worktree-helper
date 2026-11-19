import { Command } from 'commander'

import { addConfigValue, formatConfigProperties, getConfigValues, removeConfigValue, setConfigValue } from './config.js'
import { UserError } from './errors.js'
import { ensureInsideGitRepository } from './git.js'
import { replayCopyHook, replayPostCreateHook } from './hooks.js'
import { ALL_MERGED_HISTORY, formatMergedBranchStatuses, getMergedBranchStatuses } from './merged.js'
import { createWorktree, deleteBranch, formatWorktreeList, listWorktrees, removeWorktree } from './worktrees.js'

export async function run(argv: string[] = process.argv) {
  await preflightSubcommandParse(argv)

  const program = new Command()

  program
    .name('worktree-helper')
    .description('Manage git worktrees with repository-scoped configuration')
    .showHelpAfterError()
    .showSuggestionAfterError()

  configureConfigCommands(program)
  configureWorktreeCommands(program)

  await program.parseAsync(argv)
}

function configureConfigCommands(program: Command) {
  const configCommand = program.command('config').description('Read and update worktree-helper configuration')

  configCommand
    .command('set')
    .description('Set a repository-scoped configuration value')
    .argument('<key>', 'configuration property name')
    .argument('<value>', 'configuration property value')
    .action(async (key: string, value: string) => {
      await runRepositoryCommand(async () => {
        await setConfigValue(key, value)
      })
    })

  configCommand
    .command('get')
    .description('Read a repository-scoped configuration value')
    .argument('<key>', 'configuration property name')
    .action(async (key: string) => {
      await runRepositoryCommand(async () => {
        const values = await getConfigValues(key)
        writeLines(values)
      })
    })

  configCommand
    .command('add')
    .description('Add a value to a multi-valued repository-scoped configuration key')
    .argument('<key>', 'configuration property name')
    .argument('<value>', 'configuration property value')
    .action(async (key: string, value: string) => {
      await runRepositoryCommand(async () => {
        await addConfigValue(key, value)
      })
    })

  configCommand
    .command('unset')
    .description('Unset a repository-scoped configuration property')
    .argument('<key>', 'configuration property name')
    .action(async (key: string) => {
      await runRepositoryCommand(async () => {
        await removeConfigValue(key)
      })
    })

  configCommand
    .command('props')
    .description('List recognized configuration properties')
    .action(() => {
      process.stdout.write(`${formatConfigProperties()}\n`)
    })
}

function configureWorktreeCommands(program: Command) {
  const runHookCommand = program
    .command('run-hook')
    .description('Run a named hook on demand')
    .hook('preAction', async () => {
      await ensureInsideGitRepository()
    })

  runHookCommand
    .command('copy')
    .description('Copy files')
    .argument('<directory>', 'directory to copy files into')
    .addHelpText(
      'after',
      '\nFiles replace files, preserving source symlinks. Existing directories merge, following directory symlinks on either side.\nCyclic directory merges and overwrites of a source symlink target fail.',
    )
    .action(async (directory: string) => {
      await runRepositoryCommand(async () => {
        await replayCopyHook(directory)
      })
    })

  runHookCommand
    .command('post-create')
    .description('Run post-create commands')
    .argument('<directory>', 'directory to run commands in')
    .action(async (directory: string) => {
      await runRepositoryCommand(async () => {
        await replayPostCreateHook(directory)
      })
    })

  program
    .command('new')
    .description('Create a new worktree for a branch')
    .argument('<branch>', 'branch to create')
    .option('--from <commit-ish>', 'commit-ish to branch from')
    .action(async (branch: string, options: { from?: string }) => {
      await runRepositoryCommand(async () => {
        const worktreePath = await createWorktree(branch, options.from)
        process.stdout.write(`Created worktree for branch ${branch} in ${worktreePath}\n`)
      })
    })

  program
    .command('ls')
    .description('List worktrees in the current repository')
    .action(async () => {
      await runRepositoryCommand(async () => {
        const worktrees = await listWorktrees()
        process.stdout.write(`${formatWorktreeList(worktrees)}\n`)
      })
    })

  program
    .command('merged')
    .description('Check whether the current worktree branch has been merged into other local branches')
    .option('-n, --number <number>', 'maximum target branch commits to check (default: 50, use "all" for no cap)')
    .argument('[branches...]', 'optional local branches to compare against')
    .action(async (branches: string[], options: { number?: string }) => {
      await runRepositoryCommand(async () => {
        const statuses = await getMergedBranchStatuses(branches, undefined, parseMergedSearchLimit(options.number))

        if (statuses.length === 0) {
          process.stdout.write('No other local branches to compare\n')
          return
        }

        process.stdout.write(`${formatMergedBranchStatuses(statuses)}\n`)
      })
    })

  program
    .command('rm')
    .description('Remove a worktree by branch name')
    .argument('<branch>', 'branch to remove')
    .option('-B, --delete-branch', 'also delete the branch after removing its worktree')
    .option('-f, --force', 'force removal of dirty or locked worktrees')
    .action(async (branch: string, options: { deleteBranch?: boolean; force?: boolean }) => {
      await runRepositoryCommand(async () => {
        const removedPath = await removeWorktree(branch, options.force)

        if (options.deleteBranch) {
          await deleteBranch(branch, options.force)
          process.stdout.write(`Deleted worktree ${removedPath} and branch ${branch}\n`)
          return
        }

        process.stdout.write(`Deleted worktree ${removedPath} for branch ${branch}\n`)
      })
    })
}

function parseMergedSearchLimit(value: string | undefined) {
  if (value === undefined) {
    return undefined
  }

  if (value === ALL_MERGED_HISTORY) {
    return ALL_MERGED_HISTORY
  }

  const parsed = Number(value)

  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new UserError(`merged requires -n, --number to be a positive integer or "all": ${value}`)
  }

  return parsed
}

async function main() {
  try {
    await run()
  } catch (error) {
    if (error instanceof UserError) {
      process.stderr.write(`${error.message}\n`)
      process.exitCode = 1
      return
    }

    throw error
  }
}

function writeLines(values: string[]) {
  process.stdout.write(`${values.join('\n')}\n`)
}

async function runRepositoryCommand(action: () => Promise<void>) {
  await ensureInsideGitRepository()
  await action()
}

async function preflightSubcommandParse(argv: string[]) {
  if (argv[2] !== 'run-hook') {
    return
  }

  await ensureInsideGitRepository()
}

void main()
