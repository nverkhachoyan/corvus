import type { DatabaseSync } from 'node:sqlite'
import { getThread } from '../chat/threads.ts'
import { explorerNotebook, explorerUse, getExplorer } from '../explorers.ts'
import { dateIn, type LearnerZone } from '../learner-time.ts'

const NO_STATE =
  "No saved state: the learner hasn't moved a control yet, or the page doesn't save its " +
  'controls (corvus.saveState).'

function renderLine(status: 'ok' | 'errors' | 'empty' | null, errors: number): string {
  if (status === 'ok') return 'Rendered cleanly in the browser.'
  if (status === 'empty') return 'Rendered but drew nothing in the browser.'
  if (status === 'errors') return `Rendered with ${errors === 1 ? 'an error' : `${errors} errors`}.`
  return 'No browser has confirmed a render yet.'
}

/** One explorer as the agent sees it, including where the learner left its controls. */
export function explorerText(
  db: DatabaseSync,
  notebookId: string,
  id: string,
  opts: { includeHtml?: boolean; threadId?: string | null; timeZone?: LearnerZone } = {},
): string {
  const explorer = explorerNotebook(db, id) === notebookId ? getExplorer(db, id) : null
  if (!explorer) throw new Error(`There is no explorer "${id}" in this notebook.`)
  const use = explorerUse(db, id)
  const thread = explorer.threadId ? getThread(db, explorer.threadId) : null
  const where =
    explorer.threadId === null
      ? 'outside a chat'
      : explorer.threadId === opts.threadId
        ? 'in this chat'
        : `in the chat "${thread?.title ?? 'Untitled'}"`
  const lines = [
    `Explorer "${explorer.title}" (id ${explorer.id}), made ${dateIn(new Date(explorer.createdAt), opts.timeZone ?? null)} ${where}.`,
    renderLine(explorer.report?.status ?? null, explorer.report?.errors.length ?? 0),
  ]
  if (use.replacedBy) lines.push(`A newer version replaced it: ${use.replacedBy}.`)
  lines.push(`Caption: ${explorer.caption}`)
  lines.push(
    explorer.cites.length > 0
      ? `Models: ${explorer.cites.join(', ')}`
      : 'Models: no cited passage (general knowledge).',
  )
  if (use.pins.length > 0) lines.push(`Pinned in the Reader under: ${use.pins.join(', ')}`)
  lines.push(
    explorer.state === null
      ? NO_STATE
      : `The learner's saved state (control positions as the page saved them):\n${JSON.stringify(explorer.state)}`,
  )
  if (opts.includeHtml) {
    lines.push(`Html:\n${explorer.html}`)
  } else {
    const kb = Math.max(1, Math.round(Buffer.byteLength(explorer.html, 'utf8') / 1024))
    lines.push(`Html: ${kb} KB, not shown; pass include_html to read how it works.`)
  }
  return lines.join('\n')
}
