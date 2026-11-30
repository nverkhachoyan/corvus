import { createFileRoute } from '@tanstack/react-router'
import { SourcesView } from '../../../features/sources/SourcesView.tsx'

export const Route = createFileRoute('/n/$notebookId/sources')({ component: SourcesView })
