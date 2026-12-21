import assert from 'node:assert/strict'
import path from 'node:path'
import { readPackageJSON } from '../../src/utilities/read-package-json.ts'

export async function assertPackageVersion(directory: string, expectedVersion: string) {
  const { version } = await readPackageJSON(directory)
  assert.equal(
    version,
    expectedVersion,
    `${path.join(directory, 'package.json')}: unexpected version`,
  )
}
