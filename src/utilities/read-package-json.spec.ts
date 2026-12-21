import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { it } from 'vitest'
import { readPackageJSON } from './read-package-json.ts'

it('validates the manifest without dropping fields needed when writing it back', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'pnpm-pack-manifest-'))
  const pathPackageJSON = path.join(directory, 'package.json')

  try {
    await assert.rejects(readPackageJSON(directory), { code: 'ENOENT' })

    await writeFile(pathPackageJSON, '{')
    await assert.rejects(readPackageJSON(directory), SyntaxError)

    for (const content of ['null', '[]', '42']) {
      await writeFile(pathPackageJSON, content)
      await assert.rejects(readPackageJSON(directory), /package\.json: expected a JSON object/)
    }

    for (const content of ['{}', '{"name":42}']) {
      await writeFile(pathPackageJSON, content)
      await assert.rejects(readPackageJSON(directory), /package\.json: expected a string name/)
    }

    const manifest = { name: 'fixture', private: true, scripts: { build: 'echo built' } }
    await writeFile(pathPackageJSON, JSON.stringify(manifest))
    assert.deepEqual(await readPackageJSON(directory), manifest)
  } finally {
    await rm(directory, { recursive: true })
  }
})
