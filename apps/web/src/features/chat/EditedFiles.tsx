import './edited-files.css'
import type { ChatEvent } from '@corvus/shared/chat'
import type { SourceEditDto } from '@corvus/shared/sources'
import { FilePen, FilePlus } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useSourceEdit, useThreadSourceEdits, useUndoSourceEdit } from '../../api/sourceEdits.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { LineDiff } from '../diff/LineDiff.tsx'
import { lineDiff } from '../diff/lineDiff.logic.ts'
import { RefChip } from '../files/RefChip.tsx'
import {
  editsByFile,
  type FileEdits,
  groupVerb,
  idsToUndo,
  reportedEdits,
} from './sourceEdits.logic.ts'

/** The files the agent edited in an answer: one row each, with its diff and Undo. */
export function EditedFiles({
  events,
  threadId,
  onSelectRef,
}: {
  events: readonly ChatEvent[]
  threadId: string | null
  onSelectRef: (ref: string) => void
}) {
  const groups = editsByFile(reportedEdits(events))
  const known = useThreadSourceEdits(threadId, groups.length > 0).data
  if (groups.length === 0) return null
  return (
    <ul className="edited-files" aria-label="Files the agent edited">
      {groups.map((group) => (
        <EditedFile key={group.file} group={group} known={known} onSelectRef={onSelectRef} />
      ))}
    </ul>
  )
}

function EditedFile({
  group,
  known,
  onSelectRef,
}: {
  group: FileEdits
  /** The thread's edits as the server has them, to tell which are undone. */
  known: readonly SourceEditDto[] | undefined
  onSelectRef: (ref: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [undoneHere, setUndoneHere] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const undo = useUndoSourceEdit()
  const isUndone = undoneHere || idsToUndo(group, known).length === 0
  const Icon = group.created ? FilePlus : FilePen

  async function undoAll(): Promise<void> {
    setError(null)
    try {
      for (const id of idsToUndo(group, known)) await undo.mutateAsync(id)
      setUndoneHere(true)
    } catch (err) {
      setError(err)
    }
  }

  return (
    <li className="edited-file" data-undone={isUndone || undefined}>
      <div className="edited-file-row">
        <Icon className="edited-file-icon" size={15} aria-hidden="true" />
        <span className="edited-file-text">
          <span className="edited-file-verb">{isUndone ? 'Undone' : groupVerb(group)}</span>{' '}
          <RefChip refString={group.ref} active={false} onSelect={onSelectRef} />
          <span className="edited-file-stats">
            <span className="edited-file-added">+{group.added}</span>{' '}
            <span className="edited-file-removed">−{group.removed}</span>
          </span>
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? 'Hide diff' : 'Diff'}
        </Button>
        {!isUndone && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Undo the edits to ${group.file}`}
            disabled={undo.isPending}
            onClick={() => void undoAll()}
          >
            Undo
          </Button>
        )}
      </div>
      {open && <EditDiff group={group} />}
      {error !== null && (
        <p className="edited-file-error" role="alert">
          {queryErrorMessage(error, 'Couldn’t undo that')}
        </p>
      )}
    </li>
  )
}

/** The file from before the first edit to after the last one. */
function EditDiff({ group }: { group: FileEdits }) {
  const firstId = group.edits[0]?.id ?? ''
  const lastId = group.edits.at(-1)?.id ?? ''
  const first = useSourceEdit(firstId, true)
  const last = useSourceEdit(lastId, lastId !== firstId)
  const after = lastId === firstId ? first.data : last.data
  const error = first.error ?? last.error
  if (error) {
    return (
      <p className="edited-file-error" role="alert">
        {queryErrorMessage(error, 'Couldn’t load the diff')}
      </p>
    )
  }
  if (!first.data || !after) return <p className="edited-file-loading">Loading diff…</p>
  return <LineDiff lines={lineDiff(first.data.before ?? '', after.after, 2)} />
}
