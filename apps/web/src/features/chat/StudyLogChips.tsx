import type { ChatEvent } from '@corvus/shared/chat'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { queryErrorMessage } from '../../api/status.ts'
import { useDeleteStudyLogEntry, useUndoStudyLogEntry } from '../../api/studyLog.ts'
import { openStudyLog } from '../../state/studyLog.ts'
import { KIND_ICON } from '../studyLog/kindIcon.ts'
import { ACTION_LABEL, type LoggedEntry, loggedEntries } from '../studyLog/studyLog.logic.ts'

export function StudyLogChips({ events }: { events: readonly ChatEvent[] }) {
  const logged = loggedEntries(events)
  if (logged.length === 0) return null
  return (
    <ul className="log-chips" aria-label="Saved to the study log">
      {logged.map((entry) => (
        <StudyLogChip key={entry.id} entry={entry} />
      ))}
    </ul>
  )
}

function StudyLogChip({ entry }: { entry: LoggedEntry }) {
  const [undone, setUndone] = useState(false)
  const remove = useDeleteStudyLogEntry()
  const revert = useUndoStudyLogEntry()
  const Icon = KIND_ICON[entry.kind]
  const error = remove.error ?? revert.error
  const pending = remove.isPending || revert.isPending

  async function undo(): Promise<void> {
    try {
      if (entry.action === 'created') await remove.mutateAsync(entry.id)
      else await revert.mutateAsync(entry.id)
      setUndone(true)
    } catch {
      // Shown below.
    }
  }

  return (
    <li className="log-chip-item" data-kind={entry.kind} data-undone={undone || undefined}>
      <Icon className="log-chip-icon" size={15} aria-hidden="true" />
      <span className="log-chip-text">
        <span className="log-chip-action">{undone ? 'Undone' : ACTION_LABEL[entry.action]}</span>{' '}
        <span className="log-chip-title">{entry.title}</span>
      </span>
      {!undone && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Edit "${entry.title}"`}
            onClick={() => openStudyLog(entry.id)}
          >
            Edit
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Undo "${entry.title}"`}
            disabled={pending}
            onClick={() => void undo()}
          >
            Undo
          </Button>
        </>
      )}
      {error && (
        <span className="log-chip-error" role="alert">
          {queryErrorMessage(error, 'Couldn’t undo that')}
        </span>
      )}
    </li>
  )
}
