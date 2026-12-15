import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, Fragment, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { type BookOptions, Markdown } from './Markdown.tsx'
import { parseMarkdown, renderMarkdown } from './markdownRender.ts'

vi.mock('../features/files/RefChip.tsx', () => ({
  RefChip: (props: { refString: string; label?: string; active?: boolean }) =>
    createElement(
      'ref-chip',
      { 'data-ref': props.refString, 'data-active': props.active ? 'yes' : 'no' },
      props.label,
    ),
}))

const SOURCES = ['notes', 'book1']
const noop = (): void => {}

function html(element: ReactElement): string {
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client: new QueryClient() }, element),
  )
}

function chat(content: string, sourceIds: readonly string[] = SOURCES): string {
  return html(
    createElement(Markdown, {
      content,
      sourceIds,
      activeRef: 'notes:a.md#L1-2',
      onSelectRef: noop,
      resolveLinkRef: (href: string) => (href.startsWith('./') ? `notes:${href.slice(2)}` : null),
    }),
  )
}

function book(content: string, options: Partial<BookOptions> = {}): string {
  const bookOptions: BookOptions = {
    skipBlock: null,
    resolveImage: (src) => (src.startsWith('images/') ? `/api/books/book1/${src}` : null),
    onAnchorLink: () => false,
    asideBlocks: new Set(),
    renderAsides: (block: string): ReactNode =>
      createElement('aside', { className: 'asides' }, `asides for ${block}`),
    ...options,
  }
  return html(
    createElement(Markdown, {
      content,
      sourceIds: SOURCES,
      activeRef: null,
      onSelectRef: noop,
      book: bookOptions,
    }),
  )
}

const CHAT: Record<string, string> = {
  inline: [
    '# One',
    '## Two',
    '### Three',
    '#### Four',
    '##### Five',
    '###### Six *with* `code`',
    '',
    'Plain *em* _em_ **strong** __strong__ ***both*** ~~gone~~ ~one~ `code` ``a ` b`` end.',
    'Soft break   ',
    'two spaces above, then  ',
    'a hard break, a backslash\\',
    'break,    and spaces    inside.',
    '\tTabbed line after.',
    '',
    'Entities &amp; &copy; &#35; \\*escaped\\* and 😀 ünïcödé.',
  ].join('\n'),
  lists: [
    '- tight one',
    '- tight **two**',
    '  - nested a',
    '  - nested b',
    '- tight three',
    '',
    'Then loose:',
    '',
    '1. first',
    '',
    '2. second',
    '',
    '   more for second',
    '',
    '3. third',
    '',
    'Start elsewhere:',
    '',
    '3) three',
    '4) four',
    '',
    '* item with code:',
    '',
    '  ```js',
    '  const x = 1',
    '  ```',
    '* after',
    '',
    '+ ',
    '+ empty above',
  ].join('\n'),
  tasks: [
    '- [ ] todo',
    '- [x] done *well*',
    '- [X] also done',
    '- plain item',
    '',
    'Loose tasks:',
    '',
    '- [ ] one',
    '',
    '- [x] two',
    '',
    '1. [x] ordered task',
    '- [ ]',
  ].join('\n'),
  code: [
    '```ts title="a.ts" {1}',
    'const a: number = 1',
    'console.log(a)',
    '```',
    '',
    '```',
    'no language',
    '```',
    '',
    '~~~python',
    'print("tilde")',
    '~~~',
    '',
    '```',
    '```',
    '',
    '    indented code',
    '    second line',
    '',
    'Inline `code with',
    'newline` here.',
    '',
    '```js',
    'line 1',
    'line 2',
    'line 3',
    'line 4',
    'line 5',
    'line 6',
    '```',
  ].join('\n'),
  quotes: [
    '> Quoted **text**',
    '> - a',
    '> - b',
    '>',
    '> > nested quote',
    '',
    '---',
    '***',
    '',
    'After rules.',
  ].join('\n'),
  tables: [
    '| Left | Center | Right | None |',
    '| :--- | :----: | ----: | ---- |',
    '| a | **b** | `c` | d \\| pipe |',
    '| only one |',
    '| 1 | 2 | 3 | 4 | 5 extra |',
    '',
    '| Head |',
    '| --- |',
  ].join('\n'),
  links: [
    'Inline [link](https://example.com "Title") and [bare](https://example.com/a?b=c#d).',
    'Autolinks <https://auto.example> <mail@example.com> www.example.com and https://gfm.example/path.',
    'Bad [js](javascript:alert(1)) [data](data:text/html,hi) [vb](VBScript:x) ok [mailto](mailto:a@b.c).',
    'Relative [doc](./docs/a.md), [up](../b.md), [anchor](#some-heading), [query](?x=1:2).',
    'Images ![alt text](https://example.com/i.png "Pic") ![](rel/img.png) ![bad](javascript:x).',
    'Reference [full][Ref] [collapsed][] [shortcut] [missing][nope] ![img ref][Ref] ![missing img][gone].',
    '',
    '[ref]: https://ref.example "Ref title"',
    '[collapsed]: <https://collapsed.example>',
    '[shortcut]: /short',
    '',
    'Link with *emphasis* inside: [**bold** `code`](https://x.example).',
    'Spaces in url [s](<a b.md>) and unicode [u](https://例え.jp/ü).',
  ].join('\n'),
  html: [
    'Inline <b>bold</b> and <span class="x">span</span> stay text.',
    '',
    '<div>',
    'block html',
    '</div>',
    '',
    '<!-- a comment -->',
    '',
    '<a id="anchor"></a>',
    '',
    'End & <script>alert(1)</script>.',
  ].join('\n'),
  footnotes: [
    'A claim[^1] and another[^note] and again[^1].',
    'Missing note[^none].',
    '',
    '[^1]: First note with *emphasis*.',
    '[^note]: Second note.',
    '',
    '    With a second paragraph.',
    '[^unused]: Never referenced.',
  ].join('\n'),
  refs: [
    'See notes:a.md#L1-2 and notes:b.md#L4 for details (book1:ch1.md#b1a2b3c).',
    '',
    '- In a list notes:c.md',
    '- `notes:d.md#L3` as inline code',
    '- `run notes:e.md now` code with a ref',
    '',
    '| Ref | Note |',
    '| --- | --- |',
    '| notes:f.md | *notes:g.md* |',
    '',
    '> quoted notes:h.md',
    '',
    '**notes:i.md** and ~~notes:j.md~~ and [label](notes:k.md) and [rel](./l.md).',
    '',
    '## Heading notes:m.md',
    '',
    'unknown:a.md is not a ref, nor is notes: alone.',
  ].join('\n'),
  streamed: [
    '## Live heading',
    '',
    'First paragraph of the live answer.',
    '',
    '- one',
    '- two',
    '',
    '- three after a blank',
    '',
    '```',
    'fence with',
    '',
    'a blank line',
    '```',
    '',
    'Word 0. Word 1.',
  ].join('\n'),
  empty: '',
  whitespace: '   \n\n  ',
}

const BOOK: Record<string, { text: string; options?: Partial<BookOptions> }> = {
  markers: {
    text: [
      '<!-- b:aaaaaa -->',
      '# Chapter title',
      '',
      '<!-- b:bbbbbb -->',
      'First paragraph with notes:a.md.',
      '',
      '<!-- b:cccccc -->',
      '- list one',
      '- list two',
      '',
      '<!-- b:dddddd -->',
      '![Figure](images/fig1.png)',
      '',
      '<!-- b:eeeeee -->',
      '| a | b |',
      '| - | - |',
      '| 1 | 2 |',
      '',
      '<a id="sec-2"></a>',
      '',
      '<!-- b:ffffff -->',
      '## Second section',
      '',
      'Jump to [the anchor](#sec-2) or [elsewhere](#other).',
    ].join('\n'),
  },
  skippedHeading: {
    text: ['<!-- b:aaaaaa -->', '## Skipped', '', '<!-- b:bbbbbb -->', 'Body.'].join('\n'),
    options: { skipBlock: 'baaaaaa', asideBlocks: new Set(['baaaaaa', 'bbbbbbb']) },
  },
  pageTurn: {
    text: [
      '<!-- b:111111 -->',
      'A sentence that runs on',
      '',
      '<!-- book-page: 12 -->',
      '',
      '<!-- b:222222 -->',
      'across the page turn.',
      '',
      '<!-- b:333333 -->',
      'A complete paragraph.',
      '',
      '<!-- book-page: 13 -->',
      '',
      '<!-- b:444444 -->',
      'Next one.',
    ].join('\n'),
    options: { asideBlocks: new Set(['b111111', 'b333333']) },
  },
}

// Snapshots were taken from react-markdown 10 (remark-rehype, hast-util-to-jsx-runtime) before
// it was replaced; the one intended change is that tables no longer get a node="[object Object]".
describe('Markdown renders the same HTML', () => {
  const consoleError = vi.spyOn(console, 'error')
  beforeEach(() => consoleError.mockClear())
  afterEach(() => expect(consoleError).not.toHaveBeenCalled())

  for (const [name, content] of Object.entries(CHAT)) {
    test(`chat: ${name}`, () => {
      expect(chat(content)).toMatchSnapshot()
    })
  }

  test('chat without sources', () => {
    expect(chat(CHAT.refs ?? '', [])).toMatchSnapshot()
  })

  for (const [name, { text, options }] of Object.entries(BOOK)) {
    test(`book: ${name}`, () => {
      expect(book(text, options)).toMatchSnapshot()
    })
  }

  test('plain preview', () => {
    expect(
      html(createElement(Fragment, null, renderMarkdown(parseMarkdown(CHAT.links ?? '')))),
    ).toMatchSnapshot()
  })
})
