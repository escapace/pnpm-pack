import arg from 'arg'
import { isPlainObject } from 'es-toolkit'
import { execa } from 'execa'
import fse from 'fs-extra'
import { kebabCase } from 'es-toolkit/compat'
import assert from 'node:assert'
import { mkdtemp } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { isNativeError } from 'node:util/types'
import { argumentsCommon, argumentsCommonParse } from './arguments-common.ts'
import { createArchive } from './utilities/create-archive.ts'
import { getNameArchive } from './utilities/get-name-archive.ts'
import { getPathDirectoryPackage } from './utilities/get-path-directory-package.ts'
import { getPathDirectoryPackageStaging } from './utilities/get-path-directory-package-staging.ts'
import { getPathDirectoryWorkspace } from './utilities/get-path-directory-workspace.ts'
import { normalizePathDirectoryDestination } from './utilities/normalize-path-directory-destination.ts'
import { normalizePermissionsRecursive } from './utilities/normalize-permissions.ts'
import { readPackageJSON } from './utilities/read-package-json.ts'
import { writeFileJSON } from './utilities/write-file-json.ts'
import { pnpmVersion as _pnpmVersion } from './utilities/pnpm-version.ts'
import {
  materializeExternalWorkspacePackageLinks,
  removePnpmPackageMapFiles,
} from './utilities/prepare-deployment-node-modules.ts'
import { getExecaStdio } from './utilities/get-execa-stdio.ts'
import { redactReadmeLikeFile } from './utilities/redact-readme-like-file.ts'

export async function packPackage() {
  let error: Error | undefined
  let pathDirectoryTemporary: string | undefined

  const pnpmVersion = await _pnpmVersion()

  const arguments_ = arg({
    '--no-cleanup': Boolean,
    '--skip-workspace-root': Boolean,
    '--temporary-directory': String,
    ...argumentsCommon,
  })

  const pathDirectoryCurrent = process.cwd()
  const pathDirectoryPackage = await getPathDirectoryPackage(pathDirectoryCurrent)

  const options = {
    ...argumentsCommonParse(arguments_),
    cleanup: arguments_['--no-cleanup'] !== true,
    skipWorkspaceRoot: arguments_['--skip-workspace-root'] === true,
    temporaryDirectory: arguments_['--temporary-directory'],
  }

  const stdio = getExecaStdio(options.silent)

  const pathDirectoryRoot =
    (await getPathDirectoryWorkspace(pathDirectoryPackage)) ?? pathDirectoryPackage

  process.chdir(pathDirectoryPackage)

  const pathRelativeDirectoryPackageR = path.relative(pathDirectoryRoot, pathDirectoryPackage)

  const isRoot = pathRelativeDirectoryPackageR === ''
  const pathPackageJSON = path.join(pathDirectoryPackage, 'package.json')
  const packageJSON = await readPackageJSON(pathDirectoryPackage)

  // https://github.com/pnpm/pnpm/blob/6caec8109b563fd27ad262ce06a1f587cebbc044/releasing/plugin-commands-publishing/src/pack.ts#L98C1-L98C100
  const filenameArchiveDefault = getNameArchive({
    name: packageJSON.name,
    version: options.version,
  })

  const { format, pathDirectoryDestination, pathFileDestinationArchive } =
    normalizePathDirectoryDestination({
      extract: options.extract,
      filenameArchiveDefault,
      packDestination: options.packDestination,
      pathDirectoryCurrent,
    })

  await writeFileJSON(pathPackageJSON, Object.assign(packageJSON, { version: options.version }))

  try {
    const { scripts } = packageJSON

    if (
      isPlainObject(scripts) &&
      typeof scripts.build === 'string' &&
      options.build &&
      (!isRoot || !options.skipWorkspaceRoot)
    ) {
      await execa('pnpm', ['run', 'build'], {
        stdio,
      })
    }

    pathDirectoryTemporary =
      typeof options.temporaryDirectory === 'string'
        ? path.resolve(pathDirectoryPackage, options.temporaryDirectory)
        : await mkdtemp(path.join(os.tmpdir(), 'pnpm-pack'))

    // Keep every project isolated: a root tarball can contain workspace package files.
    const pathDirectoryTemporaryContext = getPathDirectoryPackageStaging(
      pathDirectoryTemporary,
      pathRelativeDirectoryPackageR,
    )

    const pathFileTemporaryArchive = path.join(pathDirectoryTemporary, filenameArchiveDefault)

    await execa('pnpm', ['pack', '--pack-destination', pathDirectoryTemporary], {
      stdio,
    })
    assert(await fse.exists(pathFileTemporaryArchive), `${pathFileTemporaryArchive}: No such file`)
    await fse.mkdirp(pathDirectoryTemporaryContext)

    await execa(
      'tar',
      [
        '-xzpf',
        pathFileTemporaryArchive,
        '--strip-components=1',
        '-C',
        pathDirectoryTemporaryContext,
      ],
      {
        stdio,
      },
    )

    if (options.deployment) {
      const pathDirectoryDeployment = path.join(
        pathDirectoryTemporary,
        kebabCase(`${filenameArchiveDefault}-deployment`),
      )

      await execa(
        'pnpm',
        [
          'deploy',
          pnpmVersion.major >= 10 ? '--legacy' : undefined,
          options.development ? '--dev' : undefined,
          options.noOptional ? '--no-optional' : undefined,
          options.production ? '--prod' : undefined,
          '--filter',
          '.',
          pathDirectoryDeployment,
        ].filter((value): value is string => typeof value === 'string'),
        {
          stdio,
        },
      )

      const pathNodeModules = path.join(pathDirectoryDeployment, 'node_modules')

      if (await fse.exists(pathNodeModules)) {
        const pathNodeModulesPackaged = path.join(pathDirectoryTemporaryContext, 'node_modules')

        await materializeExternalWorkspacePackageLinks({
          deploymentDirectory: pathDirectoryDeployment,
          nodeModulesDirectory: pathNodeModules,
          workspaceDirectory: pathDirectoryRoot,
        })
        await fse.move(pathNodeModules, pathNodeModulesPackaged)

        // pnpm writes local deployment state here, including volatile timestamps,
        // absolute store paths, and workspace package maps. Node runtimes do not
        // need it for module resolution, and keeping it makes deployment
        // artifacts non-repeatable.
        await fse.remove(path.join(pathNodeModulesPackaged, '.modules.yaml'))
        await removePnpmPackageMapFiles(pathNodeModulesPackaged)
      }
    }

    const skipOutput = isRoot && options.skipWorkspaceRoot

    if (!skipOutput && options.redactReadme) {
      await redactReadmeLikeFile(pathDirectoryTemporaryContext)
    }

    const repack = !skipOutput && (options.deployment || options.redactReadme)

    if (repack) {
      await createArchive({
        entryPrefix: 'package',
        format: 'tgz',
        outputPath: pathFileTemporaryArchive,
        sourceDirectory: pathDirectoryTemporaryContext,
        umask: options.umask,
      })
    }

    if (skipOutput) {
      await fse.remove(pathFileTemporaryArchive)
    } else {
      if (options.extract) {
        await fse.emptydir(pathDirectoryDestination)

        await execa(
          'tar',
          [
            '-xzpf',
            pathFileTemporaryArchive,
            '--strip-components=1',
            '-C',
            pathDirectoryDestination,
          ],
          {
            stdio,
          },
        )

        await normalizePermissionsRecursive(pathDirectoryDestination, options.umask)
      } else if (format === 'zip') {
        await fse.mkdirp(pathDirectoryDestination)

        await createArchive({
          entryPrefix: '',
          format: 'zip',
          outputPath: pathFileDestinationArchive,
          sourceDirectory: pathDirectoryTemporaryContext,
          umask: options.umask,
        })
      } else {
        await fse.mkdirp(pathDirectoryDestination)

        if (!repack) {
          await createArchive({
            entryPrefix: 'package',
            format: 'tgz',
            outputPath: pathFileTemporaryArchive,
            sourceDirectory: pathDirectoryTemporaryContext,
            umask: options.umask,
          })
        }

        await fse.move(pathFileTemporaryArchive, pathFileDestinationArchive, {
          overwrite: true,
        })
      }
    }
  } catch (error_) {
    error = isNativeError(error_) ? error_ : new Error('Unknown Error')

    console.log(error)
  }

  if (options.cleanup) {
    await writeFileJSON(pathPackageJSON, Object.assign(packageJSON, { version: '0.0.0' }))

    if (typeof pathDirectoryTemporary === 'string') {
      await fse.remove(pathDirectoryTemporary)
    }
  }

  return error
}
