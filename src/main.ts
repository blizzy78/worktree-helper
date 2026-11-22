import { runCLI } from './cli.js'

async function main() {
  process.exitCode = await runCLI(process.argv.slice(2))
}

void main()
