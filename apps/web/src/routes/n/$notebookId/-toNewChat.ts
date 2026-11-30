import { redirect } from '@tanstack/react-router'

/** Throws the redirect to a notebook's new chat. Files starting with `-` aren't routes. */
export function toNewChat({ params }: { params: { notebookId: string } }): never {
  throw redirect({
    to: '/n/$notebookId/chat/{-$threadId}',
    params: { notebookId: params.notebookId },
    replace: true,
  })
}
