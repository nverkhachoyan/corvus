import { describe, expect, it } from 'vitest'
import { initialAssets, type MeasuredAsset, overBudget, summary, totals } from './bundle-budget.ts'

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
