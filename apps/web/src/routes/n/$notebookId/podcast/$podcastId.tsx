import { createFileRoute } from '@tanstack/react-router'
import { PodcastView } from '../../../../features/podcasts/PodcastView.tsx'

export const Route = createFileRoute('/n/$notebookId/podcast/$podcastId')({
  component: PodcastPage,
})

function PodcastPage() {
  const { podcastId } = Route.useParams()
  return <PodcastView podcastId={podcastId} />
}
