import type { BookDto, ReadingProgressDto } from '@corvus/shared/books'
import type { ReadingContext } from '@corvus/shared/chat'
import type { BookAt } from '../../state/route.ts'
import { sectionSlug } from './book.logic.ts'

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

export type CompanionTab = 'chat' | 'notes' | 'terms' | 'studyLog' | 'library'

export type CompanionView = 'book' | 'review' | 'chat'

export type CompanionThreadState = {
  chatThreadId: string | null
  picked: { threadId: string | null } | null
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

export function visitChat(
  state: CompanionThreadState,
  threadId: string | null,
): CompanionThreadState {
  if (state.chatThreadId === threadId && state.picked === null && state.fromChat) return state
  return { chatThreadId: threadId, picked: null, fromChat: true }
}

export function pickInPanel(
  state: CompanionThreadState,
  threadId: string | null,
): CompanionThreadState {
  return { ...state, picked: { threadId } }
}

export function enterCompanion(
  state: CompanionThreadState,
  tab: CompanionTab,
): { state: CompanionThreadState; tab: CompanionTab } {
  if (!state.fromChat) return { state, tab }
  return { state: { ...state, fromChat: false }, tab: 'chat' }
}

export function companionTabs(view: CompanionView): readonly CompanionTab[] {
  if (view === 'book') return ['chat', 'notes', 'terms', 'studyLog', 'library']
  if (view === 'review') return ['chat', 'studyLog', 'library']
  return ['library', 'studyLog']
}

export function shownTab(tab: CompanionTab, view: CompanionView): CompanionTab {
  const tabs = companionTabs(view)
  return tabs.includes(tab) ? tab : (tabs[0] ?? 'library')
}
