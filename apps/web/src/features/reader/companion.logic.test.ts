import type { BookDto, ReadingProgressDto } from '@corvus/shared/books'
import { describe, expect, it } from 'vitest'
import {
  companionTabs,
  companionThread,
  enterCompanion,
  INITIAL_COMPANION_THREAD,
  pickInPanel,
  readingContext,
  shownTab,
  visitChat,
} from './companion.logic.ts'

const BOOK: BookDto = {
  id: 'sp',
  title: 'Book',
  author: '',
  fromPdf: false,
  chapters: [
    {
      id: 'ch06',
      title: 'Chapter 6',
      block: 'b1',
      pages: null,
      front: 'ch06/00-front.md',
      sections: [
        {
          file: 'ch06/01-disks.md',
          slug: 'disks',
          title: 'Disks',
          block: 'b2',
          pages: null,
          anchors: [],
        },
      ],
    },
  ],
}

const PROGRESS: ReadingProgressDto[] = [
  {
    chapter: 'ch06',
    lastFile: 'ch06/01-disks.md',
    block: 'b9',
    opened: ['ch06/01-disks.md'],
    scroll: {},
    updatedAt: '2026-12-01T00:00:00Z',
  },
]

const at = (section: string | null, block?: string) => ({
  bookId: 'sp',
  chapter: 'ch06',
  section,
  at: block ? { block } : null,
})

describe('readingContext', () => {
  it('names the open section and the paragraph at the top of the screen', () => {
    expect(readingContext(at('disks'), BOOK, PROGRESS)).toEqual({
      bookId: 'sp',
      chapter: 'ch06',
      section: 'ch06/01-disks.md',
      block: 'b9',
    })
  })

  it('prefers the paragraph a link landed on', () => {
    expect(readingContext(at('disks', 'b5'), BOOK, PROGRESS)?.block).toBe('b5')
  })

  it('has no section or paragraph on a chapter’s contents page, and nothing off a chapter', () => {
    expect(readingContext(at(null), BOOK, PROGRESS)).toEqual({
      bookId: 'sp',
      chapter: 'ch06',
      section: null,
      block: null,
    })
    expect(readingContext({ ...at(null), chapter: null }, BOOK, PROGRESS)).toBeNull()
    expect(readingContext(at('disks'), undefined, PROGRESS)).toBeNull()
  })
})

describe('the companion thread (M18)', () => {
  it('follows the last chat open in the Chat view, a new chat included', () => {
    let state = visitChat(INITIAL_COMPANION_THREAD, 't1')
    expect(companionThread(state)).toBe('t1')
    state = visitChat(state, null)
    expect(companionThread(state)).toBeNull()
  })

  it('keeps a chat picked or started in the panel until the Chat view opens again', () => {
    let state = visitChat(INITIAL_COMPANION_THREAD, 't1')
    state = pickInPanel(state, null)
    expect(companionThread(state)).toBeNull()
    state = pickInPanel(state, 't9')
    expect(companionThread(state)).toBe('t9')
    // Moving between the Reader and Review keeps the pick.
    state = enterCompanion(state, 'notes').state
    expect(companionThread(state)).toBe('t9')
    // Expand (or any visit to the Chat view) hands the thread back to the rule.
    state = visitChat(state, 't9')
    expect(companionThread(state)).toBe('t9')
    state = visitChat(state, 't2')
    expect(companionThread(state)).toBe('t2')
  })

  it('shows the Chat tab once after coming from the Chat view, and leaves the tab alone after', () => {
    const fromChat = visitChat(INITIAL_COMPANION_THREAD, 't1')
    const entered = enterCompanion(fromChat, 'library')
    expect(entered.tab).toBe('chat')
    expect(enterCompanion(entered.state, 'notes').tab).toBe('notes')
    expect(enterCompanion(INITIAL_COMPANION_THREAD, 'library').tab).toBe('library')
  })

  it('has Notes only beside the Reader, and falls back to Chat elsewhere', () => {
    expect(companionTabs('book')).toEqual(['chat', 'notes', 'terms', 'studyLog', 'library'])
    expect(companionTabs('review')).toEqual(['chat', 'studyLog', 'library'])
    expect(companionTabs('chat')).toEqual(['library', 'studyLog'])
    expect(shownTab('chat', 'chat')).toBe('library')
    expect(shownTab('studyLog', 'chat')).toBe('studyLog')
    expect(shownTab('notes', 'review')).toBe('chat')
    expect(shownTab('library', 'review')).toBe('library')
    expect(shownTab('notes', 'book')).toBe('notes')
    expect(shownTab('terms', 'book')).toBe('terms')
    expect(shownTab('terms', 'review')).toBe('chat')
  })
})
