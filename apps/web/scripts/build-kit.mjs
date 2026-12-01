// Builds the explorer kit (ADR-0015) into public/kit/<version>/, for every version in
// packages/shared/src/kit.ts's KIT_VERSIONS: ESM bundles of three, d3, Observable Plot and
// KaTeX, three's addons, KaTeX's stylesheet and fonts, Corvus's fonts, the version's own
// kit/<version>/corvus.css, and a manifest.json (specifier → file, version, sha256). Built
// explorers load the kit from an opaque-origin frame through an import map, so it is served with
// CORS open.
//
// The versions share KIT_MODULES; a version that changes them needs its own module list first.
// It fails when an installed package isn't the version kit.ts names. The bundles are rebuilt
// only when the module list changes; corvus.css is copied every run.

import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { KIT_MODULES, KIT_VERSIONS } from '../../../packages/shared/src/kit.ts'

const webDir = join(dirname(fileURLToPath(import.meta.url)), '..')

/** A package's folder: apps/web's node_modules links each dependency there (pnpm). */
function pkgDir(name) {
  return join(webDir, 'node_modules', name)
}

async function installedVersion(name) {
  const pkg = JSON.parse(await readFile(join(pkgDir(name), 'package.json'), 'utf8'))
  return pkg.version
}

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

/** What each bundled file re-exports, and which specifiers it leaves to the import map. */
const BUNDLES = {
  'three.js': { source: "export * from 'three'\n", external: [] },
  'd3.js': { source: "export * from 'd3'\n", external: [] },
  'plot.js': { source: "export * from '@observablehq/plot'\n", external: ['d3'] },
  'katex.js': {
    source: "export * from 'katex'\nexport { default } from 'katex'\n",
    external: [],
  },
}

const FONTS = [
  ['@fontsource/inter', 'inter-latin-400-normal.woff2'],
  ['@fontsource/inter', 'inter-latin-500-normal.woff2'],
  ['@fontsource/inter', 'inter-latin-600-normal.woff2'],
  ['@fontsource/jetbrains-mono', 'jetbrains-mono-latin-400-normal.woff2'],
]

async function bundle(outDir, file, { source, external }) {
  const tmp = await mkdtemp(join(webDir, 'node_modules', '.kit-entry-')) // resolves the packages
  const entry = join(tmp, file)
  await writeFile(entry, source)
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
        lib: { entry, formats: ['es'], fileName: () => file },
        rolldownOptions: { external },
      },
    })
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

async function sha256(path) {
  const info = await stat(path)
  if (info.isDirectory()) return null
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
}

async function buildVersion(version) {
  const outDir = join(webDir, 'public/kit', version)
  const stampPath = join(outDir, '.stamp')
  const stamp = JSON.stringify(KIT_MODULES)
  const current = await readFile(stampPath, 'utf8').catch(() => '')

  if (current !== stamp) {
    await rm(outDir, { recursive: true, force: true })
    await mkdir(outDir, { recursive: true })
    for (const [file, spec] of Object.entries(BUNDLES)) await bundle(outDir, file, spec)
    for (const dir of THREE_ADDONS) {
      await cp(join(pkgDir('three'), 'examples/jsm', dir), join(outDir, 'three-addons', dir), {
        recursive: true,
      })
    }
    await mkdir(join(outDir, 'katex'), { recursive: true })
    await cp(join(pkgDir('katex'), 'dist/katex.min.css'), join(outDir, 'katex/katex.min.css'))
    await cp(join(pkgDir('katex'), 'dist/fonts'), join(outDir, 'katex/fonts'), { recursive: true })
    await mkdir(join(outDir, 'fonts'), { recursive: true })
    for (const [pkg, file] of FONTS) {
      await cp(join(pkgDir(pkg), 'files', file), join(outDir, 'fonts', file))
    }

    const manifest = { version, modules: {} }
    for (const m of KIT_MODULES) {
      manifest.modules[m.specifier] = {
        file: m.file,
        package: m.package,
        version: m.version,
        sha256: await sha256(join(outDir, m.file)),
      }
    }
    await writeFile(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    await writeFile(stampPath, stamp)
    console.log(`[kit] built ${outDir}`)
  }

  await cp(join(webDir, 'kit', version, 'corvus.css'), join(outDir, 'corvus.css'))
}

async function main() {
  for (const m of KIT_MODULES) {
    const installed = await installedVersion(m.package)
    if (installed !== m.version) {
      throw new Error(
        `kit.ts names ${m.package}@${m.version} for ${m.specifier}, but ${installed} is installed. ` +
          'Install that exact version, or move the kit to a new version.',
      )
    }
  }

  for (const version of KIT_VERSIONS) await buildVersion(version)
}

await main()
