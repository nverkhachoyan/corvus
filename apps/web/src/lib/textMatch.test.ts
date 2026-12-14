import { describe, expect, it } from 'vitest'
import { foldText, includesFolded } from './textMatch.ts'

describe('foldText', () => {
  it('drops accents and case, composed or decomposed', () => {
    expect(foldText('Café RÉSUMÉ naïve')).toBe('cafe resume naive')
    expect(foldText('Café')).toBe('cafe')
  })

  it('splits ligatures and keeps vowel signs of other scripts', () => {
    expect(foldText('ﬁnance')).toBe('finance')
    expect(foldText('हिंदी')).toBe('हिंदी'.normalize('NFKD'))
  })
})

describe('includesFolded', () => {
  it('matches either way round', () => {
    expect(includesFolded('Le café', 'cafe')).toBe(true)
    expect(includesFolded('Le cafe', 'CAFÉ')).toBe(true)
    expect(includesFolded('Le café', 'tea')).toBe(false)
  })
})
