import assert from 'node:assert'
import { access, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execa } from 'execa'
import { afterEach, it } from 'vitest'
import { listWorkspaceFilesRelative as listFilesRelative } from '../support/list-files-relative'
import { prepareFixture } from '../support/prepare-fixture'
import { listTarEntries } from '../support/tar'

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

const hasTarEntrySuffix = (entries: string[], suffix: string) =>
  entries.some((value) => value.endsWith(suffix))

const fileExists = async (pathFile: string) => {
  try {
    await access(pathFile)
    return true
  } catch {
    return false
  }
}

const readVersion = async (pathDirectoryPackage: string) => {
  const contentPackageJSON = await readFile(path.join(pathDirectoryPackage, 'package.json'), 'utf8')
  const packageJSON = JSON.parse(contentPackageJSON) as { version: string }

  return packageJSON.version
}

it(
  'workspace command packages all packages by default filter',
  { retry: 2, timeout: 60_000 },
  async () => {
    const fixture = await prepareFixture({ fixture: 'workspace-basic' })
    cleanups.add(fixture.cleanup)

    const filesBefore = await listFilesRelative(fixture.pathDirectoryWorkspace)

    await execa(
      'node',
      [pathCli, 'workspace', '--silent', '--version', '1.2.3', '--pack-destination', 'dist'],
      { cwd: fixture.pathDirectoryWorkspace },
    )

    const pathArchive = path.join(
      fixture.pathDirectoryWorkspace,
      'dist/fixture-workspace-basic-root-1.2.3.tgz',
    )

    assert.equal(await fileExists(pathArchive), true)

    const entries = await listTarEntries(pathArchive)

    assert.equal(hasTarEntrySuffix(entries, 'packages/app/package.json'), true)
    assert.equal(hasTarEntrySuffix(entries, 'packages/lib/package.json'), true)

    assert.equal(
      await readVersion(path.join(fixture.pathDirectoryWorkspace, 'packages/app')),
      '0.0.0',
    )
    assert.equal(
      await readVersion(path.join(fixture.pathDirectoryWorkspace, 'packages/lib')),
      '0.0.0',
    )

    const filesAfter = await listFilesRelative(fixture.pathDirectoryWorkspace)

    assert.deepEqual(
      filesAfter,
      [
        ...filesBefore,
        'dist/fixture-workspace-basic-root-1.2.3.tgz',
        'packages/app/lib/fixture-basic-app-1.2.3.tgz',
        'packages/lib/lib/fixture-basic-lib-1.2.3.tgz',
      ].sort(),
    )
  },
)

it('workspace command handles combined pnpm lockfiles', { retry: 2, timeout: 60_000 }, async () => {
  const fixture = await prepareFixture({ fixture: 'workspace-basic' })
  cleanups.add(fixture.cleanup)

  const pathFileLockfile = path.join(fixture.pathDirectoryWorkspace, 'pnpm-lock.yaml')
  const contentLockfile = await readFile(pathFileLockfile, 'utf8')

  await writeFile(
    pathFileLockfile,
    `---
lockfileVersion: '9.0'
importers:

  .:
    packageManagerDependencies:
      pnpm:
        specifier: 11.20.0
        version: 11.20.0

---
${contentLockfile}`,
  )

  await execa(
    'node',
    [pathCli, 'workspace', '--silent', '--version', '1.2.3', '--pack-destination', 'dist'],
    { cwd: fixture.pathDirectoryWorkspace },
  )

  const pathArchive = path.join(
    fixture.pathDirectoryWorkspace,
    'dist/fixture-workspace-basic-root-1.2.3.tgz',
  )
  const pathDirectoryArchive = await mkdtemp(path.join(os.tmpdir(), 'pnpm-pack-archive-'))
  cleanups.add(async () => {
    await rm(pathDirectoryArchive, { force: true, recursive: true })
  })

  await execa('tar', ['-xzf', pathArchive, '-C', pathDirectoryArchive])

  const contentPackagedLockfile = await readFile(
    path.join(pathDirectoryArchive, 'package/pnpm-lock.yaml'),
    'utf8',
  )

  assert.equal(contentPackagedLockfile.includes('lockfileVersion:'), true)
  assert.equal(contentPackagedLockfile.includes('specifier: workspace:'), false)
  assert.equal(contentPackagedLockfile.includes('specifier: 1.2.3'), true)
})

it.each([1, 4])(
  'workspace production deploy is isolated with concurrency %i',
  { timeout: 60_000 },
  async (concurrency) => {
    const fixture = await prepareFixture({ fixture: 'workspace-deploy-flags' })
    cleanups.add(fixture.cleanup)

    await writeFile(
      path.join(fixture.pathDirectoryWorkspace, 'packages/app/not-published.txt'),
      'Root packing includes this, but the app files field excludes it.',
    )

    await execa(
      'node',
      [
        pathCli,
        'workspace',
        '--silent',
        '--version',
        '1.2.3',
        '--production',
        '--pack-destination',
        'dist',
        '--workspace-concurrency',
        String(concurrency),
      ],
      { cwd: fixture.pathDirectoryWorkspace },
    )

    const pathArchive = path.join(
      fixture.pathDirectoryWorkspace,
      'dist/workspace-deploy-flags-root-1.2.3.tgz',
    )

    assert.equal(await fileExists(pathArchive), true)

    const entries = await listTarEntries(pathArchive)

    assert.equal(
      entries.some((entry) => entry.includes('.package-map.json')),
      false,
    )
    assert.equal(hasTarEntrySuffix(entries, 'packages/app/not-published.txt'), false)
    assert.equal(hasTarEntrySuffix(entries, 'node_modules/.modules.yaml'), false)

    const pathDirectoryArchive = await mkdtemp(path.join(os.tmpdir(), 'pnpm-pack-archive-'))
    cleanups.add(async () => await rm(pathDirectoryArchive, { force: true, recursive: true }))
    await execa('tar', ['-xzf', pathArchive, '-C', pathDirectoryArchive])

    const pathDirectoryApplication = path.join(pathDirectoryArchive, 'package/packages/app')
    const pathDirectoryDependency = path.join(
      pathDirectoryApplication,
      'node_modules/@fixture/prod-dep',
    )
    const pathDirectoryResolved = await realpath(pathDirectoryDependency)
    assert.ok(pathDirectoryResolved.startsWith(`${pathDirectoryArchive}${path.sep}`))
    assert.equal(await readVersion(pathDirectoryDependency), '1.2.3')
    assert.equal(
      await fileExists(
        path.join(pathDirectoryApplication, 'node_modules/@fixture/optional-dep/package.json'),
      ),
      true,
    )
    assert.equal(
      await fileExists(path.join(pathDirectoryApplication, 'node_modules/@fixture/dev-dep')),
      false,
    )

    const { stdout } = await execa(
      'node',
      [
        '--input-type=module',
        '-e',
        "import { fixture } from './node_modules/@fixture/prod-dep/index.js'; console.log(fixture)",
      ],
      { cwd: pathDirectoryApplication },
    )
    assert.equal(stdout, 'prod-dep')
  },
)

it(
  'workspace command honors filter-prod by excluding dev dependency projects',
  { retry: 2, timeout: 60_000 },
  async () => {
    const fixture = await prepareFixture({ fixture: 'workspace-filtered' })
    cleanups.add(fixture.cleanup)

    const filesBefore = await listFilesRelative(fixture.pathDirectoryWorkspace)

    await execa(
      'node',
      [
        pathCli,
        'workspace',
        '--silent',
        '--version',
        '2.0.0',
        '--filter-prod',
        '@fixture/filter-app...',
        '--pack-destination',
        'dist',
      ],
      { cwd: fixture.pathDirectoryWorkspace },
    )

    const pathArchive = path.join(
      fixture.pathDirectoryWorkspace,
      'dist/fixture-workspace-filtered-root-2.0.0.tgz',
    )

    assert.equal(await fileExists(pathArchive), true)

    const entries = await listTarEntries(pathArchive)

    assert.equal(hasTarEntrySuffix(entries, 'packages/app/package.json'), true)
    assert.equal(hasTarEntrySuffix(entries, 'packages/prod-lib/package.json'), true)

    assert.equal(
      await readVersion(path.join(fixture.pathDirectoryWorkspace, 'packages/app')),
      '0.0.0',
    )
    assert.equal(
      await readVersion(path.join(fixture.pathDirectoryWorkspace, 'packages/prod-lib')),
      '0.0.0',
    )
    assert.equal(
      await readVersion(path.join(fixture.pathDirectoryWorkspace, 'packages/dev-lib')),
      '8.0.0',
    )

    const filesAfter = await listFilesRelative(fixture.pathDirectoryWorkspace)

    assert.deepEqual(
      filesAfter,
      [
        ...filesBefore,
        'dist/fixture-workspace-filtered-root-2.0.0.tgz',
        'packages/app/lib/fixture-filter-app-2.0.0.tgz',
        'packages/prod-lib/lib/fixture-filter-prod-lib-2.0.0.tgz',
      ].sort(),
    )
  },
)

it(
  'workspace command accepts test-pattern and changed-files-ignore-pattern flags',
  { retry: 2, timeout: 60_000 },
  async () => {
    const fixture = await prepareFixture({ fixture: 'workspace-basic' })
    cleanups.add(fixture.cleanup)

    const filesBefore = await listFilesRelative(fixture.pathDirectoryWorkspace)

    await execa(
      'node',
      [
        pathCli,
        'workspace',
        '--silent',
        '--version',
        '3.0.0',
        '--test-pattern',
        'test/**',
        '--changed-files-ignore-pattern',
        '**/*.md',
        '--pack-destination',
        'dist',
      ],
      { cwd: fixture.pathDirectoryWorkspace },
    )

    const pathArchive = path.join(
      fixture.pathDirectoryWorkspace,
      'dist/fixture-workspace-basic-root-3.0.0.tgz',
    )

    assert.equal(await fileExists(pathArchive), true)

    const filesAfter = await listFilesRelative(fixture.pathDirectoryWorkspace)

    assert.deepEqual(
      filesAfter,
      [
        ...filesBefore,
        'dist/fixture-workspace-basic-root-3.0.0.tgz',
        'packages/app/lib/fixture-basic-app-3.0.0.tgz',
        'packages/lib/lib/fixture-basic-lib-3.0.0.tgz',
      ].sort(),
    )
  },
)

it(
  'workspace command failure still performs cleanup and leaves no extra files',
  { retry: 2, timeout: 60_000 },
  async () => {
    const fixture = await prepareFixture({ fixture: 'workspace-failure' })
    cleanups.add(fixture.cleanup)

    const filesBefore = await listFilesRelative(fixture.pathDirectoryWorkspace)

    const result = await execa(
      'node',
      [pathCli, 'workspace', '--silent', '--version', '4.0.0', '--pack-destination', 'dist'],
      { cwd: fixture.pathDirectoryWorkspace, reject: false },
    )

    assert.equal(result.exitCode, 1)

    assert.equal(
      await readVersion(path.join(fixture.pathDirectoryWorkspace, 'packages/good')),
      '0.0.0',
    )
    assert.equal(
      await readVersion(path.join(fixture.pathDirectoryWorkspace, 'packages/broken')),
      '0.0.0',
    )

    const pathArchive = path.join(
      fixture.pathDirectoryWorkspace,
      'dist/fixture-workspace-failure-root-4.0.0.tgz',
    )

    assert.equal(await fileExists(pathArchive), false)

    const filesAfter = await listFilesRelative(fixture.pathDirectoryWorkspace)

    // pnpm may cancel the good package before it finishes after the first failure.
    const pathGoodArchive = 'packages/good/lib/fixture-failure-good-4.0.0.tgz'
    assert.deepEqual(
      filesAfter.filter((file) => file !== pathGoodArchive),
      filesBefore,
    )

    if (filesAfter.includes(pathGoodArchive)) {
      const entries = await listTarEntries(
        path.join(fixture.pathDirectoryWorkspace, pathGoodArchive),
      )
      assert.equal(hasTarEntrySuffix(entries, 'index.js'), true)
    }
  },
)

// --- Extract conformance: scenario 3 (workspace extract) ---

it(
  'workspace extract produces files at destination root without package/ prefix',
  { retry: 2, timeout: 60_000 },
  async () => {
    const fixture = await prepareFixture({ fixture: 'workspace-basic' })
    cleanups.add(fixture.cleanup)

    await execa(
      'node',
      [
        pathCli,
        'workspace',
        '--silent',
        '--version',
        '1.2.3',
        '--extract',
        '--pack-destination',
        'dist/workspace',
      ],
      { cwd: fixture.pathDirectoryWorkspace },
    )

    const extracted = await listFilesRelative(
      path.join(fixture.pathDirectoryWorkspace, 'dist/workspace'),
    )

    // Workspace structure at root — no extra package/ prefix
    assert.equal(extracted.includes('pnpm-lock.yaml'), true)
    assert.equal(extracted.includes('packages/app/package.json'), true)
    assert.equal(extracted.includes('packages/lib/package.json'), true)
    assert.equal(
      extracted.some((f) => f.startsWith('package/')),
      false,
    )
  },
)

// --- Workspace README redaction tests ---

it(
  'workspace default redacts README content in workspace and per-package artifacts',
  { retry: 2, timeout: 60_000 },
  async () => {
    const fixture = await prepareFixture({ fixture: 'workspace-basic' })
    cleanups.add(fixture.cleanup)

    await execa(
      'node',
      [
        pathCli,
        'workspace',
        '--silent',
        '--version',
        '1.2.3',
        '--extract',
        '--pack-destination',
        'dist/workspace',
      ],
      { cwd: fixture.pathDirectoryWorkspace },
    )

    const extractRoot = path.join(fixture.pathDirectoryWorkspace, 'dist/workspace')

    // Workspace root README redacted
    const workspaceReadme = await readFile(path.join(extractRoot, 'README.md'), 'utf8')
    assert.equal(workspaceReadme, '')

    // Per-package READMEs redacted
    const applicationReadme = await readFile(
      path.join(extractRoot, 'packages/app/README.md'),
      'utf8',
    )
    assert.equal(applicationReadme, '')

    const libraryReadme = await readFile(path.join(extractRoot, 'packages/lib/README.md'), 'utf8')
    assert.equal(libraryReadme, '')

    // Source files unchanged
    const sourceReadme = await readFile(
      path.join(fixture.pathDirectoryWorkspace, 'README.md'),
      'utf8',
    )
    assert.ok(sourceReadme.length > 0)
  },
)

it(
  'workspace --no-redact-readme preserves README content',
  { retry: 2, timeout: 60_000 },
  async () => {
    const fixture = await prepareFixture({ fixture: 'workspace-basic' })
    cleanups.add(fixture.cleanup)

    await execa(
      'node',
      [
        pathCli,
        'workspace',
        '--silent',
        '--version',
        '1.2.3',
        '--no-redact-readme',
        '--extract',
        '--pack-destination',
        'dist/workspace',
      ],
      { cwd: fixture.pathDirectoryWorkspace },
    )

    const extractRoot = path.join(fixture.pathDirectoryWorkspace, 'dist/workspace')

    const workspaceReadme = await readFile(path.join(extractRoot, 'README.md'), 'utf8')
    assert.ok(workspaceReadme.includes('Workspace Basic'))

    const applicationReadme = await readFile(
      path.join(extractRoot, 'packages/app/README.md'),
      'utf8',
    )
    assert.ok(applicationReadme.includes('App'))

    const libraryReadme = await readFile(path.join(extractRoot, 'packages/lib/README.md'), 'utf8')
    assert.ok(libraryReadme.includes('Lib'))
  },
)
