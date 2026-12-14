import { describe, expect, it } from 'vitest'
import {
  expandBareRanges,
  isDirRef,
  pathWithFolder,
  refBase,
  refPath,
  shortRefLabel,
  splitRefs,
} from './refs.ts'

describe('splitRefs', () => {
  const sources = ['sysprog', 'notes']

  it('parses a ref in plain text with a line range', () => {
    const result = splitRefs(
      'See sysprog:exercises/chapter05/last-buffered/main.c#L302-349 for details',
      sources,
    )
    expect(result).toEqual([
      'See ',
      {
        ref: 'sysprog:exercises/chapter05/last-buffered/main.c#L302-349',
        sourceId: 'sysprog',
        path: 'exercises/chapter05/last-buffered/main.c',
        range: { start: 302, end: 349 },
      },
      ' for details',
    ])
  })

  it('parses a book block ref', () => {
    expect(splitRefs('see sysprog:ch06/01-disks.md#b5d20aa.', sources)).toEqual([
      'see ',
      {
        ref: 'sysprog:ch06/01-disks.md#b5d20aa',
        sourceId: 'sysprog',
        path: 'ch06/01-disks.md',
        range: null,
        block: 'b5d20aa',
      },
      '.',
    ])
  })

  it('handles backticked refs and preserves surrounding backticks in raw text', () => {
    const result = splitRefs('Inspect `sysprog:main.c#L10` next.', sources)
    expect(result).toEqual([
      'Inspect `',
      {
        ref: 'sysprog:main.c#L10',
        sourceId: 'sysprog',
        path: 'main.c',
        range: { start: 10, end: 10 },
      },
      '` next.',
    ])
  })

  it('supports GitHub-style #L1-L9 ranges and canonicalizes ref', () => {
    const result = splitRefs('Look at sysprog:src/buf.c#L1-L9', sources)
    expect(result).toEqual([
      'Look at ',
      {
        ref: 'sysprog:src/buf.c#L1-9',
        sourceId: 'sysprog',
        path: 'src/buf.c',
        range: { start: 1, end: 9 },
      },
    ])
  })

  it('trims trailing punctuation and excludes surrounding parens/brackets', () => {
    const result = splitRefs(
      '(see sysprog:README.md, notes:ch05/io.md#L12-20; and sysprog:Makefile.)',
      sources,
    )
    expect(result).toEqual([
      '(see ',
      {
        ref: 'sysprog:README.md',
        sourceId: 'sysprog',
        path: 'README.md',
        range: null,
      },
      ', ',
      {
        ref: 'notes:ch05/io.md#L12-20',
        sourceId: 'notes',
        path: 'ch05/io.md',
        range: { start: 12, end: 20 },
      },
      '; and ',
      {
        ref: 'sysprog:Makefile',
        sourceId: 'sysprog',
        path: 'Makefile',
        range: null,
      },
      '.)',
    ])
  })

  it('ignores unknown source ids and embedded prefixes', () => {
    const result = splitRefs(
      'Check unknown:main.c, https://example.com, my-sysprog:main.c, and sysprog:ok.c',
      sources,
    )
    expect(result).toEqual([
      'Check unknown:main.c, https://example.com, my-sysprog:main.c, and ',
      {
        ref: 'sysprog:ok.c',
        sourceId: 'sysprog',
        path: 'ok.c',
        range: null,
      },
    ])
  })

  it('matches multiple refs on the same line', () => {
    const result = splitRefs('Compare sysprog:a.c#L1-5 vs sysprog:b.c#L6-10!', sources)
    expect(result).toEqual([
      'Compare ',
      {
        ref: 'sysprog:a.c#L1-5',
        sourceId: 'sysprog',
        path: 'a.c',
        range: { start: 1, end: 5 },
      },
      ' vs ',
      {
        ref: 'sysprog:b.c#L6-10',
        sourceId: 'sysprog',
        path: 'b.c',
        range: { start: 6, end: 10 },
      },
      '!',
    ])
  })

  it('ignores invalid line ranges and empty or unsafe paths', () => {
    const result = splitRefs(
      'Bad sysprog:a.c#L20-10 and sysprog:a.c#L0 and sysprog://host and sysprog:../secret',
      sources,
    )
    expect(result).toEqual([
      'Bad sysprog:a.c#L20-10 and sysprog:a.c#L0 and sysprog://host and sysprog:../secret',
    ])
  })

  it('prefers longer source id when one is a prefix of another', () => {
    const result = splitRefs('sysprog-extra:main.c and sysprog:main.c', [
      'sysprog',
      'sysprog-extra',
    ])
    expect(result).toEqual([
      {
        ref: 'sysprog-extra:main.c',
        sourceId: 'sysprog-extra',
        path: 'main.c',
        range: null,
      },
      ' and ',
      {
        ref: 'sysprog:main.c',
        sourceId: 'sysprog',
        path: 'main.c',
        range: null,
      },
    ])
  })
})

describe('shortRefLabel', () => {
  it('keeps the file name and range', () => {
    expect(shortRefLabel('sysprog:exercises/chapter05/main.c#L253-268')).toBe('main.c:253-268')
    expect(shortRefLabel('sysprog:a/main.c#L253-L268')).toBe('main.c:253-268')
  })

  it('handles single lines and whole files', () => {
    expect(shortRefLabel('notes:a/b.md#L4')).toBe('b.md:4')
    expect(shortRefLabel('notes:a/b.md#L4-4')).toBe('b.md:4')
    expect(shortRefLabel('notes:a/b.md')).toBe('b.md')
  })
})

describe('expandBareRanges', () => {
  const sources = ['sysprog']

  it('expands a bare range to the last full ref before it', () => {
    expect(
      expandBareRanges(
        'Defined at `sysprog:src/Callout.astro#L21`, again at `#L43` and #L27-47.',
        sources,
      ),
    ).toBe(
      'Defined at `sysprog:src/Callout.astro#L21`, again at `sysprog:src/Callout.astro#L43` and sysprog:src/Callout.astro#L27-47.',
    )
  })

  it('follows the latest ref across lines', () => {
    expect(expandBareRanges('sysprog:a.c#L1\n\nsysprog:b.c then (#L5-9)', sources)).toBe(
      'sysprog:a.c#L1\n\nsysprog:b.c then (sysprog:b.c#L5-9)',
    )
  })

  it('leaves bare ranges with no ref before them, in code fences, or inside words', () => {
    expect(expandBareRanges('See #L4 first. sysprog:a.c', sources)).toBe(
      'See #L4 first. sysprog:a.c',
    )
    expect(expandBareRanges('sysprog:a.c\n```\nx #L4\n```\n', sources)).toBe(
      'sysprog:a.c\n```\nx #L4\n```\n',
    )
    expect(expandBareRanges('sysprog:a.c and https://x.dev/f#L4 or #L9-2', sources)).toBe(
      'sysprog:a.c and https://x.dev/f#L4 or #L9-2',
    )
  })
})

describe('expandBareRanges with book blocks', () => {
  const sources = ['book']

  it('expands a bare block to the last book ref before it', () => {
    expect(
      expandBareRanges(
        'Start at book:ch06/09-statx.md#bb416e2, then `#b4cbbea` and #ba4ae5c.',
        sources,
      ),
    ).toBe(
      'Start at book:ch06/09-statx.md#bb416e2, then `book:ch06/09-statx.md#b4cbbea` and book:ch06/09-statx.md#ba4ae5c.',
    )
    expect(expandBareRanges('In book:ch06/09-statx.md the key one is #b4cbbea.', sources)).toBe(
      'In book:ch06/09-statx.md the key one is book:ch06/09-statx.md#b4cbbea.',
    )
  })

  it('leaves a bare block with no book ref before it', () => {
    expect(expandBareRanges('In view at #b4cbbea.', sources)).toBe('In view at #b4cbbea.')
    expect(expandBareRanges('book:src/main.c#L4 then #b4cbbea', sources)).toBe(
      'book:src/main.c#L4 then #b4cbbea',
    )
  })
})

describe('pathWithFolder', () => {
  it('keeps the file name and its folder', () => {
    expect(pathWithFolder('exercises/chapter06/README.md')).toBe('chapter06/README.md')
    expect(pathWithFolder('README.md')).toBe('README.md')
  })
})

describe('refBase and refPath', () => {
  it('drops only a fragment after the last #', () => {
    expect(refBase('s:a/b.md#L3-5')).toBe('s:a/b.md')
    expect(refBase('s:a/b.md#b7f3a2c')).toBe('s:a/b.md')
    expect(refBase('s:dir/file #1.md')).toBe('s:dir/file #1.md')
    expect(refBase('s:dir/file #1.md#L2')).toBe('s:dir/file #1.md')
    expect(refPath('s:dir/file #1.md#L2')).toBe('dir/file #1.md')
    expect(refPath('s:')).toBe('')
  })
})

describe('isDirRef', () => {
  it('treats a bare source, a source root and a path ending in a slash as folders', () => {
    expect(isDirRef('docs')).toBe(true)
    expect(isDirRef('docs:')).toBe(true)
    expect(isDirRef('docs:guide/')).toBe(true)
    expect(isDirRef('docs:guide/#L3')).toBe(true)
  })

  it('treats a path to a file, with or without a range, as a file', () => {
    expect(isDirRef('docs:guide/intro.md')).toBe(false)
    expect(isDirRef('docs:guide/intro.md#L3-9')).toBe(false)
    expect(isDirRef('docs:notes #1.md')).toBe(false)
  })
})
