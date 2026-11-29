import { describe, expect, it } from 'vitest'
import {
  clampSplit,
  DEFAULT_SECTIONS,
  parseSections,
  parseSplit,
  SPLIT_DEFAULT,
  toggleSection,
  visibleSections,
} from './railSections.logic.ts'

describe('rail sections', () => {
  it('open independently on a wide screen', () => {
    const closed = toggleSection(DEFAULT_SECTIONS, 'chats', false)
    expect(closed).toEqual({ sources: true, chats: false, last: 'sources' })
    const reopened = toggleSection(closed, 'chats', false)
    expect(reopened).toEqual({ sources: true, chats: true, last: 'chats' })
    expect(toggleSection(reopened, 'sources', false)).toEqual({
      sources: false,
      chats: true,
      last: 'chats',
    })
  })

  it('show one at a time in exclusive mode, the last one opened', () => {
    expect(visibleSections(DEFAULT_SECTIONS, true)).toEqual({ sources: true, chats: false })
    const chats = toggleSection(DEFAULT_SECTIONS, 'chats', true)
    expect(chats).toEqual({ sources: false, chats: true, last: 'chats' })
    // Closing the visible one leaves both closed.
    expect(toggleSection(chats, 'chats', true)).toEqual({
      sources: false,
      chats: false,
      last: 'chats',
    })
  })

  it('parses stored state defensively', () => {
    expect(parseSections(null)).toEqual(DEFAULT_SECTIONS)
    expect(parseSections('junk')).toEqual(DEFAULT_SECTIONS)
    expect(parseSections('{"sources":1}')).toEqual(DEFAULT_SECTIONS)
    expect(parseSections('{"sources":false,"chats":true,"last":"chats"}')).toEqual({
      sources: false,
      chats: true,
      last: 'chats',
    })
  })
})

describe('split', () => {
  it('keeps both sections usable', () => {
    expect(clampSplit(0.5, 800)).toBe(0.5)
    expect(clampSplit(0.01, 800)).toBeCloseTo(112 / 800)
    expect(clampSplit(0.99, 800)).toBeCloseTo(1 - 112 / 800)
    expect(clampSplit(0.9, 200)).toBe(0.5)
    expect(clampSplit(Number.NaN, 800)).toBe(SPLIT_DEFAULT)
  })

  it('parses the stored split', () => {
    expect(parseSplit(null)).toBe(SPLIT_DEFAULT)
    expect(parseSplit('0.3')).toBe(0.3)
    expect(parseSplit('2')).toBe(SPLIT_DEFAULT)
    expect(parseSplit('x')).toBe(SPLIT_DEFAULT)
  })
})
