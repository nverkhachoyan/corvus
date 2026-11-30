import { createFileRoute, redirect } from '@tanstack/react-router'

/** A link from before notebooks: opens in the notebook the migration moved everything into. */
export const Route = createFileRoute('/chat/{-$threadId}')({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/n/$notebookId/chat/{-$threadId}',
      params: { notebookId: 'default', threadId: params.threadId },
      replace: true,
    })
  },
})
