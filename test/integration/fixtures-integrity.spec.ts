import { isPlainObject } from 'es-toolkit'
import assert from 'node:assert'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { it } from 'vitest'

import { readPackageJSON } from '../../src/utilities/read-package-json.ts'

const listDirectories = async (directory: string) => {
  const entries = await readdir(directory, { withFileTypes: true })

  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(directory, entry.name))
    .toSorted()
}

const workspaceDependencyNames = (packageJSON: Record<string, unknown>, directory: string) =>
  (
    ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const
  ).flatMap((field) => {
    const dependencies = packageJSON[field]
    if (dependencies === undefined) return []

    assert(isPlainObject(dependencies), `${directory}: expected an object for ${field}`)

    return Object.entries<unknown>(dependencies).flatMap(([name, range]) => {
      assert(
        typeof range === 'string',
        `${directory}: expected a string range for ${field}.${name}`,
      )

      return range.startsWith('workspace:') ? [name] : []
    })
  })

it('fixtures keep workspace dependency references internally consistent', async () => {
  const pathDirectoryFixtures = path.resolve(import.meta.dirname, '../fixtures')
  const fixtures = await listDirectories(pathDirectoryFixtures)

  for (const fixture of fixtures) {
    const pathWorkspaceYaml = path.join(fixture, 'pnpm-workspace.yaml')

    let hasWorkspaceYaml = true

    try {
      await readFile(pathWorkspaceYaml, 'utf8')
    } catch {
      hasWorkspaceYaml = false
    }

    if (!hasWorkspaceYaml) {
      continue
    }

    const pathDirectoryPackages = path.join(fixture, 'packages')

    const packageDirectories = await listDirectories(pathDirectoryPackages).catch(() => [])

    const packageJSONs = await Promise.all(
      packageDirectories.map(async (directory) => ({
        directory,
        packageJSON: await readPackageJSON(directory),
      })),
    )

    const packageNames = new Set(packageJSONs.map(({ packageJSON }) => packageJSON.name))

    for (const value of packageJSONs) {
      for (const dependencyName of workspaceDependencyNames(value.packageJSON, value.directory)) {
        assert.equal(
          packageNames.has(dependencyName),
          true,
          `${path.relative(pathDirectoryFixtures, value.directory)} depends on ${dependencyName} with workspace protocol but no matching workspace package exists in ${path.basename(fixture)}`,
        )
      }
    }
  }
})
