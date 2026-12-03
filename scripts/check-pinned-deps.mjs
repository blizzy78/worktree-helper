import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const exactVersionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

const packageJSONPath =
  process.argv[2] ??
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json')

const rawPackageJSON = JSON.parse(readFileSync(packageJSONPath, 'utf8'))

const sections = ['dependencies', 'devDependencies']
const violations = []

for (const section of sections) {
  const entries = rawPackageJSON[section]

  if (!entries || typeof entries !== 'object') {
    continue
  }

  for (const [name, version] of Object.entries(entries)) {
    if (typeof version !== 'string' || !exactVersionPattern.test(version)) {
      violations.push(`${section}.${name}: "${String(version)}" is not an exact version`)
    }
  }
}

if (violations.length > 0) {
  for (const violation of violations) {
    console.error(violation)
  }

  process.exit(1)
}
