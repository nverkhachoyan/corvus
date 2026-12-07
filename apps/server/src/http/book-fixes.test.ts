import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createFakeProvider } from '@corvus/provider-testing/fake'
import type { BookFlagDto } from '@corvus/shared/books'
import type { FileDto } from '@corvus/shared/sources'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { addBook } from '../books/add.ts'
import { buildBook } from '../books/build.ts'
import { saveEdits } from '../books/flags.ts'
import { addSource } from '../registry.ts'
import { writeBook } from '../sources/books.ts'
import { createTestApp } from './app.fixtures.ts'

describe('HTTP book fixes, flags, and splits routes', () => {
  it('lists the flags of a book, serves their page images, accepts one and fixes a block', async () => {
    const dataDir = await tempDir('corvus-flags-')
    const booksDir = join(dataDir, 'books')
    const folder = join(dataDir, 'job')
    await mkdir(join(folder, 'chapters'), { recursive: true })
    await mkdir(join(folder, 'flags'))
    const text = '# Chapter 6: Files\n\nIntro.\n\n## Disks\n\nPlat-ters.\n\nMore.\n'
    await writeFile(join(folder, 'chapters', '06-files.md'), text)
    await writeFile(join(folder, 'flags', 'page-003.png'), Buffer.from([0x89, 0x50]))
    const flag = (id: string, line: number) => ({
      id,
      chapter: '06',
      page: 3,
      pdf_page: 3,
      kind: 'hyphen',
      reason: `r${id}`,
      block: '',
      line,
      image: 'flags/page-003.png',
    })
    await writeFile(
      join(folder, 'flags.json'),
      JSON.stringify({ version: 1, flags: [flag('1', 6), flag('2', 8)] }),
    )
    const { db, app } = createTestApp({ booksDir })
    await addBook(db, {
      id: 'pdf-book',
      notebookId: 'default',
      folder,
      chapter: '06',
      title: 'T',
      author: 'A',
      booksDir,
    })
    const base = '/api/notebooks/default/books/pdf-book'

    const list = async () =>
      (await (await app.request(`${base}/flags?chapter=ch06`)).json()) as BookFlagDto[]
    const flags = await list()
    expect(flags.map((f) => [f.reason, f.file, f.status, f.stale, f.image])).toEqual([
      ['r1', 'ch06/01-disks.md', 'open', false, 'flags/ch06/page-003.png'],
      ['r2', 'ch06/01-disks.md', 'open', false, 'flags/ch06/page-003.png'],
    ])
    const image = await app.request(`${base}/flags/ch06/page-003.png`)
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')

    const post = (path: string, body: unknown) =>
      app.request(`${base}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    expect((await post(`flags/${flags[1]?.id}`, { status: 'accepted' })).status).toBe(200)
    expect((await post(`flags/${flags[1]?.id}`, { status: 'fixed' })).status).toBe(400)
    expect((await post('flags/fnope', { status: 'accepted' })).status).toBe(404)

    const fixed = await post(`blocks/${flags[0]?.block}/fix`, { text: 'Platters.' })
    expect(fixed.status).toBe(200)
    expect(await fixed.json()).toEqual({ blockIds: [flags[0]?.block] })
    expect((await list()).map((f) => [f.reason, f.status])).toEqual([
      ['r1', 'fixed'],
      ['r2', 'accepted'],
    ])
    const section = await app.request(
      `/api/files?ref=${encodeURIComponent('pdf-book:ch06/01-disks.md')}`,
    )
    expect(((await section.json()) as FileDto).text).toContain('Platters.')
    expect((await post(`blocks/${flags[0]?.block}/fix`, { text: '  ' })).status).toBe(400)

    expect(flags[0]?.agentEdit).toBeNull()
    saveEdits(db, 'pdf-book', [
      {
        chapter: 'ch06',
        pdfPage: 3,
        provider: 'claude-code',
        model: 'sonnet',
        status: 'accepted',
        reason: null,
        oldText: 'a',
        newText: 'b',
        at: '2026-12-01T00:00:00.000Z',
      },
    ])
    expect((await list())[0]?.agentEdit).toEqual({ model: 'sonnet', oldText: 'a', newText: 'b' })
    const ask = await post(`blocks/${flags[0]?.block}/ask`, {})
    expect(ask.status).toBe(400)
    expect(await ask.json()).toEqual({ error: 'No provider that takes page images is available' })
    expect((await post(`blocks/${flags[0]?.block}/ask`, { provider: 'codex' })).status).toBe(400)
    db.close()
  })

  it('proposes and applies agent-chosen section splits for a chapter without ## headings', async () => {
    const booksDir = join(await tempDir('corvus-split-http-'), 'books')
    const text = [
      '# Chapter I',
      '',
      'Opening paragraph one.',
      '',
      'Opening paragraph two.',
      '',
      'Second scene begins here.',
      '',
      'Closing paragraph.',
      '',
    ].join('\n')
    const built = buildBook({
      chapter: '01',
      transcription: {
        chapterFile: '01-chapter-i.md',
        text,
        bytes: Buffer.from(text),
        figures: [],
      },
      title: 'Novel',
      author: 'Author',
      origin: { kind: 'transcription', folder: null },
    })
    expect(built.errors).toEqual([])
    const bookRoot = await writeBook(booksDir, 'novel', built.files)
    const body = built.split.sections[0]?.blocks ?? []
    expect(body).toHaveLength(4)

    const fakeProvider = createFakeProvider({
      models: [],
      detect: { available: true, detail: '' },
      async complete() {
        return {
          text: `<splits>${JSON.stringify([
            { block: body[0]?.id, title: 'Opening' },
            { block: body[2]?.id, title: 'Second scene' },
          ])}</splits>`,
          model: 'fake-1',
          costUsd: 0.01,
        }
      },
    })

    const { db, app } = createTestApp({ booksDir, providers: [fakeProvider] })
    await addSource(db, { notebookId: 'default', id: 'novel', kind: 'book', rootPath: bookRoot })

    const proposeRes = await app.request(
      '/api/notebooks/default/books/novel/chapters/ch01/splits/propose',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'fake' }),
      },
    )
    expect(proposeRes.status).toBe(200)
    const proposal = (await proposeRes.json()) as {
      splits: { block: string; title: string }[]
      model: string | null
      costUsd: number | null
    }
    expect(proposal).toEqual({
      splits: [
        { block: body[0]?.id, title: 'Opening' },
        { block: body[2]?.id, title: 'Second scene' },
      ],
      model: 'fake-1',
      costUsd: 0.01,
    })

    const applyRes = await app.request('/api/notebooks/default/books/novel/chapters/ch01/splits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ splits: proposal.splits }),
    })
    expect(applyRes.status).toBe(200)
    const applied = (await applyRes.json()) as {
      chapter: string
      sections: { file: string; title: string; generated?: boolean }[]
    }
    expect(applied.chapter).toBe('ch01')
    expect(applied.sections.map((s) => [s.file, s.title, s.generated])).toEqual([
      ['ch01/01-opening.md', 'Opening', true],
      ['ch01/02-second-scene.md', 'Second scene', true],
    ])

    const bookRes = await app.request('/api/notebooks/default/books/novel')
    expect(bookRes.status).toBe(200)
    const bookDto = (await bookRes.json()) as {
      chapters: { sections: { file: string; title: string; generated?: boolean }[] }[]
    }
    expect(bookDto.chapters[0]?.sections.map((s) => [s.file, s.title, s.generated])).toEqual([
      ['ch01/01-opening.md', 'Opening', true],
      ['ch01/02-second-scene.md', 'Second scene', true],
    ])
    db.close()
  })
})
