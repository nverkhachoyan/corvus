import './companion.css'
import { Maximize2, Plus } from 'lucide-react'
import { lazy, type ReactNode, Suspense, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useBook, useBookProgress } from '../../api/books.ts'
import { useThreads } from '../../api/threads.ts'
import { useCompanionStore, useCompanionThread } from '../../state/companion.ts'
import { navigate, useRoute } from '../../state/route.ts'
import { Hint } from '../../ui/Hint.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import type { ChatEmbedding } from '../chat/ChatView.tsx'
import {
  type CompanionTab,
  type CompanionView,
  companionTabs,
  readingContext,
  shownTab,
} from './companion.logic.ts'

// Each tab's code loads when the tab is first shown (or pointed at), so notebook pages that never
// open the side panel don't download the chat or the markdown renderer.
const loadChatView = () => import('../chat/ChatView.tsx')
const ChatView = lazy(() => loadChatView().then((m) => ({ default: m.ChatView })))
const NotesPanel = lazy(() => import('./NotesPanel.tsx').then((m) => ({ default: m.NotesPanel })))
const TermsPanel = lazy(() => import('./TermsPanel.tsx').then((m) => ({ default: m.TermsPanel })))
const StudyLogPanel = lazy(() =>
  import('../studyLog/StudyLogPanel.tsx').then((m) => ({ default: m.StudyLogPanel })),
)

const TAB_LABELS: Record<CompanionTab, string> = {
  chat: 'Chat',
  notes: 'Notes',
  terms: 'Terms',
  studyLog: 'Study log',
  library: 'Library',
}

function isTab(value: unknown): value is CompanionTab {
  return (
    value === 'chat' ||
    value === 'notes' ||
    value === 'terms' ||
    value === 'studyLog' ||
    value === 'library'
  )
}

export function CompanionTabs({
  view,
  libraryBadge,
}: {
  view: CompanionView
  libraryBadge?: ReactNode
}) {
  const tab = shownTab(
    useCompanionStore((s) => s.tab),
    view,
  )
  const setTab = useCompanionStore((s) => s.setTab)
  return (
    <Tabs
      value={tab}
      onValueChange={(next) => {
        if (isTab(next)) setTab(next)
      }}
    >
      <TabsList variant="line" className="companion-tabs" aria-label="Study panel">
        {companionTabs(view).map((id) => (
          <TabsTrigger
            key={id}
            value={id}
            id={`companion-tab-${id}`}
            aria-controls="companion-body"
            className="companion-tab"
            onPointerEnter={id === 'chat' ? loadChatView : undefined}
            onFocus={id === 'chat' ? loadChatView : undefined}
          >
            {TAB_LABELS[id]}
            {id === 'library' && libraryBadge}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}

export type CompanionPlace =
  | { view: 'book'; bookId: string }
  | { view: 'review' }
  | { view: 'chat' }

export function CompanionPanel({ place, library }: { place: CompanionPlace; library: ReactNode }) {
  const tab = shownTab(
    useCompanionStore((s) => s.tab),
    place.view,
  )
  return (
    <div
      className="companion"
      id="companion-body"
      role="tabpanel"
      aria-labelledby={`companion-tab-${tab}`}
    >
      <Suspense fallback={<StateLine className="notes-state">Loading…</StateLine>}>
        {tab === 'chat' && place.view === 'book' ? (
          <BookChat bookId={place.bookId} />
        ) : tab === 'chat' && place.view === 'review' ? (
          <ReviewChat />
        ) : tab === 'notes' && place.view === 'book' ? (
          <NotesPanel bookId={place.bookId} />
        ) : tab === 'terms' && place.view === 'book' ? (
          <TermsPanel bookId={place.bookId} />
        ) : tab === 'studyLog' ? (
          <StudyLogPanel />
        ) : (
          library
        )}
      </Suspense>
    </div>
  )
}

function BookChat({ bookId }: { bookId: string }) {
  const route = useRoute()
  const book = useBook(bookId).data
  const progress = useBookProgress(bookId).data
  const reading = useMemo(
    () => (route.view === 'book' ? readingContext(route, book, progress) : null),
    [route, book, progress],
  )
  return <CompanionChat beside="book" reading={reading} review={null} />
}

function ReviewChat() {
  const review = useCompanionStore((s) => s.review)
  return <CompanionChat beside="review" reading={null} review={review} />
}

function CompanionChat({
  beside,
  reading,
  review,
}: Pick<ChatEmbedding, 'beside' | 'reading' | 'review'>) {
  const threadId = useCompanionThread()
  const pickThread = useCompanionStore((s) => s.pickThread)
  const threadsQuery = useThreads()
  const threads = threadsQuery.data ?? []
  const hasCurrent = threadId !== null && threads.some((t) => t.id === threadId)
  const threadItems = [
    { value: '', label: 'New chat' },
    ...(threadId && !hasCurrent
      ? [{ value: threadId, label: threadsQuery.isPending ? 'Loading chat…' : 'Current chat' }]
      : []),
    ...threads.map((t) => ({ value: t.id, label: t.title?.trim() || 'Untitled' })),
  ]
  return (
    <div className="companion-chat">
      <div className="companion-chat-bar">
        <Select
          items={threadItems}
          value={threadId ?? ''}
          onValueChange={(value) => pickThread(value || null)}
        >
          <SelectTrigger aria-label="Side chat" className="companion-thread">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start">
            {threadItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Hint label="New chat" side="bottom">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="New side chat"
            onClick={() => pickThread(null)}
          >
            <Plus size={16} aria-hidden="true" />
          </Button>
        </Hint>
        {threadId && (
          <Hint label="Expand" side="bottom" align="end">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Expand this chat"
              onClick={() => navigate({ view: 'chat', threadId })}
            >
              <Maximize2 size={15} aria-hidden="true" />
            </Button>
          </Hint>
        )}
      </div>
      <Suspense fallback={<StateLine className="notes-state">Loading chat…</StateLine>}>
        <ChatView
          embedded={{
            beside,
            threadId,
            onThreadCreated: pickThread,
            onNewChat: () => pickThread(null),
            reading,
            review,
          }}
        />
      </Suspense>
    </div>
  )
}
