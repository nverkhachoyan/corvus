/**
 * v2: canvases let vertical swipes scroll chat unless they have class "drag".
 * v3: a span/div in a label spans its cross axis so name/value rows spread.
 */
export const KIT_VERSION = 'v3'

/** Served kit versions; stored explorers keep loading the version they were written against. */
export const KIT_VERSIONS: readonly string[] = ['v1', 'v2', 'v3']

export type KitModule = {
  /** Import specifier; a trailing `/` maps a directory prefix. */
  specifier: string
  file: string
  package: string
  version: string
  use: string
}

export const KIT_MODULES: readonly KitModule[] = [
  {
    specifier: 'three',
    file: 'three.js',
    package: 'three',
    version: '0.187.0',
    use: "3D scenes: import * as THREE from 'three'",
  },
  {
    specifier: 'three/addons/',
    file: 'three-addons/',
    package: 'three',
    version: '0.187.0',
    use: "three's addons, e.g. import { OrbitControls } from 'three/addons/controls/OrbitControls.js' (controls, geometries, helpers, lines, math, misc, objects, renderers, utils, curves, environments, lights)",
  },
  {
    specifier: 'd3',
    file: 'd3.js',
    package: 'd3',
    version: '7.9.2',
    use: "scales, shapes, drag, force layouts, timelines: import * as d3 from 'd3'",
  },
  {
    specifier: '@observablehq/plot',
    file: 'plot.js',
    package: '@observablehq/plot',
    version: '0.6.19',
    use: "quick charts: import * as Plot from '@observablehq/plot'; el.append(Plot.plot({...}))",
  },
  {
    specifier: 'katex',
    file: 'katex.js',
    package: 'katex',
    version: '0.19.1',
    use: "maths in labels and readouts: import katex from 'katex'; katex.render('\\\\sigma^2', el) (its stylesheet is already loaded)",
  },
]

/** Maximum explorer frame height in pixels before overflow is cut off and reported as an error. */
export const MAX_FRAME_HEIGHT = 2000

export function kitBase(origin: string, version: string = KIT_VERSION): string {
  return `${origin}/kit/${version}/`
}

export function kitImportMap(
  origin: string,
  version: string = KIT_VERSION,
): { imports: Record<string, string> } {
  const base = kitBase(origin, version)
  const imports: Record<string, string> = {}
  for (const m of KIT_MODULES) imports[m.specifier] = `${base}${m.file}`
  return { imports }
}

export const KIT_STYLESHEETS: readonly string[] = ['corvus.css', 'katex/katex.min.css']

export function kitModuleLines(): string[] {
  return KIT_MODULES.map((m) => `- ${m.specifier} (${m.version}): ${m.use}`)
}

export function isKitSpecifier(specifier: string): boolean {
  return KIT_MODULES.some((m) =>
    m.specifier.endsWith('/') ? specifier.startsWith(m.specifier) : specifier === m.specifier,
  )
}
