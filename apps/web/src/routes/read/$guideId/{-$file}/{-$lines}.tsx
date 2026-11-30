import { createFileRoute, redirect } from '@tanstack/react-router'

/** A link from before notebooks: opens in the notebook the migration moved everything into. */
export const Route = createFileRoute('/read/$guideId/{-$file}/{-$lines}')({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/n/$notebookId/read/$guideId/{-$file}/{-$lines}',
      params: { notebookId: 'default', ...params },
      replace: true,
    })
  },
})
