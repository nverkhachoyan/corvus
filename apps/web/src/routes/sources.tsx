import { createFileRoute, redirect } from '@tanstack/react-router'

/** A link from before notebooks: opens in the notebook the migration moved everything into. */
export const Route = createFileRoute('/sources')({
  beforeLoad: () => {
    throw redirect({
      to: '/n/$notebookId/sources',
      params: { notebookId: 'default' },
      replace: true,
    })
  },
})
