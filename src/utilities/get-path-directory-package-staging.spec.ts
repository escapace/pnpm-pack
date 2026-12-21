import assert from 'node:assert'
import os from 'node:os'
import path from 'node:path'
import { it } from 'vitest'
import { getPathDirectoryPackageStaging } from './get-path-directory-package-staging.ts'

const directoryTemporary = path.join(os.tmpdir(), 'pnpm-pack-staging')

it('normalizes importer paths consistently between package and workspace commands', () => {
  assert.equal(
    getPathDirectoryPackageStaging(directoryTemporary, ''),
    getPathDirectoryPackageStaging(directoryTemporary, '.'),
  )
  assert.equal(
    getPathDirectoryPackageStaging(directoryTemporary, path.join('packages', 'app')),
    getPathDirectoryPackageStaging(directoryTemporary, './packages/app'),
  )
})

it('keeps root, nested and similarly named package contexts separate', () => {
  const paths = ['', 'package', 'packages/app', 'packages/app/child', 'packages%2Fapp'].map(
    (importerPath) => getPathDirectoryPackageStaging(directoryTemporary, importerPath),
  )

  assert.equal(new Set(paths).size, paths.length)
  for (const directory of paths) {
    assert.equal(path.dirname(directory), path.join(directoryTemporary, 'contexts'))
  }
})

it('rejects importer paths that escape the workspace', () => {
  for (const importerPath of [
    '..',
    '../outside',
    'packages/../../outside',
    path.parse(directoryTemporary).root,
  ]) {
    assert.throws(() => getPathDirectoryPackageStaging(directoryTemporary, importerPath))
  }
})
