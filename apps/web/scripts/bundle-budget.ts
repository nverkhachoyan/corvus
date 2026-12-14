type AssetKind = 'script' | 'style'

export interface InitialAsset {
  kind: AssetKind
  path: string
}

export interface MeasuredAsset extends InitialAsset {
  bytes: number
}

export type Budget = Record<AssetKind, number>

const TAG = /<(script|link)\b([^>]*)>/gi
const ATTRIBUTE = /([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g

function attributes(source: string): Map<string, string> {
  const result = new Map<string, string>()
  for (const [, name, double, single, bare] of source.matchAll(ATTRIBUTE)) {
    if (name) result.set(name.toLowerCase(), double ?? single ?? bare ?? '')
  }
  return result
}

/** Same-origin files a browser fetches before the app can render, in document order. */
export function initialAssets(html: string): InitialAsset[] {
  const assets: InitialAsset[] = []
  const seen = new Set<string>()
  for (const [, tag, rest] of html.matchAll(TAG)) {
    const attrs = attributes(rest ?? '')
    let asset: InitialAsset | undefined
    if (tag?.toLowerCase() === 'script') {
      const src = attrs.get('src')
      if (src && attrs.get('type') === 'module') asset = { kind: 'script', path: src }
    } else {
      const rel = attrs.get('rel')?.toLowerCase()
      const href = attrs.get('href')
      if (href && rel === 'modulepreload') asset = { kind: 'script', path: href }
      if (href && rel === 'stylesheet') asset = { kind: 'style', path: href }
    }
    if (!asset?.path.startsWith('/') || asset.path.startsWith('//')) continue
    if (seen.has(asset.path)) continue
    seen.add(asset.path)
    assets.push(asset)
  }
  return assets
}

export function totals(measured: readonly MeasuredAsset[]): Budget {
  const sum: Budget = { script: 0, style: 0 }
  for (const asset of measured) sum[asset.kind] += asset.bytes
  return sum
}

const LABEL: Record<AssetKind, string> = { script: 'JS', style: 'CSS' }

function kb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`
}

/** One line per kind over its budget, naming the largest files so the cause is visible. */
export function overBudget(
  measured: readonly MeasuredAsset[],
  budget: Budget,
  what = 'initial',
): string[] {
  const sum = totals(measured)
  const problems: string[] = []
  for (const kind of ['script', 'style'] as const) {
    if (sum[kind] <= budget[kind]) continue
    const largest = measured
      .filter((asset) => asset.kind === kind)
      .toSorted((a, b) => b.bytes - a.bytes)
      .slice(0, 3)
      .map((asset) => `${asset.path} (${kb(asset.bytes)})`)
      .join(', ')
    problems.push(
      `${what} ${LABEL[kind]} is ${kb(sum[kind])} brotli, over its ${kb(budget[kind])} budget; largest: ${largest}`,
    )
  }
  return problems
}

export function summary(measured: readonly MeasuredAsset[], budget: Budget): string {
  const sum = totals(measured)
  return (['script', 'style'] as const)
    .map((kind) => `${LABEL[kind]} ${kb(sum[kind])} of ${kb(budget[kind])}`)
    .join(', ')
}

/** Every file of a load, biggest first, one line each: what `BUNDLE_REPORT` prints. */
export function breakdown(measured: readonly MeasuredAsset[]): string[] {
  return measured
    .toSorted((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path))
    .map((asset) => `${kb(asset.bytes).padStart(9)}  ${LABEL[asset.kind].padEnd(3)}  ${asset.path}`)
}

/** Which loads `BUNDLE_REPORT` asks for: `1` or `all` for every one, else labels containing it. */
export function reportWanted(setting: string | undefined, label: string): boolean {
  if (!setting) return false
  return setting === '1' || setting === 'all' || label.includes(setting)
}

/** The part of Vite's build manifest this check reads. */
interface ManifestChunk {
  file: string
  imports?: string[]
  css?: string[]
}

export type Manifest = Record<string, ManifestChunk>

export interface RouteLoad {
  route: string
  /** A layout (`route.tsx`): every page under it pays for this load. */
  layout: boolean
  assets: InitialAsset[]
}

// TanStack Router's code-split route components, keyed by their file under src/routes/.
const ROUTE_COMPONENT = /^src\/routes\/(.+)\.tsx\?tsr-split=component$/

function layoutKeys(routeFile: string): string[] {
  const dirs = routeFile.split('/').slice(0, -1)
  return dirs.map((_, depth) => {
    const dir = dirs.slice(0, depth + 1).join('/')
    return `src/routes/${dir}/route.tsx?tsr-split=component`
  })
}

function routeLabel(routeFile: string): string {
  const path = routeFile.replace(/(^|\/)(route|index)$/, '')
  return `/${path}`
}

/**
 * What the browser fetches to show each route beyond the first page load: the route's component
 * chunk, its parent layouts' chunks and everything they import statically. Chunks loaded on
 * demand (dynamic imports such as pdf.js or a highlighting grammar) are not counted.
 */
export function routeLoads(manifest: Manifest, initial: readonly InitialAsset[]): RouteLoad[] {
  const loaded = new Set(initial.map((asset) => asset.path))
  const loads: RouteLoad[] = []
  for (const key of Object.keys(manifest)) {
    const routeFile = ROUTE_COMPONENT.exec(key)?.[1]
    if (!routeFile) continue
    const assets: InitialAsset[] = []
    const seen = new Set<string>()
    const add = (asset: InitialAsset) => {
      if (loaded.has(asset.path) || seen.has(asset.path)) return
      seen.add(asset.path)
      assets.push(asset)
    }
    const visited = new Set<string>()
    const visit = (chunkKey: string) => {
      const current = manifest[chunkKey]
      if (!current || visited.has(chunkKey)) return
      visited.add(chunkKey)
      add({ kind: 'script', path: `/${current.file}` })
      for (const css of current.css ?? []) add({ kind: 'style', path: `/${css}` })
      for (const imported of current.imports ?? []) visit(imported)
    }
    for (const layout of layoutKeys(routeFile)) if (layout !== key) visit(layout)
    visit(key)
    loads.push({ route: routeLabel(routeFile), layout: /(^|\/)route$/.test(routeFile), assets })
  }
  return loads.toSorted((a, b) => a.route.localeCompare(b.route))
}
