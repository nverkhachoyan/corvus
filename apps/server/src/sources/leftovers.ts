import { readdir } from 'node:fs/promises'
import { isEnoent } from './files.ts'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const TEMP_FILE = new RegExp(`^\\.tmp-${UUID}$`)

/** A folder an interrupted write or delete left beside a source's own: `.<kind>-<id>-<uuid>`. */
export type Leftover = { name: string; id: string }

/** The leftovers of the given kinds directly in `dir`; none when `dir` doesn't exist. */
export async function leftoversIn(dir: string, kinds: readonly string[]): Promise<Leftover[]> {
  const pattern = new RegExp(`^\\.(?:${kinds.join('|')})-(.+)-${UUID}$`)
  let names: string[]
  try {
    names = await readdir(dir)
  } catch (err) {
    if (isEnoent(err)) return []
    throw err
  }
  return names.flatMap((name) => {
    const id = pattern.exec(name)?.[1]
    return id ? [{ name, id }] : []
  })
}

/** The `.tmp-<uuid>` files an interrupted chapter write (writeBookChapter) left anywhere under a book folder, relative to it. */
export async function bookTempFiles(root: string): Promise<string[]> {
  let paths: string[]
  try {
    paths = await readdir(root, { recursive: true })
  } catch (err) {
    if (isEnoent(err)) return []
    throw err
  }
  return paths.filter((path) => TEMP_FILE.test(path.split(/[\\/]/).at(-1) ?? '')).sort()
}
