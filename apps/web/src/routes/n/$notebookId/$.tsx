import { createFileRoute } from '@tanstack/react-router'
import { toNewChat } from './-toNewChat.ts'

/** Unknown paths inside a notebook open a new chat there. */
export const Route = createFileRoute('/n/$notebookId/$')({ beforeLoad: toNewChat })
