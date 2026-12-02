import { createFileRoute } from '@tanstack/react-router'
import { PdfJobView } from '../../../../../features/pdf/PdfJobView.tsx'

/** A book from a PDF in the making (ADR-0018): review its chapters, extract them, add it. */
export const Route = createFileRoute('/n/$notebookId/books/new/$jobId')({ component: PdfJobPage })

function PdfJobPage() {
  const { jobId } = Route.useParams()
  return <PdfJobView jobId={jobId} />
}
