import { createFileRoute, redirect } from '@tanstack/react-router'

/** A link from before notebooks: opens in the notebook the migration moved everything into. */
export const Route = createFileRoute('/review/$artifactId')({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/n/$notebookId/review/$artifactId',
      params: { notebookId: 'default', artifactId: params.artifactId },
      replace: true,
    })
  },
})
