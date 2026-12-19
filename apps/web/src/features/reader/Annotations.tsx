import './annotation.css'
import type { AnnotationDto } from '@corvus/shared/books'
import { type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  useCreateAnnotation,
  useDeleteAnnotation,
  useUpdateAnnotation,
} from '../../api/annotations.ts'
import { useStatus } from '../../api/status.ts'
import { modKey } from '../../lib/platform.ts'
import { confirm } from '../../state/confirm.ts'
import { dropNoteDraft, keepNoteDraft, useNoteDraftsStore } from '../../state/noteDrafts.ts'
import { Hint } from '../../ui/Hint.tsx'
import { Markdown } from '../../ui/Markdown.tsx'
import {
  type NoteDraftPlace,
  noteDraftChanged,
  noteDraftKey,
  PRESET_TAGS,
  quoteSpan,
  saveStep,
  typedTag,
} from './annotate.logic.ts'
import { useOpenRef } from './useOpenRef.ts'

export type AnnotationEdit = { block: string; quote: string | null; id: string | null }

const HIGHLIGHT = 'corvus-annotation'

export function useAnnotationMarks(
  bodyRef: RefObject<HTMLElement | null>,
  byBlock: ReadonlyMap<string, readonly AnnotationDto[]>,
): void {
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const ranges: Range[] = []
    for (const el of body.querySelectorAll<HTMLElement>('[data-block]')) {
      const marks = byBlock.get(el.dataset.block ?? '')
      if (!marks) {
        el.removeAttribute('data-annotated')
        continue
      }
      el.dataset.annotated = 'true'
      const texts: Text[] = []
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node instanceof Text) texts.push(node)
      }
      for (const mark of marks) {
        const span = mark.quote
          ? quoteSpan(
              texts.map((t) => t.data),
              mark.quote,
            )
          : null
        const start = span ? texts[span.start.piece] : undefined
        const end = span ? texts[span.end.piece] : undefined
        if (!span || !start || !end) continue
        const range = document.createRange()
        range.setStart(start, span.start.offset)
        range.setEnd(end, span.end.offset)
        ranges.push(range)
      }
    }
    if (!('highlights' in CSS)) return
    CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges))
    return () => {
      CSS.highlights.delete(HIGHLIGHT)
    }
  })
}

export function AnnotationList({
  marks,
  onEdit,
}: {
  marks: readonly AnnotationDto[]
  onEdit: (edit: AnnotationEdit) => void
}) {
  const sourceIds = useStatus().data?.sources.map((s) => s.id) ?? []
  const openRef = useOpenRef()
  return (
    <ul className="annotations" aria-label="Your notes on this paragraph">
      {marks.map((mark) => (
        <li key={mark.id} className="annotation">
          <button
            type="button"
            className="annotation-head"
            aria-label={`Edit your note${mark.tags.length ? ` (${mark.tags.map((t) => `#${t}`).join(' ')})` : ''}`}
            onClick={() => onEdit({ block: mark.block, quote: mark.quote, id: mark.id })}
          >
            {mark.tags.map((t) => (
              <span key={t} className="annotation-chip">
                #{t}
              </span>
            ))}
            {mark.tags.length === 0 && <span className="annotation-chip">note</span>}
            {mark.quote && <span className="annotation-quote">“{mark.quote}”</span>}
            {mark.stale && <span className="annotation-stale">passage changed</span>}
          </button>
          {mark.note && (
            <Markdown
              className="annotation-note"
              content={mark.note}
              sourceIds={sourceIds}
              activeRef={null}
              onSelectRef={openRef}
            />
          )}
        </li>
      ))}
    </ul>
  )
}

export function UnsavedNote({
  draft,
  onResume,
}: {
  draft: NoteDraftPlace
  onResume: (edit: AnnotationEdit) => void
}) {
  return (
    <button
      type="button"
      className="annotation-unsaved"
      aria-label="Resume your unsaved note"
      onClick={() => onResume({ block: draft.block, quote: draft.quote, id: draft.id })}
    >
      <span className="annotation-chip">Unsaved note</span>
      <span>Resume</span>
    </button>
  )
}

export function AnnotationEditor({
  bookId,
  file,
  edit,
  existing,
  onClose,
}: {
  bookId: string
  file: string
  edit: AnnotationEdit
  existing: AnnotationDto | null
  onClose: () => void
}) {
  const draftKey = noteDraftKey(bookId, edit, existing)
  const [kept] = useState(() => useNoteDraftsStore.getState().drafts[draftKey] ?? null)
  const [tags, setTags] = useState<string[]>(() => [...(kept?.tags ?? existing?.tags ?? [])])
  const [typed, setTyped] = useState(kept?.typed ?? '')
  const [note, setNote] = useState(kept?.note ?? existing?.note ?? '')
  const [error, setError] = useState<string | null>(null)
  const noteRef = useRef<HTMLTextAreaElement | null>(null)
  const create = useCreateAnnotation()
  const update = useUpdateAnnotation()
  const remove = useDeleteAnnotation()
  const busy = create.isPending || update.isPending || remove.isPending
  const noteId = useId()
  const firstRef = useRef<HTMLButtonElement | null>(null)
  const quote = existing?.quote ?? edit.quote
  const shown = [
    ...PRESET_TAGS,
    ...tags.filter((t) => !(PRESET_TAGS as readonly string[]).includes(t)),
  ]

  useEffect(() => {
    firstRef.current?.focus({ preventScroll: true })
  }, [])

  // Kept outside the editor, so closing it by accident, opening another paragraph or leaving the
  // section doesn't lose what was typed.
  useEffect(() => {
    if (noteDraftChanged(existing, { tags, typed, note })) {
      keepNoteDraft(draftKey, {
        bookId,
        file,
        block: edit.block,
        quote,
        id: existing?.id ?? null,
        tags,
        typed,
        note,
      })
    } else {
      dropNoteDraft(draftKey)
    }
  }, [draftKey, existing, bookId, file, edit.block, quote, tags, typed, note])

  async function close(): Promise<void> {
    if (noteDraftChanged(existing, { tags, typed, note })) {
      const discard = await confirm({
        title: 'Discard your changes?',
        description: 'The tags and note you changed on this paragraph aren’t saved.',
        confirmLabel: 'Discard',
        destructive: true,
      })
      if (!discard) {
        noteRef.current?.focus({ preventScroll: true })
        return
      }
    }
    dropNoteDraft(draftKey)
    onClose()
  }

  function toggle(tag: string): void {
    setTags((current) =>
      current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag],
    )
  }

  function addTyped(): void {
    const tag = typedTag(typed)
    if (tag && !tags.includes(tag)) setTags([...tags, tag])
    setTyped('')
  }

  async function save(): Promise<void> {
    const pending = typedTag(typed)
    const all = pending && !tags.includes(pending) ? [...tags, pending] : tags
    const step = saveStep(existing, all, note)
    setError(null)
    try {
      if (step.kind === 'create') {
        await create.mutateAsync({ sourceId: bookId, block: edit.block, quote, tags: all, note })
      } else if (step.kind === 'update') {
        await update.mutateAsync({ id: step.id, body: { tags: all, note } })
      } else if (step.kind === 'delete') {
        await remove.mutateAsync(step.id)
      }
      dropNoteDraft(draftKey)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t save your note')
    }
  }

  async function removeMark(): Promise<void> {
    if (!existing) return
    if (existing.note.trim().length > 0) {
      const ok = await confirm({
        title: 'Remove this note?',
        description: 'This permanently deletes your note and tags on this paragraph.',
        confirmLabel: 'Remove',
        destructive: true,
      })
      if (!ok) return
    }
    setError(null)
    try {
      await remove.mutateAsync(existing.id)
      dropNoteDraft(draftKey)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t remove your note')
    }
  }

  return (
    <form
      className="annotation-editor"
      aria-label="Tag or note this paragraph"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          void close()
        }
      }}
    >
      {quote && <p className="annotation-quote">“{quote}”</p>}
      <fieldset className="annotation-tags">
        <legend className="sr-only">Tags</legend>
        {shown.map((tag, i) => (
          <button
            key={tag}
            ref={i === 0 ? firstRef : undefined}
            type="button"
            className="annotation-tag"
            aria-pressed={tags.includes(tag)}
            onClick={() => toggle(tag)}
          >
            #{tag}
          </button>
        ))}
        <Input
          className="annotation-typed h-7 w-auto"
          aria-label="Add a tag"
          placeholder="Add a tag"
          value={typed}
          maxLength={40}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              addTyped()
            }
          }}
        />
      </fieldset>
      <label className="sr-only" htmlFor={noteId}>
        Note
      </label>
      <Textarea
        ref={noteRef}
        id={noteId}
        className="annotation-note-input"
        placeholder="A note, if you like (Markdown)"
        rows={2}
        maxLength={4000}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            void save()
          }
        }}
      />
      {error && (
        <p className="annotation-error" role="alert">
          {error}
        </p>
      )}
      <div className="annotation-editor-actions">
        {existing && (
          <Button
            type="button"
            variant="ghost-destructive"
            className="annotation-remove"
            disabled={busy}
            onClick={() => void removeMark()}
          >
            Remove
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={() => void close()}>
          Cancel
        </Button>
        <Hint label={`Save (${modKey('↵')})`} side="top" align="end">
          <Button type="submit" disabled={busy}>
            Save
          </Button>
        </Hint>
      </div>
    </form>
  )
}
