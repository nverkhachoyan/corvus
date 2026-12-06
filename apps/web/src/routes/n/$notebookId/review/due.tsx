import { createFileRoute } from '@tanstack/react-router'
import { DueQueueStudy } from '../../../../features/review/DueQueueStudy.tsx'

export const Route = createFileRoute('/n/$notebookId/review/due')({
  component: DueQueuePage,
})

function DueQueuePage() {
  return <DueQueueStudy />
}
