import { readdir } from 'node:fs/promises'
import path from 'node:path'

export const listFilesRelative = async (directory: string) => {
  const result: string[] = []

  const walk = async (root: string) => {
    const entries = await readdir(root, { withFileTypes: true })

    await Promise.all(
      entries.map(async (entry) => {
        const pathEntry = path.join(root, entry.name)

        if (entry.isDirectory()) {
          await walk(pathEntry)
          return
        }

        result.push(path.relative(directory, pathEntry))
      }),
    )
  }

  await walk(directory)

  return result.toSorted()
}

// Source-workspace checks ignore only pnpm-owned metadata that varies by version/run.
// Artifact checks use listFilesRelative directly so deployed files remain fully visible.
export const listWorkspaceFilesRelative = async (directory: string) =>
  (await listFilesRelative(directory)).filter(
    (file) =>
      file !== 'node_modules/.modules.yaml' &&
      file !== 'node_modules/.package-map.json' &&
      !file.startsWith('node_modules/.pnpm/node_modules/') &&
      !file.startsWith('node_modules/.pnpm-task-run-state-v1/'),
  )
