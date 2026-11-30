import { createFileRoute } from '@tanstack/react-router'
import { useStatus } from '../../../../../../../api/status.ts'
import { BookView } from '../../../../../../../features/reader/BookView.tsx'
import { ReaderView } from '../../../../../../../features/reader/ReaderView.tsx'
import { readRoute } from '../../../../../../../state/route.ts'

/**
 * The Reader: a book's chapter contents, a section, or a section at a block or cited lines
 * (ADR-0013). Until guides go, a guide's contents and sections open here too.
 */
export const Route = createFileRoute('/n/$notebookId/read/$bookId/{-$chapter}/{-$section}/{-$at}')({
  component: ReadPage,
})

function ReadPage() {
  const { bookId, chapter, section, at } = Route.useParams()
  const route = readRoute(bookId, chapter, section, at)
  const kind = useStatus().data?.sources.find((s) => s.id === bookId)?.kind
  if (route.view === 'book') {
    return (
      <BookView
        bookId={route.bookId}
        chapter={route.chapter}
        section={route.section}
        at={route.at}
      />
    )
  }
  // A book without a chapter opens its first one.
  if (kind === 'book') return <BookView bookId={bookId} chapter={null} section={null} at={null} />
  if (route.view !== 'read') return null
  return <ReaderView guideId={route.guideId} file={route.file} lines={route.lines} />
}
