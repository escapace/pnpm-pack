import assert from 'node:assert'
import { chmod, mkdir, readlink, stat, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { execa } from 'execa'
import { afterEach, it } from 'vitest'
import { readPackageJSON } from '../../src/utilities/read-package-json.ts'
import { listFilesRelative } from '../support/list-files-relative.ts'
import { prepareFixture } from '../support/prepare-fixture.ts'

const cleanups = new Set<() => Promise<void>>()

afterEach(async () => {
  await Promise.all(
    [...cleanups].map(async (cleanup) => {
      await cleanup()
      cleanups.delete(cleanup)
    }),
  )
})

const pathCli = path.resolve(import.meta.dirname, '../../lib/node/cli.js')

it.each(['archive', 'extract'])(
  "package %s preserves the running pnpm version's file selection and symlinks",
  { timeout: 30_000 },
  async (mode) => {
    const fixture = await prepareFixture({ fixture: 'workspace-single-package' })
    cleanups.add(fixture.cleanup)
    const directoryPackage = path.join(fixture.pathDirectoryWorkspace, 'packages/basic')
    const manifest = await readPackageJSON(directoryPackage)
    await writeFile(
      path.join(directoryPackage, 'package.json'),
      JSON.stringify({ ...manifest, files: ['lib'], main: 'lib/index.js', version: '1.2.3' }),
    )
    await mkdir(path.join(directoryPackage, 'lib'))
    await writeFile(path.join(directoryPackage, 'lib/index.js'), 'export const value = 1\n')
    await writeFile(path.join(directoryPackage, 'lib/index.js.map'), '{}')
    await writeFile(path.join(directoryPackage, 'lib/private.txt'), 'not for publication')
    await writeFile(path.join(directoryPackage, 'lib/.npmignore'), '*.map\nprivate.txt\n')
    await writeFile(path.join(directoryPackage, '.gitignore'), 'lib/\n.env\n')
    await writeFile(path.join(directoryPackage, '.env'), 'SECRET=not-for-publication\n')
    await chmod(path.join(directoryPackage, 'lib/index.js'), 0o755)
    await symlink('index.js', path.join(directoryPackage, 'lib/alias.js'))

    const directoryReference = path.join(fixture.pathDirectoryWorkspace, 'reference')
    await execa('pnpm', ['pack', '--pack-destination', directoryReference], {
      cwd: directoryPackage,
    })
    await execa('tar', [
      '-xzpf',
      path.join(directoryReference, 'fixture-basic-1.2.3.tgz'),
      '-C',
      directoryReference,
    ])

    await execa(
      'node',
      [
        pathCli,
        'package',
        '--silent',
        '--version',
        '1.2.3',
        '--pack-destination',
        'out',
        ...(mode === 'extract' ? ['--extract'] : []),
      ],
      { cwd: directoryPackage },
    )

    const directoryOutput = path.join(directoryPackage, 'out')
    if (mode === 'archive') {
      await execa('tar', [
        '-xzpf',
        path.join(directoryOutput, 'fixture-basic-1.2.3.tgz'),
        '-C',
        directoryOutput,
      ])
    }
    const directoryActual =
      mode === 'archive' ? path.join(directoryOutput, 'package') : directoryOutput
    const files = await listFilesRelative(directoryActual)
    assert.deepEqual(files, await listFilesRelative(path.join(directoryReference, 'package')))
    assert.equal(files.includes('.env'), false)
    assert.equal(await readlink(path.join(directoryActual, 'lib/alias.js')), 'index.js')
    assert.equal((await stat(path.join(directoryActual, 'lib/index.js'))).mode & 0o777, 0o755)
  },
)
