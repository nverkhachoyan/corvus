import {
  normalizeTurnText,
  parseTurnText,
  spokenText,
  toLegacyTurnText,
} from '@corvus/shared/podcast-markup'
import { describe, expect, it } from 'vitest'

describe('podcast-markup', () => {
  it('turns cues in any bracket style into the ones the voice model performs', () => {
    expect(normalizeTurnText('[laughs] Oh no. (sighs) *chuckles* Fine. <Pause> Okay.')).toBe(
      '<laugh> Oh no. <sigh> <chuckle> Fine. <short pause> Okay.',
    )
  })

  it('drops what would be read aloud: unknown directions, closing tags and Markdown', () => {
    expect(normalizeTurnText('[door slams] The `inode` <excitedly>is **tiny**</excitedly>.')).toBe(
      'The inode is tiny.',
    )
    expect(normalizeTurnText('It failed (again) and (again).')).toBe(
      'It failed (again) and (again).',
    )
    expect(normalizeTurnText('[music]')).toBe('')
  })

  it('replaces pause tags at the edges of a turn, where the voice model fumbles them', () => {
    expect(normalizeTurnText('<short pause> Sixteen bytes.')).toBe('...Sixteen bytes.')
    expect(normalizeTurnText('[pause] ...No.')).toBe('...No.')
    expect(normalizeTurnText('Huh. <long pause>')).toBe('Huh.')
    expect(normalizeTurnText('<short pause>')).toBe('')
    expect(normalizeTurnText('And then <short pause> nothing.')).toBe(
      'And then <short pause> nothing.',
    )
  })

  it('keeps balanced asides and removes stray pipes', () => {
    expect(normalizeTurnText('It never gets allocated|oh, wow|so du says eight K.')).toBe(
      'It never gets allocated |oh, wow| so du says eight K.',
    )
    expect(normalizeTurnText('One | two |three| four')).toBe('One two three four')
    expect(normalizeTurnText('One || two')).toBe('One two')
  })

  it('splits a turn into speech, cues and asides', () => {
    const text = 'So <short pause> gone. |no way| Yep.'
    expect(parseTurnText(text)).toEqual([
      { type: 'speech', text: 'So' },
      { type: 'cue', cue: 'short pause', text: '<short pause>' },
      { type: 'speech', text: 'gone.' },
      { type: 'aside', text: 'no way' },
      { type: 'speech', text: 'Yep.' },
    ])
    expect(spokenText(text)).toBe('So gone. no way Yep.')
    expect(toLegacyTurnText(text)).toBe('So [short pause] gone. Yep.')
  })

  it('leaves text that only looks like markup alone', () => {
    expect(parseTurnText('A vector<int> of them')).toEqual([
      { type: 'speech', text: 'A vector<int> of them' },
    ])
  })
})
