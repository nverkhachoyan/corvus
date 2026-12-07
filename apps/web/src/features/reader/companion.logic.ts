import type { BookDto, ReadingProgressDto } from '@corvus/shared/books'
import type { ReadingContext } from '@corvus/shared/chat'
import type { BookAt } from '../../state/route.ts'
import { sectionSlug } from './book.logic.ts'

/**
 * What the Reader has open, for the side chat's turns (M17): the book and chapter, the section's
 * file, and the paragraph in view (the one a link landed on, else the one at the top of the
 * screen when the reader last scrolled there). Null off a chapter.
 */
export function readingContext(
  place: { bookId: string; chapter: string | null; section: string | null; at: BookAt | null },
  book: BookDto | undefined,
  progress: readonly ReadingProgressDto[] | undefined,
): ReadingContext | null {
  const chapter = book?.chapters.find((c) => c.id === place.chapter)
  if (!chapter) return null
  const file = place.section
    ? (chapter.sections.find((s) => sectionSlug(s.file) === place.section)?.file ?? null)
    : null
  const saved = progress?.find((p) => p.chapter === chapter.id)
  const block =
    place.at && 'block' in place.at
      ? place.at.block
      : file && saved?.lastFile === file
        ? saved.block
        : null
  return { bookId: place.bookId, chapter: chapter.id, section: file, block }
}

export type CompanionTab = 'chat' | 'notes' | 'studyLog' | 'library'

/** The views the side panel sits beside. Beside Chat it has no chat of its own. */
export type CompanionView = 'book' | 'review' | 'chat'

/**
 * Which chat the companion shows (M18): the last chat open in the Chat view, unless one was
 * picked or started in the panel since. `null` threads are a new, unsaved chat.
 */
export type CompanionThreadState = {
  /** The thread last open in the Chat view. */
  chatThreadId: string | null
  /** A thread picked or started in the panel since then, which wins until the next Chat visit. */
  picked: { threadId: string | null } | null
  /** The Chat view was open since the companion last showed: show the Chat tab next time. */
  fromChat: boolean
}

export const INITIAL_COMPANION_THREAD: CompanionThreadState = {
  chatThreadId: null,
  picked: null,
  fromChat: false,
}

export function companionThread(state: CompanionThreadState): string | null {
  return state.picked ? state.picked.threadId : state.chatThreadId
}

/** The Chat view shows `threadId` (null: a new chat). The companion follows it from now on. */
export function visitChat(
  state: CompanionThreadState,
  threadId: string | null,
): CompanionThreadState {
  if (state.chatThreadId === threadId && state.picked === null && state.fromChat) return state
  return { chatThreadId: threadId, picked: null, fromChat: true }
}

/** A chat picked in the panel's select, started with its +, or created by its first message. */
export function pickInPanel(
  state: CompanionThreadState,
  threadId: string | null,
): CompanionThreadState {
  return { ...state, picked: { threadId } }
}

/**
 * The Reader or Review opens with the companion beside it: coming from the Chat view, the Chat
 * tab shows the thread you were in; otherwise the tab stays as it was.
 */
export function enterCompanion(
  state: CompanionThreadState,
  tab: CompanionTab,
): { state: CompanionThreadState; tab: CompanionTab } {
  if (!state.fromChat) return { state, tab }
  return { state: { ...state, fromChat: false }, tab: 'chat' }
}

/** The companion's tabs beside a view: Notes only in the Reader, where it has a book. */
export function companionTabs(view: CompanionView): readonly CompanionTab[] {
  if (view === 'book') return ['chat', 'notes', 'studyLog', 'library']
  if (view === 'review') return ['chat', 'studyLog', 'library']
  return ['library', 'studyLog']
}

/** The tab that shows beside a view: one it doesn't have falls back to the view's first. */
export function shownTab(tab: CompanionTab, view: CompanionView): CompanionTab {
  const tabs = companionTabs(view)
  return tabs.includes(tab) ? tab : (tabs[0] ?? 'library')
}
