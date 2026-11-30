import { createFileRoute } from '@tanstack/react-router'
import { NotebookShell } from '../../../app/NotebookShell.tsx'

/** The layout around a notebook's views. */
export const Route = createFileRoute('/n/$notebookId')({ component: NotebookShell })
