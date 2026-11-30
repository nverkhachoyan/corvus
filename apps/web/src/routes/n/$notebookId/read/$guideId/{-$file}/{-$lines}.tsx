import { createFileRoute } from '@tanstack/react-router'
import { ReaderView } from '../../../../../../features/reader/ReaderView.tsx'
import { parseLines } from '../../../../../../state/route.ts'

/** A guide's contents, one section, or a section at cited lines (`L12-20`), all in one Reader. */
export const Route = createFileRoute('/n/$notebookId/read/$guideId/{-$file}/{-$lines}')({
  component: ReadPage,
})

function ReadPage() {
  const { guideId, file, lines } = Route.useParams()
  return (
    <ReaderView
      guideId={guideId}
      file={file ?? null}
      lines={file && lines ? parseLines(lines) : null}
    />
  )
}
