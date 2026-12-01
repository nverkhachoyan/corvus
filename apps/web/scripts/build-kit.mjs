// Builds the explorer kit (ADR-0015) into public/kit/v1/: ESM bundles of three, d3 and
// Observable Plot, three's addons, Corvus's fonts and corvus.css. Built explorers load it from
// an opaque-origin frame through an import map, so every file is served with CORS open.
//
// The bundles are rebuilt only when a package version changes; corvus.css is copied every run.

import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const webDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(webDir, 'public/kit/v1')

/** A package's folder: apps/web's node_modules links each dependency there (pnpm). */
function pkgDir(name) {
  return join(webDir, 'node_modules', name)
}

async function version(name) {
  const pkg = JSON.parse(await readFile(join(pkgDir(name), 'package.json'), 'utf8'))
  return pkg.version
}

const PACKAGES = ['three', 'd3', '@observablehq/plot']

/** three's addon folders an explorer is likely to want; the rest stay out of the kit. */
const THREE_ADDONS = [
  'controls',
  'geometries',
  'helpers',
  'lines',
  'math',
  'misc',
  'objects',
  'renderers',
  'utils',
  'curves',
  'environments',
  'lights',
]

const FONTS = [
  ['@fontsource/inter', 'inter-latin-400-normal.woff2'],
  ['@fontsource/inter', 'inter-latin-500-normal.woff2'],
  ['@fontsource/inter', 'inter-latin-600-normal.woff2'],
  ['@fontsource/jetbrains-mono', 'jetbrains-mono-latin-400-normal.woff2'],
]

async function bundle(name, entrySource, external) {
  const tmp = await mkdtemp(join(webDir, 'node_modules', '.kit-entry-')) // resolves the packages
  const entry = join(tmp, `${name}.js`)
  await writeFile(entry, entrySource)
  try {
    await build({
      configFile: false,
      logLevel: 'warn',
      root: webDir,
      publicDir: false,
      build: {
        outDir,
        emptyOutDir: false,
        minify: true,
        lib: { entry, formats: ['es'], fileName: () => `${name}.js` },
        rolldownOptions: { external },
      },
    })
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

async function main() {
  const versions = Object.fromEntries(
    await Promise.all(PACKAGES.map(async (name) => [name, await version(name)])),
  )
  const stampPath = join(outDir, 'versions.json')
  const stamp = JSON.stringify(versions)
  const current = await readFile(stampPath, 'utf8').catch(() => '')

  if (current !== stamp) {
    await rm(outDir, { recursive: true, force: true })
    await mkdir(outDir, { recursive: true })
    await bundle('three', "export * from 'three'\n", [])
    await bundle('d3', "export * from 'd3'\n", [])
    await bundle('plot', "export * from '@observablehq/plot'\n", ['d3'])
    for (const dir of THREE_ADDONS) {
      await cp(join(pkgDir('three'), 'examples/jsm', dir), join(outDir, 'three-addons', dir), {
        recursive: true,
      })
    }
    await mkdir(join(outDir, 'fonts'), { recursive: true })
    for (const [pkg, file] of FONTS) {
      await cp(join(pkgDir(pkg), 'files', file), join(outDir, 'fonts', file))
    }
    await writeFile(stampPath, stamp)
    console.log(`[kit] built ${outDir} (${PACKAGES.map((p) => `${p}@${versions[p]}`).join(', ')})`)
  }

  await cp(join(webDir, 'kit/corvus.css'), join(outDir, 'corvus.css'))
}

await main()
