import { isPlainObject } from 'es-toolkit'
import assert from 'node:assert'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

export async function readPackageJSON(
  directory: string,
): Promise<{ name: string } & Record<string, unknown>> {
  const pathPackageJSON = path.join(directory, 'package.json')
  const content = await readFile(pathPackageJSON, 'utf8')
  const parsed: unknown = JSON.parse(content)
  assert(isPlainObject(parsed), `${pathPackageJSON}: expected a JSON object`)
  const packageJSON: Record<string, unknown> = parsed
  const { name } = packageJSON
  assert(typeof name === 'string', `${pathPackageJSON}: expected a string name`)

  return { ...packageJSON, name }
}
