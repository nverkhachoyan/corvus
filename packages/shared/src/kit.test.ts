import { describe, expect, it } from 'vitest'
import {
  isKitSpecifier,
  KIT_MODULES,
  KIT_STYLESHEETS,
  KIT_VERSION,
  KIT_VERSIONS,
  kitBase,
  kitImportMap,
  kitModuleLines,
  MAX_FRAME_HEIGHT,
} from './kit.ts'

describe('kit', () => {
  it('includes the active KIT_VERSION in KIT_VERSIONS', () => {
    expect(KIT_VERSIONS).toContain(KIT_VERSION)
    expect(MAX_FRAME_HEIGHT).toBeGreaterThan(0)
    expect(KIT_STYLESHEETS).toContain('corvus.css')
  })

  it('builds kit base URLs and import maps for default and explicit versions', () => {
    expect(kitBase('https://corvus.local')).toBe(`https://corvus.local/kit/${KIT_VERSION}/`)
    expect(kitBase('https://corvus.local', 'v1')).toBe('https://corvus.local/kit/v1/')

    const map = kitImportMap('https://corvus.local', 'v2')
    expect(map.imports.three).toBe('https://corvus.local/kit/v2/three.js')
    expect(map.imports['three/addons/']).toBe('https://corvus.local/kit/v2/three-addons/')
    expect(Object.keys(map.imports)).toEqual(KIT_MODULES.map((m) => m.specifier))
  })

  it('formats module summary lines for every kit module', () => {
    const lines = kitModuleLines()
    expect(lines).toHaveLength(KIT_MODULES.length)
    expect(lines[0]).toMatch(/^- three \(\d+\.\d+\.\d+\): /)
  })

  it('matches exact and prefix-mapped kit specifiers only', () => {
    expect(isKitSpecifier('three')).toBe(true)
    expect(isKitSpecifier('d3')).toBe(true)
    expect(isKitSpecifier('@observablehq/plot')).toBe(true)
    expect(isKitSpecifier('katex')).toBe(true)
    expect(isKitSpecifier('three/addons/controls/OrbitControls.js')).toBe(true)
    expect(isKitSpecifier('three/examples/jsm/controls/OrbitControls.js')).toBe(false)
    expect(isKitSpecifier('three-extra')).toBe(false)
    expect(isKitSpecifier('react')).toBe(false)
  })
})
