import { describe, expect, it } from 'vitest'
import { CHAPTER } from './books.fixtures.ts'
import { buildBook } from './build.ts'

describe('buildBook', () => {
  it('refuses a figure that the book does not have', async () => {
    const built = buildBook({
      chapter: '06',
      transcription: {
        chapterFile: '06-filesystems.md',
        text: CHAPTER,
        bytes: Buffer.from(CHAPTER),
        figures: [],
      },
      title: 'Book',
      author: 'Author',
      origin: { kind: 'transcription', folder: null },
    })
    expect(built.errors).toEqual([
      "ch06/01-disks.md: figure ../assets/ch06/figure-6-1.png isn't in the book",
    ])
  })

  it('refuses a transcription whose own lines look like markers', () => {
    const text = `${CHAPTER}<!-- b:abcdef -->\n`
    const built = buildBook({
      chapter: '06',
      transcription: { chapterFile: 'x.md', text, bytes: Buffer.from(text), figures: [] },
      title: 'Book',
      author: 'Author',
      origin: { kind: 'transcription', folder: null },
    })
    expect(built.errors).toContain("The reading copy doesn't join back to x.md byte for byte")
  })
})
