import { createFileRoute } from '@tanstack/react-router'
import { BookView } from '../../../../../../../features/reader/BookView.tsx'
import { parseBookAt } from '../../../../../../../state/route.ts'

/**
 * The Reader (ADR-0013): a book's chapter contents, a section, or a section at a block or cited
 * lines. Without a chapter it opens the book's first.
 */
export const Route = createFileRoute('/n/$notebookId/read/$bookId/{-$chapter}/{-$section}/{-$at}')({
  component: ReadPage,
})

function ReadPage() {
  const { bookId, chapter, section, at } = Route.useParams()
  return (
    <BookView
      bookId={bookId}
      chapter={chapter ?? null}
      section={(chapter && section) || null}
      at={chapter && section && at ? parseBookAt(at) : null}
    />
  )
}
