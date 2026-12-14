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
export function overBudget(measured: readonly MeasuredAsset[], budget: Budget): string[] {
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
      `initial ${LABEL[kind]} is ${kb(sum[kind])} brotli, over its ${kb(budget[kind])} budget; largest: ${largest}`,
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
