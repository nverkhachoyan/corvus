import { describe, expect, it } from 'vitest'
import { commitUrl, describeBuild, parseWebBuild } from './build.ts'

const HASH = 'bd495410c2a1e7f3b6d8e9a0f1c2d3e4f5a6b7c8'

describe('describeBuild', () => {
  it('names the short commit, its day and local changes', () => {
    expect(
      describeBuild('0.1.0', { hash: HASH, date: '2026-12-14T13:38:02-08:00', dirty: false }),
    ).toBe('0.1.0 (bd49541 2026-12-14)')
    expect(describeBuild('0.1.0', { hash: HASH, date: null, dirty: true })).toBe(
      '0.1.0 (bd49541, local changes)',
    )
    expect(describeBuild('0.1.0', null)).toBe('0.1.0 (commit unknown)')
  })
})

describe('parseWebBuild', () => {
  it('keeps a well-formed stamp and drops a commit that is not a hash', () => {
    expect(
      parseWebBuild({ commit: { hash: HASH, date: 'd', dirty: false }, builtAt: 'b' }),
    ).toEqual({
      commit: { hash: HASH, date: 'd', dirty: false },
      builtAt: 'b',
    })
    expect(parseWebBuild({ commit: { hash: 'main' }, builtAt: 'b' })).toEqual({
      commit: null,
      builtAt: 'b',
    })
    expect(parseWebBuild(undefined)).toBeNull()
  })

  it('links a commit on GitHub', () => {
    expect(commitUrl(HASH)).toBe(`https://github.com/nverkhachoyan/corvus/commit/${HASH}`)
  })
})
