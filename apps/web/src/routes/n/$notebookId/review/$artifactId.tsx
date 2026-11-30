import { createFileRoute } from '@tanstack/react-router'
import { ReviewView } from '../../../../features/review/ReviewView.tsx'

export const Route = createFileRoute('/n/$notebookId/review/$artifactId')({
  component: ReviewPage,
})

function ReviewPage() {
  const { artifactId } = Route.useParams()
  return <ReviewView artifactId={artifactId} />
}
