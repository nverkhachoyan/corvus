// Fails the build when the first page load, or what any route loads on top of it, grows past its
// budget, so a heavy library that slips into a shared chunk (instead of loading on demand) is
// caught before release. `BUNDLE_REPORT=1` (or part of a route, like `read`) lists each file of
// the first load and of the matching routes, biggest first.

import { readFile, rm } from 'node:fs/promises'
import { join, normalize, sep } from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import {
  type Budget,
  breakdown,
  type InitialAsset,
  initialAssets,
  type Manifest,
  type MeasuredAsset,
  overBudget,
  reportWanted,
  routeLoads,
  summary,
  totals,
} from './bundle-budget.ts'

// Brotli bytes, as `corvus serve` sends them. Raise deliberately, with the reason in the commit.
const BUDGET: Budget = { script: 160 * 1024, style: 36 * 1024 }
const ROUTE_BUDGET: Budget = { script: 184 * 1024, style: 24 * 1024 }
// A layout's load is paid by every page under it, so the notebook shell gets a tighter budget.
const LAYOUT_BUDGET: Budget = { script: 96 * 1024, style: 12 * 1024 }

const distDir = join(import.meta.dirname, '..', 'dist')
const manifestDir = join(distDir, '.vite')

const sizes = new Map<string, Promise<number>>()

function brotliSize(path: string): Promise<number> {
  let size = sizes.get(path)
  if (!size) {
    const file = join(distDir, normalize(path))
    if (!file.startsWith(`${distDir}${sep}`)) throw new Error(`asset outside dist/: ${path}`)
    size = readFile(file).then(
      (body) =>
        brotliCompressSync(body, {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: 11,
            [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
          },
        }).length,
    )
    sizes.set(path, size)
  }
  return size
}

function measure(assets: readonly InitialAsset[]): Promise<MeasuredAsset[]> {
  return Promise.all(
    assets.map(async (asset) => ({ ...asset, bytes: await brotliSize(asset.path) })),
  )
}

const html = await readFile(join(distDir, 'index.html'), 'utf8')
const initial = initialAssets(html)
const measured = await measure(initial)
if (!measured.some((asset) => asset.kind === 'script')) {
  console.error('bundle budget: dist/index.html loads no module script')
  process.exit(1)
}

// The manifest is only for this check; `corvus serve` has no reason to publish it.
const manifest: Manifest = JSON.parse(await readFile(join(manifestDir, 'manifest.json'), 'utf8'))
await rm(manifestDir, { recursive: true, force: true })
const routes = await Promise.all(
  routeLoads(manifest, initial).map(async (load) => ({
    route: load.route,
    layout: load.layout,
    measured: await measure(load.assets),
  })),
)
if (routes.length === 0) {
  console.error('bundle budget: the build manifest lists no code-split routes')
  process.exit(1)
}

const problems = [
  ...overBudget(measured, BUDGET),
  ...routes.flatMap((load) =>
    overBudget(
      load.measured,
      load.layout ? LAYOUT_BUDGET : ROUTE_BUDGET,
      `${load.layout ? 'layout' : 'route'} ${load.route}`,
    ),
  ),
]

const report = process.env.BUNDLE_REPORT
if (reportWanted(report, 'initial')) {
  console.log('initial load (brotli):')
  for (const line of breakdown(measured)) console.log(line)
}
for (const load of routes) {
  if (!reportWanted(report, load.route)) continue
  console.log(`${load.layout ? 'layout' : 'route'} ${load.route} adds (brotli):`)
  for (const line of breakdown(load.measured)) console.log(line)
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`bundle budget: ${problem}`)
  process.exit(1)
}
const pages = routes.filter((load) => !load.layout)
const heaviest = pages.toSorted((a, b) => totals(b.measured).script - totals(a.measured).script)[0]
console.log(`initial load within budget: ${summary(measured, BUDGET)} (brotli)`)
if (heaviest) {
  console.log(
    `each route within budget; heaviest ${heaviest.route} adds ${summary(heaviest.measured, ROUTE_BUDGET)} (brotli)`,
  )
}
for (const load of routes.filter((load) => load.layout)) {
  console.log(
    `layout ${load.route} within budget: adds ${summary(load.measured, LAYOUT_BUDGET)} (brotli)`,
  )
}
