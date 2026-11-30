import { createFileRoute } from '@tanstack/react-router'
import { ChatView } from '../../../../features/chat/ChatView.tsx'

/** One route for a new chat and a thread, so creating a thread mid-turn keeps ChatView mounted. */
export const Route = createFileRoute('/n/$notebookId/chat/{-$threadId}')({ component: ChatView })
