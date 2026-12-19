import type { ArtifactDto, PassageCardDto } from '@corvus/shared/artifacts'
import type {
  AnnotationDto,
  BookDto,
  BookTermDto,
  DueRecallsResponse,
  DueTermsResponse,
  ReadingPlanDto,
  ReadingProgressDto,
  SectionRecallDto,
  SectionWarmupDto,
} from '@corvus/shared/books'
import type { MessageDto, ThreadDto } from '@corvus/shared/chat'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { localDate } from '../../lib/time.ts'
import { resetReadingStore } from '../../state/reading.ts'
import {
  createFakeApi,
  createSseStream,
  type FakeApi,
  makeFile,
  makeMessage,
  makeQuizArtifact,
  makeSource,
  makeThread,
  sseResponse,
} from '../../test/fakeApi.ts'

const FILLER = Array.from(
  { length: 30 },
  (_, i) => `<!-- b:f${String(i).padStart(5, '0')} -->\nMore about tracks, part ${i + 1}.\n`,
).join('\n')

const DISKS = [
  '<!-- source: ch06.pdf | full-pdf-page: 270 | book-page: 248 -->',
  '',
  '<!-- b:aaaaaa -->',
  '## Disks',
  '',
  '<!-- b:bbbbbb -->',
  'A platter has two surfaces and a seek time.',
  '',
  '<!-- source: ch06.pdf | full-pdf-page: 271 | book-page: 249 -->',
  '',
  '<!-- b:dddddd -->',
  'Tracks hold sectors.',
  '',
  FILLER,
].join('\n')

const STRUCTURE = [
  '<!-- b:eeeeee -->',
  '## Structure',
  '',
  '<!-- b:ffffff -->',
  'Block groups.',
].join('\n')

const BOOK: BookDto = {
  id: 'sp',
  title: 'System Programming in Linux',
  author: '',
  fromPdf: true,
  chapters: [
    {
      id: 'ch06',
      title: 'Chapter 6: Filesystems',
      block: 'b111111',
      pages: '247–250',
      front: 'ch06/00-front.md',
      sections: [
        {
          file: 'ch06/01-disks.md',
          slug: 'disks',
          title: 'Disks',
          block: 'baaaaaa',
          pages: '248–249',
          anchors: [],
        },
        {
          file: 'ch06/02-structure.md',
          slug: 'structure',
          title: 'Structure',
          block: 'beeeeee',
          pages: '250',
          anchors: [],
        },
      ],
    },
  ],
}

function bookFile(path: string, text: string) {
  return makeFile({ ref: `sp:${path}`, sourceId: 'sp', path, text })
}

function install(
  options: {
    annotations?: AnnotationDto[]
    progress?: ReadingProgressDto[]
    recalls?: SectionRecallDto[]
    warmups?: SectionWarmupDto[]
    dueRecalls?: DueRecallsResponse
    dueTerms?: DueTermsResponse
    plans?: ReadingPlanDto[]
    onPostTurn?: () => Response
    threads?: ThreadDto[]
    messagesByThread?: Record<string, MessageDto[]>
    artifacts?: ArtifactDto[]
    passageCards?: PassageCardDto[]
    terms?: BookTermDto[]
  } = {},
): FakeApi {
  const api = createFakeApi({
    threads: options.threads,
    messagesByThread: options.messagesByThread,
    artifacts: options.artifacts,
    sources: [
      makeSource(),
      makeSource({
        id: 'sp',
        kind: 'book',
        git: null,
        files: 2,
        watching: false,
        book: { title: BOOK.title, chapters: [{ id: 'ch06', title: 'Chapter 6: Filesystems' }] },
      }),
    ],
    books: { sp: BOOK },
    annotations: options.annotations,
    progress: options.progress ? { sp: options.progress } : undefined,
    recalls: options.recalls ? { sp: options.recalls } : undefined,
    warmups: options.warmups ? { sp: options.warmups } : undefined,
    dueRecalls: options.dueRecalls,
    dueTerms: options.dueTerms,
    plans: options.plans,
    passageCards: options.passageCards ? { sp: options.passageCards } : undefined,
    terms: options.terms ? { sp: options.terms } : undefined,
    onPostTurn: options.onPostTurn,
    files: {
      'sp:ch06/01-disks.md': bookFile('ch06/01-disks.md', DISKS),
      'sp:ch06/02-structure.md': bookFile('ch06/02-structure.md', STRUCTURE),
    },
  })
  api.install()
  return api
}

/** Selects words inside a paragraph, the way dragging over them would. */
function selectWords(block: Element, words: string): void {
  const text = block.firstChild
  if (!(text instanceof Text)) throw new Error('No text to select')
  const start = text.data.indexOf(words)
  const range = document.createRange()
  range.setStart(text, start)
  range.setEnd(text, start + words.length)
  const selection = document.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

const SECTION = '#/n/default/read/sp/ch06/disks'

function keyTerm(
  id: string,
  term: string,
  file: string,
  block: string,
  grasp: BookTermDto['grasp'] = null,
): BookTermDto {
  return {
    id,
    term,
    definition: `What ${term.toLowerCase()} means.`,
    chapter: 'ch06',
    file,
    block,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    grasp,
  }
}

const TERMS = [
  keyTerm('t1', 'Platter', 'ch06/01-disks.md', 'bbbbbb'),
  keyTerm('t2', 'Seek time', 'ch06/01-disks.md', 'bbbbbb'),
  keyTerm('t3', 'Sector', 'ch06/02-structure.md', 'ffffff'),
]

function termRanges(): Range[] {
  const ranges: Range[] = []
  if ('highlights' in CSS)
    CSS.highlights.get('corvus-term')?.forEach((r) => {
      if (r instanceof Range) ranges.push(r)
    })
  return ranges
}

const STRUCTURE_RECALL: SectionRecallDto = {
  chapter: 'ch06',
  file: 'ch06/02-structure.md',
  outcome: 'partial',
  peeked: false,
  gaps: 'Left out the block groups.',
  recalledAt: '2026-12-01T10:00:00.000Z',
  attempts: 1,
  dueAt: '2026-12-04T10:00:00.000Z',
}

const TODAY_PLAN: ReadingPlanDto = {
  bookId: 'sp',
  bookTitle: BOOK.title,
  finishBy: '2099-01-20',
  totalSections: 2,
  sectionsLeft: 2,
  daysLeft: 2,
  todayTarget: 1,
  openedToday: 0,
  everyDays: 1,
  nextReadingDay: null,
  next: [
    {
      chapter: 'ch06',
      chapterTitle: 'Chapter 6: Filesystems',
      file: 'ch06/01-disks.md',
      title: 'Disks',
    },
  ],
}

describe('The Reader as a study workspace', () => {
  let api: FakeApi | null = null

  afterEach(() => {
    api?.restore()
    api = null
    document.getSelection()?.removeAllRanges()
  })

  async function sentTurnText(): Promise<string> {
    await expect.poll(() => api?.calls.find((c) => c.pathname.endsWith('/turn'))).toBeTruthy()
    const turn = api?.calls.find((c) => c.pathname.endsWith('/turn'))
    return turn?.body && typeof turn.body === 'object' && 'text' in turn.body
      ? String(turn.body.text)
      : ''
  }

  it('asks about a paragraph in the chat beside the book and opens its answer’s ref there', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    let asked = ''
    api = install({
      onPostTurn: () => sseResponse(sse.stream),
    })
    window.location.hash = SECTION
    const screen = await render(<App />)

    const panel = screen.getByRole('complementary', { name: 'Study panel' })
    await expect
      .element(panel.getByRole('tab', { name: 'Chat' }))
      .toHaveAttribute('aria-selected', 'true')
    await expect
      .element(panel.getByRole('heading', { name: 'Ask about what you’re reading.' }))
      .toBeVisible()

    await screen.getByText('Tracks hold sectors.').hover()
    const actions = screen.getByRole('toolbar', { name: 'Paragraph actions' })
    // The printed page shows on the button that opens the PDF page.
    await expect
      .element(actions.getByRole('button', { name: 'View PDF page 271' }))
      .toHaveTextContent('p. 249')
    await actions.getByRole('button', { name: 'Ask' }).click()

    const chips = panel.getByRole('list', { name: 'Passages with this question' })
    await expect.element(chips.getByText('Disks · p. 249 · ¶ bdddddd')).toBeVisible()
    const input = panel.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.fill('Why sectors?')
    await panel.getByRole('button', { name: 'Send message' }).click()

    await expect.poll(() => api?.calls.find((c) => c.pathname.endsWith('/turn'))).toBeTruthy()
    const turn = api.calls.find((c) => c.pathname.endsWith('/turn'))
    if (turn?.body && typeof turn.body === 'object' && 'text' in turn.body) {
      asked = String(turn.body.text)
    }
    expect(asked).toContain('About `sp:ch06/01-disks.md#bdddddd` (Disks · p. 249 · ¶ bdddddd):')
    expect(asked).toContain('Why sectors?')
    expect(turn?.body).toMatchObject({
      reading: { bookId: 'sp', chapter: 'ch06', section: 'ch06/01-disks.md' },
    })
    await expect.element(chips).not.toBeInTheDocument()
    await expect.element(panel.getByText(/Why sectors\?/)).toBeVisible()

    const threadId = /\/threads\/([^/]+)\/turn/.exec(turn?.pathname ?? '')?.[1] ?? ''
    const question = makeMessage({ id: 1, threadId, role: 'user', content: asked })
    const answer = makeMessage({
      id: 2,
      threadId,
      role: 'assistant',
      content: 'Platters come first: `sp:ch06/01-disks.md#bbbbbbb`.',
    })
    api.messagesByThread.set(threadId, [question, answer])
    sse.send({ type: 'user_message', message: question })
    sse.send({ type: 'assistant_message', message: answer })
    sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
    sse.close()

    await panel.getByRole('button', { name: 'Open sp:ch06/01-disks.md#bbbbbbb' }).click()
    expect(window.location.hash).toBe(`${SECTION}/bbbbbbb`)
    await expect.element(screen.getByText(/A platter has two surfaces/)).toHaveClass('reader-cited')
    // The chat stays beside the book.
    await expect.element(panel.getByText(/Why sectors\?/)).toBeVisible()
  })

  it('asks about selected words, carrying them as the passage’s quote', async () => {
    await page.viewport(1440, 900)
    api = install()
    window.location.hash = SECTION
    const screen = await render(<App />)

    const platter = screen.getByText(/A platter has two surfaces/)
    await expect.element(platter).toBeVisible()
    selectWords(platter.element(), 'seek time')
    const actions = screen.getByRole('toolbar', { name: 'Actions on the selected words' })
    await actions.getByRole('button', { name: 'Ask' }).click()

    const panel = screen.getByRole('complementary', { name: 'Study panel' })
    const chips = panel.getByRole('list', { name: 'Passages with this question' })
    await expect.element(chips.getByText('Disks · p. 248 · ¶ bbbbbbb')).toBeVisible()
    await expect.element(chips.getByText('“seek time”')).toBeVisible()
  })

  it('asks the chat for a flashcard on selected words', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    api = install({ onPostTurn: () => sseResponse(sse.stream) })
    window.location.hash = SECTION
    const screen = await render(<App />)

    const platter = screen.getByText(/A platter has two surfaces/)
    await expect.element(platter).toBeVisible()
    selectWords(platter.element(), 'seek time')
    await screen
      .getByRole('toolbar', { name: 'Actions on the selected words' })
      .getByRole('button', { name: 'Make a flashcard from the selected words' })
      .click()

    await expect.poll(() => api?.calls.find((c) => c.pathname.endsWith('/turn'))).toBeTruthy()
    const turn = api.calls.find((c) => c.pathname.endsWith('/turn'))
    const text =
      turn?.body && typeof turn.body === 'object' && 'text' in turn.body
        ? String(turn.body.text)
        : ''
    expect(text).toContain('Make a flashcard from the selected words in this passage.')
    expect(text).toContain('About `sp:ch06/01-disks.md#bbbbbbb`')
    expect(text).toContain('seek time')
    sse.send({ type: 'event', event: { type: 'done', status: 'completed' } })
    sse.close()
  })

  it('hides the section to recall it, keeps the draft, and sends it to the chat to check', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    api = install({ onPostTurn: () => sseResponse(sse.stream), terms: TERMS })
    window.location.hash = SECTION
    const screen = await render(<App />)

    const tracks = screen.getByText('Tracks hold sectors.')
    await expect.element(tracks).toBeVisible()
    await screen.getByRole('button', { name: 'Recall this section' }).click()
    await expect.element(tracks).not.toBeVisible()
    const recall = screen.getByRole('region', { name: 'Recall Disks' })
    const check = recall.getByRole('button', { name: 'Check with Corvus' })
    await expect.element(check).toBeDisabled()
    const box = recall.getByRole('textbox', { name: 'What you remember' })
    await expect.element(box).toHaveFocus()
    await box.fill('A platter has two surfaces.')

    // Closing keeps the draft for this section.
    await recall.getByRole('button', { name: 'Close' }).click()
    await expect.element(tracks).toBeVisible()
    await screen.getByRole('button', { name: 'Recall', exact: true }).click()
    await expect.element(box).toHaveValue('A platter has two surfaces.')
    await expect.element(tracks).not.toBeVisible()

    await recall.getByRole('button', { name: 'Show the text' }).click()
    await expect.element(tracks).toBeVisible()
    await expect.element(recall.getByText(/You looked at the text/)).toBeVisible()
    await check.click()

    await expect.poll(() => api?.calls.find((c) => c.pathname.endsWith('/turn'))).toBeTruthy()
    const turn = api.calls.find((c) => c.pathname.endsWith('/turn'))
    const sent =
      turn?.body && typeof turn.body === 'object' && 'text' in turn.body
        ? String(turn.body.text)
        : ''
    expect(sent).toContain('About `sp:ch06/01-disks.md` (Disks):')
    expect(sent).toContain('Recall check. I hid the text')
    expect(sent).toContain('I looked back at it once while writing.')
    expect(sent).toContain('> A platter has two surfaces.')
    expect(sent).toContain(
      'Key terms this section introduces: Platter, Seek time. Say which of them I used correctly',
    )
    await expect.element(recall).not.toBeInTheDocument()
    await expect.element(tracks).toBeVisible()
    expect(window.localStorage.getItem('corvus:recall:sp:ch06/01-disks.md')).toBeNull()
  })

  it('offers a warm-up on a first look at a section and asks the chat for questions', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    api = install({ onPostTurn: () => sseResponse(sse.stream) })
    window.location.hash = SECTION
    const screen = await render(<App />)

    await expect.element(screen.getByText('Tracks hold sectors.')).toBeVisible()
    await screen.getByRole('button', { name: 'Warm up' }).click()
    const sent = await sentTurnText()
    expect(sent).toContain('About `sp:ch06/01-disks.md` (Disks):')
    expect(sent).toContain("Warm-up questions. I haven't read this section yet.")
    await expect.element(screen.getByText(/Corvus is writing warm-up questions/)).toBeVisible()
    await expect.element(screen.getByRole('button', { name: 'Warm up' })).not.toBeInTheDocument()
  })

  it('leaves the warm-up out of a section opened before', async () => {
    await page.viewport(1440, 900)
    api = install({
      progress: [
        {
          chapter: 'ch06',
          lastFile: 'ch06/01-disks.md',
          block: null,
          opened: ['ch06/01-disks.md'],
          scroll: {},
          updatedAt: '2026-12-01T10:00:00.000Z',
        },
      ],
    })
    window.location.hash = SECTION
    const screen = await render(<App />)

    await expect.element(screen.getByText('Tracks hold sectors.')).toBeVisible()
    await expect.element(screen.getByRole('button', { name: 'Recall this section' })).toBeVisible()
    await expect.element(screen.getByRole('button', { name: 'Warm up' })).not.toBeInTheDocument()
    await screen.getByRole('button', { name: 'More section actions' }).click()
    await expect.element(screen.getByRole('menuitem', { name: 'Warm-up questions' })).toBeVisible()
  })

  it('shows saved warm-up questions above the text and checks the guesses after it', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    api = install({
      onPostTurn: () => sseResponse(sse.stream),
      warmups: [
        {
          chapter: 'ch06',
          file: 'ch06/01-disks.md',
          questions: ['Why does a platter have two surfaces?', 'What does seek time measure?'],
          createdAt: '2026-12-14T10:00:00.000Z',
        },
      ],
    })
    window.location.hash = SECTION
    const screen = await render(<App />)

    const questions = screen.getByRole('list', { name: 'Warm-up questions' })
    await expect.element(questions.getByText('What does seek time measure?')).toBeVisible()
    await expect.element(screen.getByRole('button', { name: 'Warm up' })).not.toBeInTheDocument()
    await screen.getByRole('button', { name: 'Check my warm-up' }).click()
    const sent = await sentTurnText()
    expect(sent).toContain('About `sp:ch06/01-disks.md` (Disks):')
    expect(sent).toContain("Warm-up review. I've read the section now.")
    expect(sent).toContain(
      '1. Why does a platter have two surfaces?\n2. What does seek time measure?',
    )
  })

  it('brings back last time’s gaps when a section is due for recall', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    api = install({
      onPostTurn: () => sseResponse(sse.stream),
      recalls: [
        {
          chapter: 'ch06',
          file: 'ch06/01-disks.md',
          outcome: 'partial',
          peeked: false,
          gaps: 'Left out seek time.',
          recalledAt: '2026-12-01T10:00:00.000Z',
          attempts: 1,
          dueAt: '2026-12-04T10:00:00.000Z',
        },
      ],
    })
    window.location.hash = SECTION
    const screen = await render(<App />)

    await expect.element(screen.getByText(/Time to recall this section again/)).toBeVisible()
    await screen.getByRole('button', { name: 'Recall this section' }).click()
    const recall = screen.getByRole('region', { name: 'Recall Disks' })
    await expect
      .element(recall.getByText('Last time you recalled part of it. Missed: Left out seek time.'))
      .toBeVisible()
    await recall
      .getByRole('textbox', { name: 'What you remember' })
      .fill('Seek time moves the arm.')
    await recall.getByRole('button', { name: 'Check with Corvus' }).click()

    await expect.poll(() => api?.calls.find((c) => c.pathname.endsWith('/turn'))).toBeTruthy()
    const turn = api.calls.find((c) => c.pathname.endsWith('/turn'))
    const sent =
      turn?.body && typeof turn.body === 'object' && 'text' in turn.body
        ? String(turn.body.text)
        : ''
    expect(sent).toContain('Last time I recalled it, I missed: Left out seek time.')
  })

  it('recalls one section in place in the whole-chapter Reader', async () => {
    await page.viewport(1440, 900)
    localStorage.setItem('corvus.readingMode', 'chapter')
    resetReadingStore()
    const sse = createSseStream()
    api = install({ onPostTurn: () => sseResponse(sse.stream), recalls: [STRUCTURE_RECALL] })
    window.location.hash = SECTION
    const screen = await render(<App />)

    const tracks = screen.getByText('Tracks hold sectors.')
    const groups = screen.getByText('Block groups.')
    await expect.element(tracks).toBeVisible()
    await expect
      .element(screen.getByRole('button', { name: 'Recall Structure' }))
      .toHaveTextContent('Recall due')

    await screen.getByRole('button', { name: 'Recall Disks' }).click()
    const recall = screen.getByRole('region', { name: 'Recall Disks' })
    await expect.element(tracks).not.toBeVisible()
    await expect.element(groups).toBeVisible()
    await recall.getByRole('textbox', { name: 'What you remember' }).fill('Platters spin.')
    await recall.getByRole('button', { name: 'Check with Corvus' }).click()

    const sent = await sentTurnText()
    expect(sent).toContain('About `sp:ch06/01-disks.md` (Disks):')
    expect(sent).toContain('Recall check. I hid the text')
    expect(sent).toContain('> Platters spin.')
    expect(sent).not.toContain('sp:ch06/02-structure.md')
    await expect.element(recall).not.toBeInTheDocument()
    await expect.element(tracks).toBeVisible()
  })

  it('hides the whole chapter to recall it and checks it section by section', async () => {
    await page.viewport(1440, 900)
    localStorage.setItem('corvus.readingMode', 'chapter')
    resetReadingStore()
    const sse = createSseStream()
    api = install({ onPostTurn: () => sseResponse(sse.stream), recalls: [STRUCTURE_RECALL] })
    window.location.hash = SECTION
    const screen = await render(<App />)

    const tracks = screen.getByText('Tracks hold sectors.')
    const groups = screen.getByText('Block groups.')
    await expect.element(tracks).toBeVisible()
    await screen.getByRole('button', { name: 'Recall the chapter' }).first().click()
    const recall = screen.getByRole('region', { name: 'Recall Filesystems' })
    await expect.element(tracks).not.toBeVisible()
    await expect.element(groups).not.toBeVisible()
    await expect
      .element(recall.getByText("You've recalled 1 of 2 sections before; 1 is due again."))
      .toBeVisible()
    await recall
      .getByRole('textbox', { name: 'What you remember' })
      .fill('Disks have platters.\nBlock groups keep inodes near data.')

    await recall.getByRole('button', { name: 'Show the text' }).click()
    await expect.element(groups).toBeVisible()
    await recall.getByRole('button', { name: 'Check with Corvus' }).click()

    const sent = await sentTurnText()
    expect(sent).toContain('About `sp:ch06/01-disks.md` (Disks):')
    expect(sent).toContain('About `sp:ch06/02-structure.md` (Structure):')
    expect(sent).toContain('Chapter recall check. I hid the chapter')
    expect(sent).toContain('but I looked back at it once while writing.')
    expect(sent).toContain('> Block groups keep inodes near data.')
    expect(sent).toContain('- Structure: Left out the block groups.')
    await expect.element(recall).not.toBeInTheDocument()
    await expect.element(tracks).toBeVisible()
    expect(window.localStorage.getItem('corvus:recall:sp:ch06')).toBeNull()
  })

  it('offers a warm-up for a new chapter in the whole-chapter Reader', async () => {
    await page.viewport(1440, 900)
    localStorage.setItem('corvus.readingMode', 'chapter')
    resetReadingStore()
    const sse = createSseStream()
    api = install({ onPostTurn: () => sseResponse(sse.stream) })
    window.location.hash = SECTION
    const screen = await render(<App />)

    await expect.element(screen.getByText('Tracks hold sectors.')).toBeVisible()
    await screen.getByRole('button', { name: 'Warm up the chapter' }).click()
    const sent = await sentTurnText()
    expect(sent).toContain('About `sp:ch06/01-disks.md` (Disks):')
    expect(sent).toContain('About `sp:ch06/02-structure.md` (Structure):')
    expect(sent).toContain("Chapter warm-up questions. I haven't read this chapter yet.")
    await expect.element(screen.getByText(/Corvus is writing warm-up questions/)).toBeVisible()
    await expect
      .element(screen.getByRole('button', { name: 'Warm up the chapter' }))
      .not.toBeInTheDocument()
  })

  it('shows saved warm-ups above each section of the whole chapter and checks them together', async () => {
    await page.viewport(1440, 900)
    localStorage.setItem('corvus.readingMode', 'chapter')
    resetReadingStore()
    const sse = createSseStream()
    api = install({
      onPostTurn: () => sseResponse(sse.stream),
      warmups: [
        {
          chapter: 'ch06',
          file: 'ch06/01-disks.md',
          questions: ['Why does a platter have two surfaces?'],
          createdAt: '2026-12-14T10:00:00.000Z',
        },
        {
          chapter: 'ch06',
          file: 'ch06/02-structure.md',
          questions: ['Why keep inodes near their data?'],
          createdAt: '2026-12-14T10:00:00.000Z',
        },
      ],
    })
    window.location.hash = SECTION
    const screen = await render(<App />)

    await expect.element(screen.getByText('Why does a platter have two surfaces?')).toBeVisible()
    await expect.element(screen.getByText('Why keep inodes near their data?')).toBeVisible()
    await expect
      .element(screen.getByRole('button', { name: 'Warm up the chapter' }))
      .not.toBeInTheDocument()
    await screen.getByRole('button', { name: 'Check my warm-up' }).click()
    const sent = await sentTurnText()
    expect(sent).toContain('About `sp:ch06/02-structure.md` (Structure):')
    expect(sent).toContain("Warm-up review. I've read the chapter now.")
    expect(sent).toContain(
      'Disks\n1. Why does a platter have two surfaces?\n\nStructure\n2. Why keep inodes near their data?',
    )
  })

  it('opens a due section recall from Daily review with Recall already open', async () => {
    await page.viewport(1440, 900)
    const recall: SectionRecallDto = {
      chapter: 'ch06',
      file: 'ch06/01-disks.md',
      outcome: 'shaky',
      peeked: false,
      gaps: 'Left out seek time.',
      recalledAt: '2026-12-01T10:00:00.000Z',
      attempts: 1,
      dueAt: '2026-12-02T10:00:00.000Z',
    }
    api = install({
      recalls: [recall],
      dueRecalls: {
        items: [
          {
            ...recall,
            bookId: 'sp',
            bookTitle: BOOK.title,
            chapterTitle: 'Chapter 6: Filesystems',
            sectionTitle: 'Disks',
          },
        ],
        nextDueAt: null,
      },
    })
    window.location.hash = '#/n/default/review/due'
    const screen = await render(<App />)

    await expect.element(screen.getByRole('heading', { name: '1 section to recall' })).toBeVisible()
    await expect
      .element(screen.getByText('Chapter 6: Filesystems · last recall was shaky'))
      .toBeVisible()
    await expect.element(screen.getByText('Missed last time: Left out seek time.')).toBeVisible()
    await screen.getByRole('button', { name: 'Recall Disks' }).click()

    const panel = screen.getByRole('region', { name: 'Recall Disks' })
    await expect.element(panel.getByRole('textbox', { name: 'What you remember' })).toBeVisible()
    expect(window.location.hash).toBe(SECTION)
    await expect.element(screen.getByText(/A platter has two surfaces/)).not.toBeVisible()
  })

  it('lists shaky key terms due again in Daily review and drills them in the chat', async () => {
    await page.viewport(1440, 900)
    const testedAt = '2026-12-01T10:00:00.000Z'
    const due = (id: string, term: string, last: 'muddled' | 'missed') => ({
      id,
      term,
      definition: `${term} means something.`,
      chapter: 'ch06',
      file: 'ch06/01-disks.md',
      block: `b${id}`,
      createdAt: testedAt,
      updatedAt: testedAt,
      grasp: { last, tested: 1, slipped: 1, streak: 0, testedAt },
      bookId: 'sp',
      bookTitle: BOOK.title,
      chapterTitle: 'Chapter 6: Filesystems',
      dueAt: testedAt,
    })
    api = install({
      dueTerms: {
        items: [due('a', 'Platter', 'missed'), due('b', 'Inode', 'muddled')],
        nextDueAt: null,
      },
    })
    window.location.hash = '#/n/default/review/due'
    const screen = await render(<App />)

    await expect.element(screen.getByRole('heading', { name: '2 terms to revisit' })).toBeVisible()
    await expect
      .element(screen.getByText('Chapter 6: Filesystems · missed last time'))
      .toBeVisible()
    await expect.element(screen.getByText('Platter means something.')).not.toBeInTheDocument()
    await screen.getByRole('button', { name: 'Test me on these 2' }).click()

    const sent = await sentTurnText()
    expect(sent).toContain('Test me on these key terms.')
    expect(sent).toContain(
      '1. Platter: Platter means something. (sp:ch06/01-disks.md#ba) [missed last time]',
    )
    await expect.element(screen.getByRole('button', { name: 'Asked in chat' })).toBeDisabled()
  })

  it('sets a finish date on the contents page and lists the sections for today', async () => {
    await page.viewport(1440, 900)
    api = install()
    window.location.hash = '#/n/default/read/sp/ch06'
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'Set a finish date' }).click()
    const later = new Date()
    later.setDate(later.getDate() + 10)
    const finishBy = localDate(later)
    await screen.getByLabelText('Finish this book by').fill(finishBy)
    await screen.getByRole('button', { name: 'Save' }).click()

    const plan = screen.getByRole('region', { name: 'Reading plan' })
    await expect.element(plan.getByText(/^Finish by /)).toBeVisible()
    await expect.element(plan.getByText('Today: 2 sections.')).toBeVisible()
    await expect
      .element(
        plan.getByRole('list', { name: "Today's sections" }).getByRole('link', { name: 'Disks' }),
      )
      .toHaveAttribute('href', SECTION)
    const put = api.calls.find((c) => c.method === 'PUT' && c.pathname.endsWith('/books/sp/plan'))
    expect(put?.body).toEqual({ finishBy })
    expect(put?.search).toContain('day=')
  })

  it('shows flashcards per section on the contents page and asks for cards on the rest', async () => {
    await page.viewport(1440, 900)
    const card = (overrides: Partial<PassageCardDto>): PassageCardDto => ({
      file: 'ch06/01-disks.md',
      block: 'dddddd',
      deckId: 'd1',
      deckTitle: 'Disks deck',
      cardIndex: 0,
      front: 'What do tracks hold?',
      back: 'Sectors.',
      state: 'review',
      dueAt: '2026-01-01T00:00:00Z',
      isDue: true,
      lapses: 0,
      ...overrides,
    })
    const sse = createSseStream()
    api = install({
      onPostTurn: () => sseResponse(sse.stream),
      passageCards: [card({}), card({ block: 'bbbbbb' }), card({ cardIndex: 1, isDue: false })],
    })
    window.location.hash = '#/n/default/read/sp/ch06'
    const screen = await render(<App />)

    await expect.element(screen.getByText('2 cards · 1 due', { exact: true })).toBeVisible()
    await expect.element(screen.getByText('Flashcards cover 1 of 2 sections.')).toBeVisible()
    await screen.getByRole('button', { name: 'Make cards for the other section' }).click()
    const sent = await sentTurnText()
    expect(sent).toContain(
      'Make flashcards for the sections of Chapter 6: Filesystems that have none yet:\n1. Structure',
    )
    expect(sent).toContain('About `sp:ch06/02-structure.md` (Structure):')
    expect(sent).not.toContain('sp:ch06/01-disks.md')
  })

  it('lists a chapter key terms on its contents page, removes one and asks for more', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    api = install({ onPostTurn: () => sseResponse(sse.stream), terms: TERMS })
    window.location.hash = '#/n/default/read/sp/ch06'
    const screen = await render(<App />)

    const terms = screen.getByRole('region', { name: 'Key terms' })
    await expect.element(terms.getByText('3 key terms from this chapter.')).toBeVisible()
    await expect.element(terms.getByText('What seek time means.')).toBeVisible()
    await terms.getByRole('button', { name: 'Remove Platter from key terms' }).click()
    await screen.getByRole('button', { name: 'Remove', exact: true }).click()
    await expect.element(terms.getByText('2 key terms from this chapter.')).toBeVisible()
    expect(
      api.calls.some((c) => c.method === 'DELETE' && c.pathname.endsWith('/books/sp/terms/t1')),
    ).toBe(true)

    await terms.getByRole('button', { name: 'Find more' }).click()
    const sent = await sentTurnText()
    expect(sent).toContain(
      'Find the key terms in Chapter 6: Filesystems.\nAlready saved: Seek time, Sector.',
    )
    expect(sent).toContain('About `sp:ch06/01-disks.md` (Disks):')
  })

  it('marks shaky key terms on the chapter contents page and drills just that chapter', async () => {
    await page.viewport(1440, 900)
    const testedAt = '2026-12-01T10:00:00.000Z'
    const sse = createSseStream()
    api = install({
      onPostTurn: () => sseResponse(sse.stream),
      terms: [
        keyTerm('t1', 'Platter', 'ch06/01-disks.md', 'bbbbbb'),
        keyTerm('t2', 'Seek time', 'ch06/01-disks.md', 'bbbbbb', {
          last: 'knew',
          tested: 2,
          slipped: 1,
          streak: 1,
          testedAt,
        }),
        keyTerm('t3', 'Sector', 'ch06/02-structure.md', 'ffffff', {
          last: 'missed',
          tested: 1,
          slipped: 1,
          streak: 0,
          testedAt,
        }),
      ],
    })
    window.location.hash = '#/n/default/read/sp/ch06'
    const screen = await render(<App />)

    const terms = screen.getByRole('region', { name: 'Key terms' })
    await expect.element(terms.getByText('Missed last time')).toBeVisible()
    await expect.element(terms.getByText('Checking it stuck')).toBeVisible()
    await terms.getByRole('button', { name: 'Test me on these 3' }).click()
    const sent = await sentTurnText()
    expect(sent).toContain('Test me on these key terms.')
    expect(sent).toContain(
      '1. Sector: What sector means. (sp:ch06/02-structure.md#ffffff) [missed last time]',
    )
    expect(sent).toContain(
      '2. Seek time: What seek time means. (sp:ch06/01-disks.md#bbbbbb) [known last time, checking it stuck]',
    )
    expect(sent).toContain('3. Platter: What platter means.')
  })

  it('marks key terms in a section and shows a definition when one is clicked', async () => {
    await page.viewport(1440, 900)
    api = install({ terms: TERMS })
    window.location.hash = SECTION
    const screen = await render(<App />)

    await expect.element(screen.getByText('Tracks hold sectors.')).toBeVisible()
    if (!('highlights' in CSS)) return
    await expect
      .poll(() => termRanges().map((r) => r.toString()))
      .toEqual(['platter', 'seek time', 'sectors'])
    const sectors = termRanges().find((r) => r.toString() === 'sectors')
    const rect = sectors?.getBoundingClientRect()
    const body = document.querySelector('.reader-body')
    if (!rect || !body) throw new Error('No marked term')
    body.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
      }),
    )
    const pop = screen.getByRole('dialog', { name: 'Sector' })
    await expect.element(pop.getByText('What sector means.')).toBeVisible()
    await expect.element(pop.getByRole('button', { name: "Where it's introduced" })).toBeVisible()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await expect.element(pop).not.toBeInTheDocument()
  })

  it('lists the book key terms in the study panel, opens one, filters them and drills them', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    api = install({
      onPostTurn: () => sseResponse(sse.stream),
      terms: [...TERMS.slice(0, 2), keyTerm('t3', 'Sector', 'ch06/02-structure.md', 'bffffff')],
    })
    window.location.hash = SECTION
    const screen = await render(<App />)

    const panel = screen.getByRole('complementary', { name: 'Study panel' })
    await panel.getByRole('tab', { name: 'Terms' }).click()
    await expect.element(panel.getByText('3 key terms in this book')).toBeVisible()
    const chapter = panel.getByRole('region', { name: 'Chapter 6: Filesystems' })
    await expect.element(chapter.getByText('Reading')).toBeVisible()
    expect(
      chapter
        .getByRole('listitem')
        .elements()
        .map((li) => li.querySelector('.terms-term')?.textContent),
    ).toEqual(['Platter', 'Sector', 'Seek time'])

    await chapter.getByRole('button', { name: /Sector/ }).click()
    await expect.poll(() => window.location.hash).toBe('#/n/default/read/sp/ch06/structure/bffffff')

    await panel.getByRole('searchbox', { name: 'Filter key terms' }).fill('SECTOR')
    await expect.element(panel.getByText('1 of 3 key terms')).toBeVisible()
    await expect.element(panel.getByText('Platter')).not.toBeInTheDocument()
    await panel.getByRole('button', { name: 'Test me on this one' }).click()
    const sent = await sentTurnText()
    expect(sent).toContain('Test me on these key terms.')
    expect(sent).toContain('1. Sector: What sector means. (sp:ch06/02-structure.md#bffffff)')
    expect(sent).not.toContain('Platter')
  })

  it('marks shaky key terms, shows only them on request and drills them first', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    const slipped = (last: 'muddled' | 'missed') => ({
      last,
      tested: 2,
      slipped: 2,
      streak: 0,
      testedAt: '2026-12-14T10:00:00.000Z',
    })
    api = install({
      onPostTurn: () => sseResponse(sse.stream),
      terms: [
        TERMS[0] ?? keyTerm('t1', 'Platter', 'ch06/01-disks.md', 'bbbbbb'),
        keyTerm('t2', 'Seek time', 'ch06/01-disks.md', 'bbbbbb', slipped('muddled')),
        keyTerm('t3', 'Sector', 'ch06/02-structure.md', 'ffffff', slipped('missed')),
      ],
    })
    window.location.hash = SECTION
    const screen = await render(<App />)

    const panel = screen.getByRole('complementary', { name: 'Study panel' })
    await panel.getByRole('tab', { name: 'Terms' }).click()
    await expect.element(panel.getByText('Missed last time')).toBeVisible()
    await expect.element(panel.getByText('Muddled last time')).toBeVisible()
    const toggle = panel.getByRole('button', { name: 'Shaky only (2)' })
    await toggle.click()
    await expect.element(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect.element(panel.getByText('2 of 3 key terms')).toBeVisible()
    await expect.element(panel.getByText('Platter')).not.toBeInTheDocument()

    await panel.getByRole('button', { name: 'Test me on these 2' }).click()
    const sent = await sentTurnText()
    expect(sent).toContain(
      '1. Sector: What sector means. (sp:ch06/02-structure.md#ffffff) [missed last time]\n2. Seek time:',
    )
    expect(sent).not.toContain('Platter')
  })

  it('offers to find key terms from an empty Terms tab', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    api = install({ onPostTurn: () => sseResponse(sse.stream) })
    window.location.hash = SECTION
    const screen = await render(<App />)

    const panel = screen.getByRole('complementary', { name: 'Study panel' })
    await panel.getByRole('tab', { name: 'Terms' }).click()
    await expect.element(panel.getByText('No key terms saved for this book yet.')).toBeVisible()
    await panel.getByRole('button', { name: 'Find key terms in Chapter 6: Filesystems' }).click()
    expect(await sentTurnText()).toContain('Find the key terms in Chapter 6: Filesystems.')
  })

  it("offers today's reading from Daily review when nothing is due", async () => {
    await page.viewport(1440, 900)
    api = install({ plans: [TODAY_PLAN] })
    window.location.hash = '#/n/default/review/due'
    const screen = await render(<App />)

    await expect.element(screen.getByRole('heading', { name: 'Reading today' })).toBeVisible()
    await expect.element(screen.getByText(/^1 section today · finish by/)).toBeVisible()
    await screen.getByRole('button', { name: 'Read Disks' }).click()
    expect(window.location.hash).toBe(SECTION)
  })

  it('shows Daily review in the Library when only a reading plan has work today', async () => {
    await page.viewport(1440, 900)
    api = install({ plans: [TODAY_PLAN] })
    window.location.hash = '#/n/default/chat'
    const screen = await render(<App />)

    const daily = screen.getByRole('button', { name: /Daily review/ })
    await expect.element(daily.getByText('1 section to read')).toBeVisible()
    await daily.click()
    await expect.element(screen.getByRole('heading', { name: 'Reading today' })).toBeVisible()
  })

  it('tags paragraphs, keeps them across a reload, and finds one from Notes', async () => {
    await page.viewport(1440, 900)
    api = install()
    window.location.hash = SECTION
    const screen = await render(<App />)

    // Words in one paragraph, tagged confused.
    const platter = screen.getByText(/A platter has two surfaces/)
    await expect.element(platter).toBeVisible()
    selectWords(platter.element(), 'seek time')
    await screen
      .getByRole('toolbar', { name: 'Actions on the selected words' })
      .getByRole('button', { name: 'Highlight & tag' })
      .click()
    let editor = screen.getByRole('form', { name: 'Tag or note this paragraph' })
    await expect.element(editor.getByText('“seek time”')).toBeVisible()
    await editor.getByRole('button', { name: '#confused' }).click()
    await editor.getByRole('button', { name: 'Save' }).click()
    await expect.element(editor).not.toBeInTheDocument()

    // Another, tagged key with a note.
    await screen.getByText('Tracks hold sectors.').hover()
    await screen
      .getByRole('toolbar', { name: 'Paragraph actions' })
      .getByRole('button', { name: 'Tag' })
      .click()
    editor = screen.getByRole('form', { name: 'Tag or note this paragraph' })
    await editor.getByRole('button', { name: '#key' }).click()
    await editor.getByRole('textbox', { name: 'Note' }).fill('Sectors are **512 bytes**.')
    await editor.getByRole('button', { name: 'Save' }).click()

    expect(api.annotations.map((a) => [a.block, a.quote, a.tags, a.note])).toEqual([
      ['bbbbbbb', 'seek time', ['confused'], ''],
      ['bdddddd', null, ['key'], 'Sectors are **512 bytes**.'],
    ])

    // A reload (a fresh app, with an empty cache) reads them back.
    await screen.rerender(<App key="reloaded" />)
    await expect
      .element(screen.getByRole('button', { name: 'Edit your note (#key)' }))
      .toBeVisible()
    await expect.element(screen.getByText('512 bytes')).toBeVisible()
    const tracks = screen.getByText('Tracks hold sectors.')
    await expect.element(tracks).toHaveAttribute('data-annotated', 'true')

    // Notes: filter by confused and jump to it.
    const panel = screen.getByRole('complementary', { name: 'Study panel' })
    await panel.getByRole('tab', { name: 'Notes' }).click()
    await panel.getByRole('button', { name: '#confused 1' }).click()
    const list = panel.getByRole('list', { name: 'Notes, in book order' })
    await expect.element(list.getByText('“seek time”')).toBeVisible()
    await expect.element(list.getByText('Sectors are')).not.toBeInTheDocument()

    // Export what the filter shows, as a file or onto the clipboard.
    await expect.element(panel.getByText('Export notes tagged #confused')).toBeVisible()
    const download = panel.getByRole('link', { name: 'Download .md' })
    await expect.element(download).toHaveAttribute('download')
    expect(download.element().getAttribute('href')).toMatch(
      /\/books\/[^/]+\/study-notes\?tag=confused(&|$)/,
    )
    const writes: string[] = []
    const writeText = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockImplementation(async (text) => {
        writes.push(text)
      })
    await panel.getByRole('button', { name: 'Copy as Markdown' }).click()
    await expect.element(panel.getByText('Copied as Markdown.')).toBeVisible()
    writeText.mockRestore()
    expect(writes).toHaveLength(1)
    expect(writes[0]).toContain('> seek time')
    expect(writes[0]).not.toContain('512 bytes')

    await list.getByRole('button', { name: /seek time/ }).click()
    expect(window.location.hash).toBe(`${SECTION}/bbbbbbb`)
    await expect.element(platter).toHaveClass('reader-cited')

    // An edit that leaves no tag and no note removes the mark.
    await screen.getByRole('button', { name: 'Edit your note (#confused)' }).click()
    editor = screen.getByRole('form', { name: 'Tag or note this paragraph' })
    await editor.getByRole('button', { name: '#confused' }).click()
    await editor.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => api?.annotations.length).toBe(1)
  })

  it('keeps a typed note when its editor closes, and asks before throwing it away', async () => {
    await page.viewport(1440, 900)
    api = install()
    window.location.hash = SECTION
    const screen = await render(<App />)

    await screen.getByText('Tracks hold sectors.').hover()
    await screen
      .getByRole('toolbar', { name: 'Paragraph actions' })
      .getByRole('button', { name: 'Tag' })
      .click()
    let editor = screen.getByRole('form', { name: 'Tag or note this paragraph' })
    const note = editor.getByRole('textbox', { name: 'Note' })
    await note.fill('Half a thought')

    // Escape asks first; keeping it leaves the editor open with the note.
    await userEvent.keyboard('{Escape}')
    const ask = screen.getByRole('alertdialog', { name: 'Discard your changes?' })
    await ask.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(ask).not.toBeInTheDocument()
    await expect.element(note).toHaveValue('Half a thought')

    // Opening another paragraph's editor keeps the first note, offered back under its paragraph.
    await screen.getByText(/A platter has two surfaces/).hover()
    await screen
      .getByRole('toolbar', { name: 'Paragraph actions' })
      .getByRole('button', { name: 'Tag' })
      .click()
    const resume = screen.getByRole('button', { name: 'Resume your unsaved note' })
    await expect.element(resume).toBeVisible()
    await editor.getByRole('button', { name: 'Cancel' }).click()

    // A reload in the same tab keeps it too.
    await screen.rerender(<App key="reloaded" />)
    await screen.getByRole('button', { name: 'Resume your unsaved note' }).click()
    editor = screen.getByRole('form', { name: 'Tag or note this paragraph' })
    await expect
      .element(editor.getByRole('textbox', { name: 'Note' }))
      .toHaveValue('Half a thought')
    expect(api.annotations).toEqual([])

    // Discarding drops it for good.
    await editor.getByRole('button', { name: 'Cancel' }).click()
    await screen
      .getByRole('alertdialog', { name: 'Discard your changes?' })
      .getByRole('button', { name: 'Discard' })
      .click()
    await expect.element(editor).not.toBeInTheDocument()
    await expect
      .element(screen.getByRole('button', { name: 'Resume your unsaved note' }))
      .not.toBeInTheDocument()
    expect(sessionStorage.getItem('corvus-note-drafts')).toBeNull()
  })

  it('resumes a section where it was left, from the server, and saves the new place', async () => {
    await page.viewport(390, 844)
    api = install({
      progress: [
        {
          chapter: 'ch06',
          lastFile: 'ch06/01-disks.md',
          block: 'bf00010',
          opened: ['ch06/01-disks.md'],
          scroll: { 'ch06/01-disks.md': 400 },
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
    })
    window.location.hash = SECTION
    const screen = await render(<App />)
    await expect.element(screen.getByText('More about tracks, part 30.')).toBeInTheDocument()
    const scroller = document.querySelector<HTMLElement>('.reader-scroll')
    await expect.poll(() => scroller?.scrollTop).toBe(400)

    if (!scroller) throw new Error('No reader')
    scroller.scrollTop = 900
    scroller.dispatchEvent(new Event('scroll'))
    await expect.poll(() => api?.progress.get('sp')?.[0]?.scroll['ch06/01-disks.md']).toBe(900)
    expect(api.progress.get('sp')?.[0]?.block).toMatch(/^bf/)
  })

  it('suggests book prompts, with no code wording, in a notebook of books', async () => {
    await page.viewport(1440, 900)
    api = install()
    api.sources.splice(0, 1)
    window.location.hash = '#/n/default/chat'
    const screen = await render(<App />)
    await expect
      .element(screen.getByRole('heading', { level: 1, name: 'My notebook' }))
      .toBeVisible()
    const prompts = screen.getByRole('list', { name: 'Suggested prompts' })
    await expect
      .element(prompts.getByRole('button', { name: 'Walk me through Chapter 1' }))
      .toBeVisible()
    expect(prompts.element().textContent).not.toMatch(/code|repo/i)
  })

  it('opens the chat as a sheet over the book on a phone', async () => {
    await page.viewport(390, 844)
    api = install()
    window.location.hash = SECTION
    const screen = await render(<App />)

    await screen.getByText('Tracks hold sectors.').click()
    await screen
      .getByRole('toolbar', { name: 'Paragraph actions' })
      .getByRole('button', { name: 'Ask' })
      .click()
    const panel = screen.getByRole('complementary', { name: 'Study panel' })
    await expect.element(panel).toBeVisible()
    await expect
      .element(panel.getByRole('list', { name: 'Passages with this question' }))
      .toBeVisible()
    expect(window.location.hash).toBe(SECTION)
  })
  it('follows the chat from the Chat view into the Reader, out again with Expand, and keeps a side chat', async () => {
    await page.viewport(1440, 900)
    api = install({
      threads: [makeThread({ id: 't1', title: 'Where am I in the book?' })],
      messagesByThread: {
        t1: [
          makeMessage({
            id: 1,
            threadId: 't1',
            role: 'assistant',
            content: 'You are at `sp:ch06/01-disks.md#bbbbbbb`.',
          }),
        ],
      },
    })
    window.location.hash = '#/n/default/chat/t1'
    const screen = await render(<App />)

    // Centre to side: a book ref opens the Reader with the same chat beside it.
    await screen.getByRole('button', { name: 'Open sp:ch06/01-disks.md#bbbbbbb' }).click()
    const panel = screen.getByRole('complementary', { name: 'Study panel' })
    await expect
      .element(panel.getByRole('tab', { name: 'Chat' }))
      .toHaveAttribute('aria-selected', 'true')
    const select = panel.getByRole('combobox', { name: 'Side chat' })
    await expect.element(select).toHaveTextContent('Where am I in the book?')

    // Side to centre: Expand opens it in the Chat view, beside the Library.
    await panel.getByRole('button', { name: 'Expand this chat' }).click()
    await expect.poll(() => window.location.hash).toBe('#/n/default/chat/t1')
    await expect.element(screen.getByRole('complementary', { name: 'Library' })).toBeVisible()

    // Back in the Reader the thread is in the companion again.
    window.location.hash = SECTION
    await expect
      .element(panel.getByRole('combobox', { name: 'Side chat' }))
      .toHaveTextContent('Where am I in the book?')

    // A side chat started with + stays while moving between sections.
    await panel.getByRole('button', { name: 'New side chat' }).click()
    await expect
      .element(panel.getByRole('combobox', { name: 'Side chat' }))
      .toHaveTextContent('New chat')
    window.location.hash = '#/n/default/read/sp/ch06/structure'
    await expect.element(screen.getByText('Block groups.')).toBeVisible()
    await expect
      .element(panel.getByRole('combobox', { name: 'Side chat' }))
      .toHaveTextContent('New chat')
  })

  it('sends the question on screen with a turn from the companion beside Review', async () => {
    await page.viewport(1440, 900)
    const sse = createSseStream()
    const quiz = makeQuizArtifact({
      id: 'q1',
      title: 'Disks quiz',
      payload: {
        questions: [
          {
            prompt: 'What moves the head?',
            choices: ['The spindle', 'The actuator arm'],
            answer: 1,
            explanation: 'The arm swings the heads.',
            citations: [],
          },
        ],
      },
    })
    api = install({ artifacts: [quiz], onPostTurn: () => sseResponse(sse.stream) })
    window.location.hash = '#/n/default/review/q1'
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'Start quiz' }).click()
    await screen.getByRole('radio', { name: /The spindle/ }).click()
    await screen.getByRole('button', { name: 'Check' }).click()

    const panel = screen.getByRole('complementary', { name: 'Study panel' })
    await expect.element(panel.getByRole('tab', { name: 'Chat' })).toBeVisible()
    expect(panel.getByRole('tab', { name: 'Notes' }).query()).toBeNull()
    const input = panel.getByRole('textbox', { name: 'Ask Corvus about your study sources' })
    await input.fill('Why is my answer wrong?')
    await panel.getByRole('button', { name: 'Send message' }).click()

    await expect.poll(() => api?.calls.find((c) => c.pathname.endsWith('/turn'))).toBeTruthy()
    const turn = api.calls.find((c) => c.pathname.endsWith('/turn'))
    expect(turn?.body).toMatchObject({
      text: 'Why is my answer wrong?',
      review: { artifactId: 'q1', item: 0, answer: 0, revealed: true },
    })
    sse.close()
  })
})
