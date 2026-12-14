// Fails the build when the first page load grows past its budget, so a heavy library that
// slips into the initial chunks (instead of a lazy route) is caught before release.

import { readFile } from 'node:fs/promises'
import { join, normalize, sep } from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import {
  type Budget,
  initialAssets,
  type MeasuredAsset,
  overBudget,
  summary,
} from './bundle-budget.ts'

// Brotli bytes, as `corvus serve` sends them. Raise deliberately, with the reason in the commit.
const BUDGET: Budget = { script: 160 * 1024, style: 36 * 1024 }

const distDir = join(import.meta.dirname, '..', 'dist')

async function measure(path: string): Promise<number> {
  const file = join(distDir, normalize(path))
  if (!file.startsWith(`${distDir}${sep}`)) throw new Error(`asset outside dist/: ${path}`)
  const body = await readFile(file)
  return brotliCompressSync(body, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: 11,
      [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
    },
  }).length
}

const html = await readFile(join(distDir, 'index.html'), 'utf8')
const measured: MeasuredAsset[] = await Promise.all(
  initialAssets(html).map(async (asset) => ({ ...asset, bytes: await measure(asset.path) })),
)
if (!measured.some((asset) => asset.kind === 'script')) {
  console.error('bundle budget: dist/index.html loads no module script')
  process.exit(1)
}
const problems = overBudget(measured, BUDGET)
if (problems.length > 0) {
  for (const problem of problems) console.error(`bundle budget: ${problem}`)
  process.exit(1)
}
console.log(`initial load within budget: ${summary(measured, BUDGET)} (brotli)`)
