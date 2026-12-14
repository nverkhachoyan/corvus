import { existsSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { afterEach, describe, expect, it } from 'vitest'
import { parseBookMeta } from '../books/meta.ts'
import { createNotebook } from '../notebooks/notebooks.ts'
import { getSource } from '../registry.ts'
import { openMemoryDb } from '../store/db.ts'
import type { Fetcher } from './site-fetch.ts'
import { addWebsiteBook, checkSiteUrl, crawlTargets, importSite, parsePage } from './website.ts'

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

const NOW = new Date('2026-12-04T10:00:00Z')

/** A pandoc-style single-page book: title block, TOC, two chapters, endnotes. */
const PANDOC_BOOK = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Guide to C</title><style>p{}</style></head>
<body>
<header id="title-block-header">
<h1 class="title">Guide to C</h1>
<p class="author">Ann Author</p>
</header>
<nav id="TOC" role="doc-toc"><ul><li><a href="#hello">Hello</a></li></ul></nav>
<h1 data-number="1" id="hello"><span class="header-section-number">1</span> Hello, World!</h1>
<p>Intro to <a href="https://en.wikipedia.org/wiki/C">C</a><a href="#fn1" class="footnote-ref" id="fnref1" role="doc-noteref"><sup>1</sup></a>.</p>
<h2 data-number="1.1" id="what_now"><span class="header-section-number">1.1</span> What Now</h2>
<p>Read on<a href="#fn2" class="footnote-ref" id="fnref2" role="doc-noteref"><sup>2</sup></a>, and see <a href="#ptr-equiv">equivalence</a>.</p>
<div class="sourceCode" id="cb1"><pre class="sourceCode numberSource c numberLines"><code class="sourceCode c"><span id="cb1-1"><a href="#cb1-1" aria-label="1"></a><span class="dt">int</span> main<span class="op">(</span><span class="dt">void</span><span class="op">)</span></span>
<span id="cb1-2"><a href="#cb1-2" aria-label="2"></a><span class="op">{}</span></span></code></pre></div>
<p>Math: <span class="math inline">\\(8\\)</span> and <span class="math inline">\\(\\frac{1}{2}\\)</span>.</p>
<h1 data-number="2" id="pointers"><span class="header-section-number">2</span> Pointers</h1>
<p>Pointers are addresses.</p>
<h2 data-number="2.1" id="ptr-equiv"><span class="header-section-number">2.1</span> Equivalence</h2>
<p>Arrays and pointers. Back to <a href="#hello">Hello</a>.</p>
<table><thead><tr><th>Type</th><th>Size</th></tr></thead><tbody><tr><td><code>int</code></td><td>4</td></tr></tbody></table>
<p><img src="img/box.png" alt="A box"></p>
<section id="footnotes" class="footnotes footnotes-end-of-document" role="doc-endnotes">
<hr><ol>
<li id="fn1"><p>https://en.wikipedia.org/wiki/C<a href="#fnref1" class="footnote-back" role="doc-backlink">↩︎</a></p></li>
<li id="fn2"><p>A <em>real</em> note.<a href="#fnref2" class="footnote-back" role="doc-backlink">↩︎</a></p></li>
</ol></section>
<script>alert(1)</script>
</body></html>`

function fakeFetcher(pages: Record<string, { type: string; body: string | Uint8Array }>): {
  fetcher: Fetcher
  fetched: string[]
} {
  const fetched: string[] = []
  const fetcher: Fetcher = async (url) => {
    fetched.push(url)
    const page = pages[url]
    if (!page) throw new Error(`${url}: 404 Not Found`)
    const body = typeof page.body === 'string' ? new TextEncoder().encode(page.body) : page.body
    return { url, contentType: page.type, body }
  }
  return { fetcher, fetched }
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

describe('checkSiteUrl', () => {
  it('takes http(s) URLs and drops the fragment', () => {
    expect(checkSiteUrl(' https://beej.us/guide/bgc/html/#foo ')).toEqual({
      ok: true,
      url: 'https://beej.us/guide/bgc/html/',
    })
    expect(checkSiteUrl('file:///etc/passwd').ok).toBe(false)
    expect(checkSiteUrl('beej.us').ok).toBe(false)
  })
})

describe('importSite: one long page', () => {
  it('splits a pandoc book at its h1s into clean Markdown chapters', async () => {
    const { fetcher } = fakeFetcher({
      'https://ex.com/guide/': { type: 'text/html; charset=utf-8', body: PANDOC_BOOK },
      'https://ex.com/guide/img/box.png': { type: 'image/png', body: PNG },
    })
    const site = await importSite('https://ex.com/guide/', { fetcher, now: NOW })
    expect(site.title).toBe('Guide to C')
    expect(site.author).toBe('Ann Author')
    expect(site.warnings).toEqual([])
    expect(site.chapters.map((c) => [c.number, c.title, c.file])).toEqual([
      ['01', 'Hello, World!', '01-hello-world.md'],
      ['02', 'Pointers', '02-pointers.md'],
    ])

    const [hello, pointers] = site.chapters.map((c) => c.text)
    expect(hello).toBe(
      `${[
        '<a id="hello"></a>',
        '# Hello, World!',
        '> Imported from <https://ex.com/guide/> on 2026-12-04.',
        // The footnote that only repeats the link's URL is gone.
        'Intro to [C](https://en.wikipedia.org/wiki/C).',
        '<a id="what_now"></a>',
        '## What Now',
        'Read on[^fn2], and see [equivalence](#ptr-equiv).',
        '[^fn2]: A *real* note.',
        '```c\nint main(void)\n{}\n```',
        'Math: 8 and `\\frac{1}{2}`.',
      ].join('\n\n')}\n`,
    )
    expect(pointers).toContain('<a id="ptr-equiv"></a>\n\n## Equivalence')
    expect(pointers).toContain('Back to [Hello](#hello).')
    expect(pointers).toContain('| Type  | Size |')
    expect(pointers).toContain('![A box](../assets/ch02/figure-001.png)')
    expect(site.chapters[1]?.figures).toEqual([{ name: 'figure-001.png', data: PNG }])
    // No navigation, scripts, styles or section numbers made it in.
    for (const text of [hello, pointers]) {
      expect(text).not.toMatch(/alert|p\{\}|header-section|Guide to C/)
    }
  })

  it('keeps an image it could not fetch as a link to the web, with a warning', async () => {
    const { fetcher } = fakeFetcher({
      'https://ex.com/guide/': { type: 'text/html', body: PANDOC_BOOK },
    })
    const site = await importSite('https://ex.com/guide/', { fetcher, now: NOW })
    expect(site.chapters[1]?.text).toContain('![A box](https://ex.com/guide/img/box.png)')
    expect(site.warnings).toEqual([
      'Image https://ex.com/guide/img/box.png: https://ex.com/guide/img/box.png: 404 Not Found',
    ])
  })

  it('makes a page with one heading a single chapter', async () => {
    const { fetcher } = fakeFetcher({
      'https://ex.com/post': {
        type: 'text/html',
        body: '<html><head><title>Blog</title></head><body><nav><a href="/">Home</a></nav><main><h1>A Post</h1><p>Text.</p><h2>Part</h2><p>More.</p></main><footer>(c)</footer></body></html>',
      },
    })
    const site = await importSite('https://ex.com/post', { fetcher, now: NOW })
    expect(site.chapters).toHaveLength(1)
    expect(site.chapters[0]?.text).toBe(
      '# A Post\n\n> Imported from <https://ex.com/post> on 2026-12-04.\n\nText.\n\n## Part\n\nMore.\n',
    )
  })

  it('refuses what is not an HTML page', async () => {
    const { fetcher } = fakeFetcher({
      'https://ex.com/a.pdf': { type: 'application/pdf', body: '%PDF' },
    })
    await expect(importSite('https://ex.com/a.pdf', { fetcher })).rejects.toThrow(
      "https://ex.com/a.pdf isn't an HTML page",
    )
  })
})

describe('importSite: a contents page', () => {
  const nav = (prev: string, next: string) =>
    `<div style="text-align:center"><span><a href="${prev}" rel="prev">Prev</a> | </span><a href="index.html">Contents</a><span> | <a href="${next}" rel="next">Next</a></span></div><hr>`
  const pages = {
    'https://ex.com/book/': {
      type: 'text/html',
      body: `<body>${nav('', 'one.html')}<header id="title-block-header"><h1 class="title">Split Book</h1></header>
<nav id="TOC"><ul><li><a href="one.html#one">One</a></li><li><a href="two.html#two">Two</a></li></ul></nav>
<p><a href="https://elsewhere.org/">Elsewhere</a> <a href="../other/">Other</a> <a href="style.css">css</a></p></body>`,
    },
    'https://ex.com/book/one.html': {
      type: 'text/html',
      body: `<body>${nav('index.html', 'two.html')}<h1 id="one">One</h1><p>See <a href="two.html#deep">deep</a>, a note<a href="two.html#fn1" class="footnote-ref" role="doc-noteref"><sup>1</sup></a>.</p><hr>${nav('index.html', 'two.html')}</body>`,
    },
    'https://ex.com/book/two.html': {
      type: 'text/html',
      body: `<body><h1 id="two">Two</h1><p>Back to <a href="one.html">one</a>.</p><h2 id="deep">Deep</h2><p>Down here.</p>
<section class="footnotes" role="doc-endnotes"><ol><li id="fn1"><p>The note.<a href="one.html#fnref1" role="doc-backlink">↩︎</a></p></li></ol></section></body>`,
    },
  }

  it('lists the pages under its folder, once each, without itself', () => {
    const page = parsePage(pages['https://ex.com/book/'].body, 'https://ex.com/book/')
    expect(crawlTargets(page)).toEqual([
      'https://ex.com/book/one.html',
      'https://ex.com/book/two.html',
    ])
  })

  it('makes each linked page a chapter, with links and notes across pages', async () => {
    const { fetcher, fetched } = fakeFetcher(pages)
    const site = await importSite('https://ex.com/book/', { fetcher, now: NOW })
    expect(fetched.sort()).toEqual([
      'https://ex.com/book/',
      'https://ex.com/book/one.html',
      'https://ex.com/book/two.html',
    ])
    expect(site.title).toBe('Split Book')
    expect(site.chapters.map((c) => c.title)).toEqual(['One', 'Two'])
    const [one, two] = site.chapters.map((c) => c.text)
    expect(one).toBe(
      `${[
        '<a id="one"></a>',
        '# One',
        '> Imported from <https://ex.com/book/one.html> on 2026-12-04.',
        'See [deep](#deep), a note[^fn1].',
        '[^fn1]: The note.',
      ].join('\n\n')}\n`,
    )
    expect(two).toContain('Back to [one](#one).')
    expect(two).toContain('<a id="deep"></a>\n\n## Deep')
    expect(two).not.toContain('The note')
  })
})

describe('addWebsiteBook', () => {
  it('adds the site as an indexed book and cleans up after itself', async () => {
    const root = await tempDir('corvus-website-')
    dirs.push(root)
    const dataDir = join(root, 'data')
    const db = openMemoryDb()
    const notebook = createNotebook(db, { name: 'C' })
    const { fetcher } = fakeFetcher({
      'https://ex.com/guide/': { type: 'text/html', body: PANDOC_BOOK },
      'https://ex.com/guide/img/box.png': { type: 'image/png', body: PNG },
    })
    const booksDir = join(dataDir, 'books')
    const result = await addWebsiteBook(db, {
      id: 'guide',
      notebookId: notebook.id,
      url: 'https://ex.com/guide/',
      dataDir,
      dirs: { uploadsDir: join(dataDir, 'uploads'), booksDir },
      fetcher,
      now: NOW,
    })
    expect(result).toEqual({
      id: 'guide',
      title: 'Guide to C',
      chapters: ['ch01', 'ch02'],
      warnings: [],
    })
    expect(getSource(db, 'guide')?.kind).toBe('book')
    const meta = parseBookMeta(await readFile(join(booksDir, 'guide', 'book.yaml'), 'utf8'))
    expect(meta.origin).toEqual({ kind: 'website', url: 'https://ex.com/guide/' })
    expect(meta.author).toBe('Ann Author')
    // A heading id that isn't a slug (`what_now`) doesn't name the section's file.
    expect(meta.chapters[0]?.sections.map((s) => s.file)).toEqual(['ch01/01-what-now.md'])
    expect(meta.chapters[0]?.anchors).toEqual(['hello'])
    expect(existsSync(join(booksDir, 'guide', 'assets', 'ch02', 'figure-001.png'))).toBe(true)
    expect(await readdir(join(dataDir, 'ingest'))).toEqual([])
    const chunks = db.prepare('SELECT COUNT(*) AS n FROM chunks WHERE source_id = ?').get('guide')
    expect(chunks).toMatchObject({ n: expect.any(Number) })
    expect(Number(chunks?.n)).toBeGreaterThan(0)

    await expect(
      addWebsiteBook(db, {
        id: 'guide',
        notebookId: notebook.id,
        url: 'https://ex.com/guide/',
        dataDir,
        dirs: { uploadsDir: join(dataDir, 'uploads'), booksDir },
        fetcher,
      }),
    ).rejects.toThrow('Source already exists: guide')
  })
})
