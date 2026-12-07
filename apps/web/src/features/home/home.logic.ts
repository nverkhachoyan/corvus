import type { NotebookDto } from '@corvus/shared/notebooks'
import { formatRelativeTime } from '../../lib/time.ts'

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/** "3 sources · 26 chats · 2 in the library": what a notebook holds, leaving out what's empty. */
export function notebookContents(notebook: NotebookDto): string {
  const parts = [
    notebook.sources > 0 ? count(notebook.sources, 'source', 'sources') : null,
    notebook.chats > 0 ? count(notebook.chats, 'chat', 'chats') : null,
    notebook.artifacts > 0 ? `${notebook.artifacts} in the library` : null,
  ].filter((p): p is string => p !== null)
  return parts.length > 0 ? parts.join(' · ') : 'Empty'
}

/** "Active 2h ago", or "Created …" for a notebook nothing has happened in yet. */
export function notebookActivity(notebook: NotebookDto, nowMs: number = Date.now()): string {
  const empty = notebook.chats === 0 && notebook.artifacts === 0
  return `${empty ? 'Created' : 'Active'} ${formatRelativeTime(notebook.updatedAt, nowMs)}`
}
