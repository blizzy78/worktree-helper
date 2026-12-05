import { runCLI } from './cli.js'
import { createCommandRuntime } from './runtime.js'

async function main() {
  process.exitCode = await runCLI(process.argv.slice(2), createCommandRuntime())
}

void main()
