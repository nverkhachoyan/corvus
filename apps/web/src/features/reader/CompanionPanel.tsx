import './companion.css'
import { Maximize2, Plus } from 'lucide-react'
import { type ReactNode, useMemo } from 'react'
import { useBook, useBookProgress } from '../../api/books.ts'
import { useThreads } from '../../api/threads.ts'
import { type CompanionTab, useCompanionStore } from '../../state/companion.ts'
import { navigate, useRoute } from '../../state/route.ts'
import { Hint } from '../../ui/Hint.tsx'
import { ChatView } from '../chat/ChatView.tsx'
import { readingContext } from './companion.logic.ts'
import { NotesPanel } from './NotesPanel.tsx'

const TABS: readonly { id: CompanionTab; label: string }[] = [
  { id: 'chat', label: 'Chat' },
  { id: 'notes', label: 'Notes' },
  { id: 'library', label: 'Library' },
]

/** The tabs that head the Reader's side panel. */
export function CompanionTabs() {
  const tab = useCompanionStore((s) => s.tab)
  const setTab = useCompanionStore((s) => s.setTab)
  return (
    <div className="companion-tabs" role="tablist" aria-label="Study panel">
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={`companion-tab-${t.id}`}
          aria-selected={tab === t.id}
          aria-controls="companion-body"
          className="companion-tab"
          onClick={() => setTab(t.id)}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

/**
 * The Reader's side panel (M16): a chat that stays beside the book while you move between
 * sections, your tags and notes on this book, and the Library. Answers' book refs open in the
 * Reader beside it.
 */
export function CompanionPanel({ bookId, library }: { bookId: string; library: ReactNode }) {
  const tab = useCompanionStore((s) => s.tab)
  return (
    <div
      className="companion"
      id="companion-body"
      role="tabpanel"
      aria-labelledby={`companion-tab-${tab}`}
    >
      {tab === 'chat' ? (
        <CompanionChat bookId={bookId} />
      ) : tab === 'notes' ? (
        <NotesPanel bookId={bookId} />
      ) : (
        library
      )}
    </div>
  )
}

function CompanionChat({ bookId }: { bookId: string }) {
  const route = useRoute()
  const book = useBook(bookId).data
  const progress = useBookProgress(bookId).data
  const reading = useMemo(
    () => (route.view === 'book' ? readingContext(route, book, progress) : null),
    [route, book, progress],
  )
  const threadId = useCompanionStore((s) => s.threadId)
  const setThread = useCompanionStore((s) => s.setThread)
  const threads = useThreads().data ?? []
  return (
    <div className="companion-chat">
      <div className="companion-chat-bar">
        <label className="sr-only" htmlFor="companion-thread">
          Chat beside the book
        </label>
        <select
          id="companion-thread"
          className="input input--select companion-thread"
          value={threadId ?? ''}
          onChange={(event) => setThread(event.target.value || null)}
        >
          <option value="">New chat</option>
          {threads.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title?.trim() || 'Untitled'}
            </option>
          ))}
        </select>
        <Hint label="New chat" side="bottom">
          <button
            type="button"
            className="btn btn--ghost btn--icon"
            aria-label="New chat beside the book"
            onClick={() => setThread(null)}
          >
            <Plus size={16} aria-hidden="true" />
          </button>
        </Hint>
        {threadId && (
          <Hint label="Open in Chat" side="bottom" align="end">
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              aria-label="Open this chat in Chat"
              onClick={() => navigate({ view: 'chat', threadId })}
            >
              <Maximize2 size={15} aria-hidden="true" />
            </button>
          </Hint>
        )}
      </div>
      <ChatView embedded={{ threadId, onThreadCreated: setThread, reading }} />
    </div>
  )
}
