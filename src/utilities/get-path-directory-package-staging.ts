import assert from 'node:assert'
import path from 'node:path'

export function getPathDirectoryPackageStaging(directoryTemporary: string, importerPath: string) {
  const relativePath = path.normalize(importerPath)

  assert(!path.isAbsolute(relativePath), `${importerPath}: expected a relative package path`)
  assert(
    relativePath !== '..' && !relativePath.startsWith(`..${path.sep}`),
    `${importerPath}: package path escapes the workspace`,
  )

  return path.join(directoryTemporary, 'contexts', `package-${encodeURIComponent(relativePath)}`)
}
