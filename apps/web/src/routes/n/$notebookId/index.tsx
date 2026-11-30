import { createFileRoute } from '@tanstack/react-router'
import { toNewChat } from './-toNewChat.ts'

/** `#/n/:id` opens a new chat there. */
export const Route = createFileRoute('/n/$notebookId/')({ beforeLoad: toNewChat })
