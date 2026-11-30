import { describe, expect, it } from 'vitest'
import { codeSpans } from './inlineCode.logic.ts'

describe('codeSpans', () => {
  it('splits backticked spans from the text around them', () => {
    expect(codeSpans('Call `lstat()` on `path`.')).toEqual([
      { text: 'Call ', code: false, start: 0 },
      { text: 'lstat()', code: true, start: 5 },
      { text: ' on ', code: false, start: 14 },
      { text: 'path', code: true, start: 18 },
      { text: '.', code: false, start: 24 },
    ])
  })

  it('leaves text without backticks, or with one stray backtick, as one plain span', () => {
    expect(codeSpans('plain')).toEqual([{ text: 'plain', code: false, start: 0 }])
    expect(codeSpans('a ` b')).toEqual([{ text: 'a ` b', code: false, start: 0 }])
  })
})
