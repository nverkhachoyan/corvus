import './study-log.css'
import { shortRefLabel } from '@corvus/client/refs'
import type { StudyLogEntryDto, StudyLogKind, StudyLogStatus } from '@corvus/shared/study-log'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import {
  useCreateStudyLogEntry,
  useDeleteStudyLogEntry,
  useStudyLog,
  useUpdateStudyLogEntry,
} from '../../api/studyLog.ts'
import { confirm } from '../../state/confirm.ts'
import { NEW_ENTRY, useStudyLogStore } from '../../state/studyLog.ts'
import { ChoiceGroup } from '../../ui/ChoiceGroup.tsx'
import { Hint } from '../../ui/Hint.tsx'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { useOpenRef } from '../reader/useOpenRef.ts'
import { KIND_ICON } from './kindIcon.ts'
import {
  draftErrors,
  draftFromEntry,
  draftRequest,
  type EntryDraft,
  entryPlace,
  filterEntries,
  KIND_LABEL,
  kindCounts,
  MAX_BODY,
  MAX_TITLE,
  NO_FILTER,
  newDraft,
  nextStatus,
  STATUS_LABEL,
  type StudyLogFilter,
  statusesFor,
  withKind,
} from './studyLog.logic.ts'

const KINDS: readonly StudyLogKind[] = ['misconception', 'exercise', 'insight', 'decision']
const PLURAL: Record<StudyLogKind, string> = {
  misconception: 'Misconceptions',
  insight: 'Insights',
  exercise: 'Exercises',
  decision: 'Decisions',
}

export function StudyLogPanel() {
  const query = useStudyLog()
  const editing = useStudyLogStore((s) => s.editing)
  const edit = useStudyLogStore((s) => s.edit)
  const [filter, setFilter] = useState<StudyLogFilter>(NO_FILTER)
  const all = query.data ?? []
  const shown = useMemo(() => filterEntries(all, filter), [all, filter])
  const counts = kindCounts(all)
  const editedEntry = editing && editing !== NEW_ENTRY ? all.find((e) => e.id === editing) : null

  // An entry opened from a chat chip shows even when the filters would hide it.
  const list =
    editedEntry && !shown.some((e) => e.id === editedEntry.id) ? [editedEntry, ...shown] : shown

  if (query.error) {
    return (
      <StateLine className="study-log-state" error onRetry={() => void query.refetch()}>
        {queryErrorMessage(query.error, 'Couldn’t load the study log')}
      </StateLine>
    )
  }
  if (query.isPending) {
    return <StateLine className="study-log-state">Loading the study log…</StateLine>
  }

  const hasActiveFilter =
    filter.q.trim().length > 0 || filter.kind !== null || filter.status !== null

  return (
    <div className="study-log">
      {all.length > 0 && (
        <search className="study-log-filters">
          <form onSubmit={(e) => e.preventDefault()}>
            <Label htmlFor="study-log-q" className="sr-only">
              Search the study log
            </Label>
            <Input
              id="study-log-q"
              type="search"
              className="study-log-search"
              placeholder="Search"
              value={filter.q}
              autoComplete="off"
              onChange={(e) => setFilter({ ...filter, q: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && filter.q) {
                  e.preventDefault()
                  e.stopPropagation()
                  setFilter({ ...filter, q: '' })
                }
              }}
            />
          </form>
          <fieldset className="study-log-chips">
            <legend className="sr-only">Kind</legend>
            <button
              type="button"
              className="study-log-chip"
              aria-pressed={filter.kind === null}
              onClick={() => setFilter({ ...filter, kind: null, status: null })}
            >
              All <span className="tabular">{all.length}</span>
            </button>
            {KINDS.filter((k) => counts[k] > 0).map((k) => (
              <button
                key={k}
                type="button"
                className="study-log-chip"
                aria-pressed={filter.kind === k}
                onClick={() =>
                  setFilter({ ...filter, kind: filter.kind === k ? null : k, status: null })
                }
              >
                {PLURAL[k]} <span className="tabular">{counts[k]}</span>
              </button>
            ))}
          </fieldset>
          {filter.kind && statusesFor(filter.kind).length > 0 && (
            <fieldset className="study-log-chips">
              <legend className="sr-only">Status</legend>
              {statusesFor(filter.kind).map((s) => (
                <button
                  key={s}
                  type="button"
                  className="study-log-chip"
                  aria-pressed={filter.status === s}
                  onClick={() => setFilter({ ...filter, status: filter.status === s ? null : s })}
                >
                  {STATUS_LABEL[s]}
                </button>
              ))}
            </fieldset>
          )}
        </search>
      )}

      {editing === NEW_ENTRY ? (
        <EntryEditor entry={null} onDone={() => edit(null)} />
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="study-log-add"
          onClick={() => edit(NEW_ENTRY)}
        >
          <Plus data-icon="inline-start" aria-hidden="true" />
          Add an entry
        </Button>
      )}

      {all.length === 0 ? (
        <StateLine className="study-log-state">
          What you struggle with, work out and decide in chats shows up here.
        </StateLine>
      ) : list.length === 0 ? (
        <StateLine className="study-log-state">
          Nothing matches.
          {hasActiveFilter && (
            <>
              {' '}
              <button
                type="button"
                className="study-log-clear-link"
                onClick={() => setFilter(NO_FILTER)}
              >
                Clear filters
              </button>
            </>
          )}
        </StateLine>
      ) : (
        <ul className="study-log-list" aria-label="Study log">
          {list.map((entry) =>
            entry.id === editing ? (
              <li key={entry.id}>
                <EntryEditor entry={entry} onDone={() => edit(null)} />
              </li>
            ) : (
              <EntryItem key={entry.id} entry={entry} onEdit={() => edit(entry.id)} />
            ),
          )}
        </ul>
      )}
    </div>
  )
}

function EntryItem({ entry, onEdit }: { entry: StudyLogEntryDto; onEdit: () => void }) {
  const update = useUpdateStudyLogEntry()
  const remove = useDeleteStudyLogEntry()
  const openRef = useOpenRef()
  const sourceIds = useStatus().data?.sources.map((s) => s.id) ?? []
  const Icon = KIND_ICON[entry.kind]
  const next = nextStatus(entry.status)
  const place = entryPlace(entry)
  const error = update.error ?? remove.error

  async function handleDelete(): Promise<void> {
    const ok = await confirm({
      title: `Delete "${entry.title}"?`,
      description: 'It leaves the study log, and later chats no longer see it.',
      confirmLabel: 'Delete',
      destructive: true,
    })
    if (ok) remove.mutate(entry.id)
  }

  return (
    <li className="study-log-item" data-kind={entry.kind} data-status={entry.status ?? undefined}>
      <div className="study-log-item-head">
        <Icon className="study-log-kind" size={16} aria-hidden="true" />
        <span className="sr-only">{KIND_LABEL[entry.kind]}: </span>
        <span className="study-log-title">{entry.title}</span>
        {entry.status && next && (
          <Hint label={`Mark ${STATUS_LABEL[next].toLowerCase()}`} side="top" align="end">
            <button
              type="button"
              className="study-log-status"
              data-status={entry.status}
              aria-label={`${STATUS_LABEL[entry.status]}: mark ${STATUS_LABEL[next].toLowerCase()}`}
              disabled={update.isPending}
              onClick={() => update.mutate({ id: entry.id, body: { status: next } })}
            >
              {STATUS_LABEL[entry.status]}
            </button>
          </Hint>
        )}
      </div>
      {place && <span className="study-log-place">{place}</span>}
      {entry.body && (
        <Markdown
          className="study-log-body"
          content={entry.body}
          sourceIds={sourceIds}
          activeRef={null}
          onSelectRef={openRef}
        />
      )}
      <div className="study-log-item-foot">
        {entry.refs.length > 0 && (
          <ul className="study-log-refs" aria-label="Cited">
            {entry.refs.map((ref) => (
              <li key={ref}>
                <button
                  type="button"
                  className="study-log-ref mono"
                  title={ref}
                  onClick={() => openRef(ref)}
                >
                  {shortRefLabel(ref)}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="study-log-actions">
          <Hint label="Edit" side="top">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Edit "${entry.title}"`}
              onClick={onEdit}
            >
              <Pencil aria-hidden="true" />
            </Button>
          </Hint>
          <Hint label="Delete" side="top" align="end">
            <Button
              type="button"
              variant="ghost-destructive"
              size="icon-sm"
              aria-label={`Delete "${entry.title}"`}
              onClick={() => void handleDelete()}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </Hint>
        </div>
      </div>
      {error && <StateLine error>{queryErrorMessage(error, 'Couldn’t save that')}</StateLine>}
    </li>
  )
}

function EntryEditor({ entry, onDone }: { entry: StudyLogEntryDto | null; onDone: () => void }) {
  const [draft, setDraft] = useState<EntryDraft>(() => (entry ? draftFromEntry(entry) : newDraft()))
  const [submitted, setSubmitted] = useState(false)
  const create = useCreateStudyLogEntry()
  const update = useUpdateStudyLogEntry()
  const titleRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const errors = submitted ? draftErrors(draft) : {}
  const serverError = create.error ?? update.error
  const id = entry?.id ?? 'new'
  const statuses = statusesFor(draft.kind)

  useEffect(() => {
    formRef.current?.scrollIntoView({ block: 'nearest' })
    if (!window.matchMedia('(pointer: coarse)').matches) {
      titleRef.current?.focus()
    }
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setSubmitted(true)
    if (Object.keys(draftErrors(draft)).length > 0) {
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
      return
    }
    const body = draftRequest(draft)
    try {
      if (entry) await update.mutateAsync({ id: entry.id, body })
      else await create.mutateAsync({ kind: draft.kind, ...body })
      onDone()
    } catch {
      // Shown through serverError.
    }
  }

  return (
    <form
      ref={formRef}
      className="study-log-editor"
      aria-label={entry ? `Edit "${entry.title}"` : 'New study log entry'}
      onSubmit={(e) => void handleSubmit(e)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onDone()
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          formRef.current?.requestSubmit()
        }
      }}
    >
      {!entry && (
        <ChoiceGroup
          name={`sl-kind-${id}`}
          legend="Kind"
          value={draft.kind}
          onChange={(kind) => setDraft(withKind(draft, kind))}
          options={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
        />
      )}
      <div className="study-log-field">
        <Label htmlFor={`sl-title-${id}`} className="study-log-label">
          Title
        </Label>
        <Input
          id={`sl-title-${id}`}
          ref={titleRef}
          value={draft.title}
          maxLength={MAX_TITLE + 40}
          aria-invalid={errors.title ? true : undefined}
          aria-describedby={errors.title ? `sl-title-err-${id}` : undefined}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
        {errors.title && (
          <span id={`sl-title-err-${id}`} className="study-log-error">
            {errors.title}
          </span>
        )}
      </div>
      {draft.kind === 'exercise' && (
        <div className="study-log-field">
          <Label htmlFor={`sl-exercise-${id}`} className="study-log-label">
            Exercise
          </Label>
          <Input
            id={`sl-exercise-${id}`}
            value={draft.exercise}
            placeholder="5.2"
            autoComplete="off"
            aria-invalid={errors.exercise ? true : undefined}
            aria-describedby={errors.exercise ? `sl-exercise-err-${id}` : undefined}
            onChange={(e) => setDraft({ ...draft, exercise: e.target.value })}
          />
          {errors.exercise && (
            <span id={`sl-exercise-err-${id}`} className="study-log-error">
              {errors.exercise}
            </span>
          )}
        </div>
      )}
      {statuses.length > 0 && draft.status && (
        <ChoiceGroup<StudyLogStatus>
          name={`sl-status-${id}`}
          legend="Status"
          value={draft.status}
          onChange={(status) => setDraft({ ...draft, status })}
          options={statuses.map((s) => ({ value: s, label: STATUS_LABEL[s] }))}
        />
      )}
      <div className="study-log-field">
        <Label htmlFor={`sl-body-${id}`} className="study-log-label">
          Notes
        </Label>
        <Textarea
          id={`sl-body-${id}`}
          rows={3}
          value={draft.body}
          aria-invalid={errors.body ? true : undefined}
          aria-describedby={`sl-body-help-${id}`}
          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
        />
        <span
          id={`sl-body-help-${id}`}
          className={errors.body ? 'study-log-error' : 'study-log-help'}
        >
          {errors.body ?? `${draft.body.trim().length}/${MAX_BODY}`}
        </span>
      </div>
      <div className="study-log-field">
        <Label htmlFor={`sl-chapter-${id}`} className="study-log-label">
          Chapter
        </Label>
        <Input
          id={`sl-chapter-${id}`}
          value={draft.chapter}
          placeholder="5"
          autoComplete="off"
          onChange={(e) => setDraft({ ...draft, chapter: e.target.value })}
        />
      </div>
      <div className="study-log-field">
        <Label htmlFor={`sl-refs-${id}`} className="study-log-label">
          Refs
        </Label>
        <Textarea
          id={`sl-refs-${id}`}
          rows={2}
          className="mono"
          value={draft.refs}
          placeholder="book:ch05/01-io.md#L10-20"
          aria-describedby={`sl-refs-help-${id}`}
          onChange={(e) => setDraft({ ...draft, refs: e.target.value })}
        />
        <span id={`sl-refs-help-${id}`} className="study-log-help">
          One per line.
        </span>
      </div>
      {serverError && (
        <StateLine error>{queryErrorMessage(serverError, 'Couldn’t save that')}</StateLine>
      )}
      <div className="study-log-editor-foot">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending || update.isPending}>
          {entry ? 'Save changes' : 'Add to study log'}
        </Button>
      </div>
    </form>
  )
}
