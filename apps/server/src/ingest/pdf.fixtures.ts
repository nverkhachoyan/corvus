/** Test fixtures for PDF ingest jobs. */

/**
 * Stands in for the Python extractor. `outline` proposes one chapter over 10 pages; `extract
 * --chapters` writes each chapter with a page marker and a paragraph per page, printing
 * progress on stderr; `render` writes a page image. FAKE_FAIL (`explained` for the extractor's own error line), FAKE_HANG and FAKE_SLOW steer it.
 */
export const FAKE_EXTRACTOR = `
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const [, , cmd, ...rest] = process.argv
if (cmd === 'outline') {
  console.log(JSON.stringify({ pages: 10, outline: false, chapters: [{ number: '01', title: '', first: 1, last: 10 }] }))
} else if (cmd === 'render') {
  const [, out, , page] = rest
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'page-' + page.padStart(3, '0') + '.png'), 'png ' + page)
  console.log('{}')
} else if (cmd === 'extract') {
  const [pdf, out, , list] = rest
  if (process.env.FAKE_FAIL === 'explained') {
    console.error(JSON.stringify({ progress: { phase: 'pages', done: 0, total: 1 } }))
    console.error(JSON.stringify({ error: "Couldn't download the PDF layout model" }))
    process.exit(3)
  }
  if (process.env.FAKE_FAIL) { console.error('Traceback\\nValueError: bad page'); process.exit(1) }
  const go = () => {
    const chapters = JSON.parse(readFileSync(list, 'utf8'))
    const total = chapters.reduce((n, c) => n + c.last - c.first + 1, 0)
    let done = 0
    mkdirSync(join(out, 'chapters'), { recursive: true })
    const summary = []
    for (const c of chapters) {
      let text = '# ' + c.title + '\\n\\n'
      for (let p = c.first; p <= c.last; p++) {
        text += '<a id="book-page-' + p + '"></a>\\n<!-- source: book.pdf | full-pdf-page: ' + p + ' | book-page: ' + p + ' -->\\n\\nText of page ' + p + (process.env.FAKE_SLOW ? ' again' : '') + '.\\n\\n'
        console.error(JSON.stringify({ progress: { phase: 'pages', done: ++done, total } }))
      }
      const file = 'chapters/' + c.number + '-ch.md'
      writeFileSync(join(out, file), text)
      summary.push({ number: c.number, title: c.title, file, blocks: c.last - c.first + 1, figures: 0 })
    }
    writeFileSync(join(out, 'flags.json'), JSON.stringify({ version: 1, flags: [] }))
    console.log(JSON.stringify({ chapters: summary, pages: total, flags: 0, seconds: 0.1 }))
  }
  if (process.env.FAKE_HANG) setTimeout(go, 60000)
  else if (process.env.FAKE_SLOW) setTimeout(go, 300)
  else go()
}
`
