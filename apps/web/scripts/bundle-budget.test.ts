import { describe, expect, it } from 'vitest'
import {
  breakdown,
  initialAssets,
  type Manifest,
  type MeasuredAsset,
  overBudget,
  reportWanted,
  routeLoads,
  summary,
  totals,
} from './bundle-budget.ts'

const html = `<!doctype html>
<html>
  <head>
    <script>var inline = true</script>
    <script type="module" crossorigin src="/assets/index-A.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/vendor-B.js">
    <link rel=modulepreload href='/assets/vendor-B.js'>
    <link crossorigin href="/assets/index-C.css" rel="stylesheet">
    <link rel="icon" href="/favicon.svg">
    <link rel="stylesheet" href="https://fonts.example.com/a.css">
    <link rel="modulepreload" href="//cdn.example.com/x.js">
    <script src="/legacy.js"></script>
  </head>
</html>`

const measured: MeasuredAsset[] = [
  { kind: 'script', path: '/assets/index-A.js', bytes: 30 * 1024 },
  { kind: 'script', path: '/assets/vendor-B.js', bytes: 120 * 1024 },
  { kind: 'style', path: '/assets/index-C.css', bytes: 20 * 1024 },
]

describe('initialAssets', () => {
  it('lists the module entry, its preloads and stylesheets once, in document order', () => {
    expect(initialAssets(html)).toEqual([
      { kind: 'script', path: '/assets/index-A.js' },
      { kind: 'script', path: '/assets/vendor-B.js' },
      { kind: 'style', path: '/assets/index-C.css' },
    ])
  })

  it('skips classic scripts, icons and other origins', () => {
    const paths = initialAssets(html).map((asset) => asset.path)
    expect(paths).not.toContain('/legacy.js')
    expect(paths).not.toContain('/favicon.svg')
    expect(paths.some((path) => path.includes('example.com'))).toBe(false)
  })
})

describe('overBudget', () => {
  it('passes when each kind is within its budget', () => {
    expect(totals(measured)).toEqual({ script: 150 * 1024, style: 20 * 1024 })
    expect(overBudget(measured, { script: 150 * 1024, style: 20 * 1024 })).toEqual([])
    expect(summary(measured, { script: 160 * 1024, style: 36 * 1024 })).toBe(
      'JS 150.0 KB of 160.0 KB, CSS 20.0 KB of 36.0 KB',
    )
  })

  it('names the kind over budget and its largest files, biggest first', () => {
    const problems = overBudget(measured, { script: 100 * 1024, style: 36 * 1024 })
    expect(problems).toEqual([
      'initial JS is 150.0 KB brotli, over its 100.0 KB budget; largest: /assets/vendor-B.js (120.0 KB), /assets/index-A.js (30.0 KB)',
    ])
  })
})

describe('routeLoads', () => {
  const split = '?tsr-split=component'
  const manifest: Manifest = {
    'index.html': {
      file: 'assets/index-A.js',
      imports: ['_vendor-B.js'],
      css: ['assets/index-C.css'],
    },
    '_vendor-B.js': { file: 'assets/vendor-B.js' },
    '_markdown-M.js': { file: 'assets/markdown-M.js', imports: ['_vendor-B.js'] },
    [`src/routes/index.tsx${split}`]: { file: 'assets/home-H.js', imports: ['_vendor-B.js'] },
    [`src/routes/n/$notebookId/route.tsx${split}`]: {
      file: 'assets/route-L.js',
      imports: ['_markdown-M.js'],
      css: ['assets/route-L.css'],
    },
    [`src/routes/n/$notebookId/chat/{-$threadId}.tsx${split}`]: {
      file: 'assets/chat-T.js',
      imports: ['_markdown-M.js', '_vendor-B.js'],
    },
    'node_modules/pdfjs-dist/build/pdf.mjs': { file: 'assets/pdf-P.js' },
  }
  const initial = initialAssets(html)

  it('counts a route, its parent layouts and their static imports, minus the first load', () => {
    const loads = routeLoads(manifest, initial)
    expect(loads.map((load) => load.route)).toEqual([
      '/',
      '/n/$notebookId',
      '/n/$notebookId/chat/{-$threadId}',
    ])
    expect(loads[2]?.assets).toEqual([
      { kind: 'script', path: '/assets/route-L.js' },
      { kind: 'style', path: '/assets/route-L.css' },
      { kind: 'script', path: '/assets/markdown-M.js' },
      { kind: 'script', path: '/assets/chat-T.js' },
    ])
    expect(loads[0]?.assets).toEqual([{ kind: 'script', path: '/assets/home-H.js' }])
  })

  it('marks layouts, whose load every page under them pays', () => {
    expect(routeLoads(manifest, initial).map((load) => [load.route, load.layout])).toEqual([
      ['/', false],
      ['/n/$notebookId', true],
      ['/n/$notebookId/chat/{-$threadId}', false],
    ])
  })

  it('leaves out chunks nothing imports statically, such as on-demand libraries', () => {
    const paths = routeLoads(manifest, initial).flatMap((load) => load.assets.map((a) => a.path))
    expect(paths).not.toContain('/assets/pdf-P.js')
  })

  it('labels the problem with the route it belongs to', () => {
    const route = [{ kind: 'script' as const, path: '/assets/chat-T.js', bytes: 300 * 1024 }]
    expect(overBudget(route, { script: 200 * 1024, style: 0 }, 'route /n/$notebookId')).toEqual([
      'route /n/$notebookId JS is 300.0 KB brotli, over its 200.0 KB budget; largest: /assets/chat-T.js (300.0 KB)',
    ])
  })
})

describe('breakdown', () => {
  it('lists every file biggest first, with its size and kind', () => {
    const lines = breakdown([
      { kind: 'script', path: '/assets/a.js', bytes: 1024 },
      { kind: 'style', path: '/assets/b.css', bytes: 512 },
      { kind: 'script', path: '/assets/c.js', bytes: 20 * 1024 },
    ])
    expect(lines).toEqual([
      '  20.0 KB  JS   /assets/c.js',
      '   1.0 KB  JS   /assets/a.js',
      '   0.5 KB  CSS  /assets/b.css',
    ])
  })
})

describe('reportWanted', () => {
  it('reports nothing unless asked', () => {
    expect(reportWanted(undefined, '/n/$notebookId')).toBe(false)
    expect(reportWanted('', 'initial')).toBe(false)
  })

  it('reports every load for 1 or all, else the labels containing the setting', () => {
    expect(reportWanted('1', 'initial')).toBe(true)
    expect(reportWanted('all', '/n/$notebookId/sources')).toBe(true)
    expect(reportWanted('read', '/n/$notebookId/read/$bookId')).toBe(true)
    expect(reportWanted('read', '/n/$notebookId/sources')).toBe(false)
  })
})
