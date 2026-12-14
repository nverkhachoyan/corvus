// Writes .br and .gz next to each compressible file in dist/, which `corvus serve` sends to
// clients that accept them.

import { readdir, readFile, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'

const brotli = promisify(brotliCompress)
const gz = promisify(gzip)

const distDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const COMPRESSIBLE = new Set(['.js', '.mjs', '.css', '.html', '.json', '.svg', '.txt', '.map'])
const MIN_BYTES = 1024

async function* files(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* files(path)
    else if (entry.isFile()) yield path
  }
}

async function compress(path) {
  const body = await readFile(path)
  if (body.length < MIN_BYTES) return [0, 0]
  const [br, gzipped] = await Promise.all([
    brotli(body, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: 11,
        [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
      },
    }),
    gz(body, { level: 9 }),
  ])
  await Promise.all([writeFile(`${path}.br`, br), writeFile(`${path}.gz`, gzipped)])
  return [body.length, br.length]
}

const queue = []
for await (const path of files(distDir)) {
  if (COMPRESSIBLE.has(extname(path))) queue.push(path)
}
// zlib's async calls run on libuv's thread pool, so a few workers keep every thread busy.
const results = []
await Promise.all(
  Array.from({ length: availableParallelism() }, async () => {
    for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
      results.push(await compress(path))
    }
  }),
)
const written = results.filter(([size]) => size > 0)
const before = written.reduce((sum, [size]) => sum + size, 0)
const after = written.reduce((sum, [, size]) => sum + size, 0)
const count = written.length

const mb = (n) => (n / 1024 / 1024).toFixed(1)
console.log(`compressed ${count} files in dist/: ${mb(before)} MB, ${mb(after)} MB as brotli`)
