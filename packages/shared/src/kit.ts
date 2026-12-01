/**
 * The explorer kit (ADR-0015): the libraries a built explorer may import, served by Corvus under
 * `/kit/<version>/`. Plain data, read by the kit build (which checks the installed versions and
 * writes `manifest.json` with hashes), by the web app's import map, and by the server's
 * render_explorer description, so what the agent is told is what's served.
 *
 * A change to what's served goes to a new version; stored explorers keep loading theirs.
 */

/**
 * v2: canvases let vertical swipes scroll the chat unless they have class "drag".
 * v3: a span or div in a label spans its cross axis, so a column label's name/value row spreads.
 */
export const KIT_VERSION = 'v3'

/** Every kit version still served. A stored explorer loads the one it was written against. */
export const KIT_VERSIONS: readonly string[] = ['v1', 'v2', 'v3']

export type KitModule = {
  /** The import specifier; one ending in `/` maps a folder. */
  specifier: string
  /** The file or folder under `/kit/<version>/`. */
  file: string
  /** The npm package it's built from, and the exact version installed. */
  package: string
  version: string
  /** How to import and use it, for the agent. */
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

/**
 * The tallest a built explorer's frame gets. Below it the frame is exactly as tall as its
 * content; past it the rest is cut off and reported as an error (ADR-0015). Told to the agent.
 */
export const MAX_FRAME_HEIGHT = 2000

/** The kit's base URL on Corvus's origin, e.g. `https://host/kit/v1/`. */
export function kitBase(origin: string, version: string = KIT_VERSION): string {
  return `${origin}/kit/${version}/`
}

/** The import map an explorer runs with. */
export function kitImportMap(
  origin: string,
  version: string = KIT_VERSION,
): { imports: Record<string, string> } {
  const base = kitBase(origin, version)
  const imports: Record<string, string> = {}
  for (const m of KIT_MODULES) imports[m.specifier] = `${base}${m.file}`
  return { imports }
}

/** The stylesheets every explorer gets, relative to the kit base. */
export const KIT_STYLESHEETS: readonly string[] = ['corvus.css', 'katex/katex.min.css']

/** One line per module, for the agent. */
export function kitModuleLines(): string[] {
  return KIT_MODULES.map((m) => `- ${m.specifier} (${m.version}): ${m.use}`)
}

/** Whether a module specifier resolves through the kit's import map. */
export function isKitSpecifier(specifier: string): boolean {
  return KIT_MODULES.some((m) =>
    m.specifier.endsWith('/') ? specifier.startsWith(m.specifier) : specifier === m.specifier,
  )
}
