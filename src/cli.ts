import { Command } from 'commander'

import { addConfigValue, formatConfigProperties, getConfigValues, removeConfigValue, setConfigValue } from './config.js'
import { UserError } from './errors.js'
import { formatMergedBranchStatuses, getMergedBranchStatuses } from './merged.js'
import { createWorktree, deleteBranch, formatWorktreeList, listWorktrees, removeWorktree } from './worktrees.js'

export async function run(argv: string[] = process.argv) {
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
      await setConfigValue(key, value)
    })

  configCommand
    .command('get')
    .description('Read a repository-scoped configuration value')
    .argument('<key>', 'configuration property name')
    .action(async (key: string) => {
      const values = await getConfigValues(key)
      writeLines(values)
    })

  configCommand
    .command('add')
    .description('Add a value to a multi-valued repository-scoped configuration key')
    .argument('<key>', 'configuration property name')
    .argument('<value>', 'configuration property value')
    .action(async (key: string, value: string) => {
      await addConfigValue(key, value)
    })

  configCommand
    .command('unset')
    .description('Unset a repository-scoped configuration property')
    .argument('<key>', 'configuration property name')
    .action(async (key: string) => {
      await removeConfigValue(key)
    })

  configCommand
    .command('props')
    .description('List recognized configuration properties')
    .action(() => {
      process.stdout.write(`${formatConfigProperties()}\n`)
    })
}

function configureWorktreeCommands(program: Command) {
  program
    .command('new')
    .description('Create a new worktree for a branch')
    .argument('<branch>', 'branch to create')
    .option('--from <commit-ish>', 'commit-ish to branch from')
    .action(async (branch: string, options: { from?: string }) => {
      const worktreePath = await createWorktree(branch, options.from)
      process.stdout.write(`Created worktree for branch ${branch} in ${worktreePath}\n`)
    })

  program
    .command('ls')
    .description('List worktrees in the current repository')
    .action(async () => {
      const worktrees = await listWorktrees()
      process.stdout.write(`${formatWorktreeList(worktrees)}\n`)
    })

  program
    .command('merged')
    .description('Check whether the current worktree branch has been merged into other local branches')
    .argument('[branches...]', 'optional local branches to compare against')
    .action(async (branches: string[]) => {
      const statuses = await getMergedBranchStatuses(branches)

      if (statuses.length === 0) {
        process.stdout.write('No other local branches to compare\n')
        return
      }

      process.stdout.write(`${formatMergedBranchStatuses(statuses)}\n`)
    })

  program
    .command('rm')
    .description('Remove a worktree by branch name')
    .argument('<branch>', 'branch to remove')
    .option('-B, --delete-branch', 'also delete the branch after removing its worktree')
    .option('-f, --force', 'force removal of dirty or locked worktrees')
    .action(async (branch: string, options: { deleteBranch?: boolean; force?: boolean }) => {
      const removedPath = await removeWorktree(branch, options.force)

      if (options.deleteBranch) {
        await deleteBranch(branch, options.force)
        process.stdout.write(`Deleted worktree ${removedPath} and branch ${branch}\n`)
        return
      }

      process.stdout.write(`Deleted worktree ${removedPath} for branch ${branch}\n`)
    })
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

void main()
