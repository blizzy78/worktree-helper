import { runCLI } from './cli.js'
import { createExecutionContext } from './runtime.js'

async function main() {
  process.exitCode = await runCLI(process.argv.slice(2), createExecutionContext())
}

void main()
