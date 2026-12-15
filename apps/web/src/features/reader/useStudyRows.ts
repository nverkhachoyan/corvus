import type { PassageCardDto } from '@corvus/shared/artifacts'
import type { AnnotationDto } from '@corvus/shared/books'
import { createElement, Fragment, useMemo, useState } from 'react'
import { useNoteDraftPlaces } from '../../state/noteDrafts.ts'
import {
  type AnnotationEdit,
  AnnotationEditor,
  AnnotationList,
  UnsavedNote,
} from './Annotations.tsx'
import {
  annotationsByBlock,
  editedAnnotation,
  type NoteDraftPlace,
  noteDraftKey,
  sectionNoteDrafts,
} from './annotate.logic.ts'
import { PassageCards } from './PassageCards.tsx'
import { cardsByBlock } from './passageCards.logic.ts'
import type { StudyRows } from './useBookMarkdown.ts'

/** One file's rows under its blocks: passage cards, marks, unsaved notes and the open editor. */
export function fileStudyRows({
  bookId,
  file,
  marks,
  cards,
  drafts,
  edit,
  onEdit,
  onClose,
  onCite,
}: {
  bookId: string
  file: string
  marks: readonly AnnotationDto[]
  cards: readonly PassageCardDto[]
  drafts: Readonly<Record<string, NoteDraftPlace>>
  edit: AnnotationEdit | null
  onEdit: (edit: AnnotationEdit) => void
  onClose: () => void
  onCite: (ref: string) => void
}): StudyRows {
  const own = annotationsByBlock(marks, file)
  const carded = cardsByBlock(cards, file)
  const existing = edit ? editedAnnotation(marks, edit) : null
  const unsaved = sectionNoteDrafts(
    drafts,
    bookId,
    file,
    edit ? noteDraftKey(bookId, edit, existing) : null,
  )
  return {
    blocks: new Set([
      ...own.keys(),
      ...carded.keys(),
      ...unsaved.keys(),
      ...(edit ? [edit.block] : []),
    ]),
    render: (block) => {
      const draft = edit?.block === block ? undefined : unsaved.get(block)
      return createElement(
        Fragment,
        null,
        carded.has(block)
          ? createElement(PassageCards, { cards: carded.get(block) ?? [], onCite })
          : null,
        own.has(block)
          ? createElement(AnnotationList, { marks: own.get(block) ?? [], onEdit })
          : null,
        draft ? createElement(UnsavedNote, { draft, onResume: onEdit }) : null,
        edit?.block === block
          ? createElement(AnnotationEditor, {
              key: `${edit.id ?? ''}|${edit.quote ?? ''}`,
              bookId,
              file,
              edit,
              existing,
              onClose,
            })
          : null,
      )
    },
  }
}

/**
 * The learner's rows under the blocks of a page that shows several files (a chapter's opening
 * and its sections): each file's marks and cards, and the one editor open on a paragraph.
 */
export function useStudyRows(
  bookId: string,
  marks: readonly AnnotationDto[],
  files: readonly string[],
  cards: readonly PassageCardDto[],
  onCite: (ref: string) => void,
): { study: Map<string, StudyRows>; edit: (file: string, edit: AnnotationEdit) => void } {
  const [editing, setEditing] = useState<{ file: string; edit: AnnotationEdit } | null>(null)
  const drafts = useNoteDraftPlaces(
    bookId,
    editing ? noteDraftKey(bookId, editing.edit, editedAnnotation(marks, editing.edit)) : null,
  )
  const study = useMemo(() => {
    const rows = new Map<string, StudyRows>()
    for (const file of files) {
      rows.set(
        file,
        fileStudyRows({
          bookId,
          file,
          marks,
          cards,
          drafts,
          edit: editing?.file === file ? editing.edit : null,
          onEdit: (next) => setEditing({ file, edit: next }),
          onClose: () => setEditing(null),
          onCite,
        }),
      )
    }
    return rows
  }, [files, marks, cards, drafts, onCite, editing, bookId])
  return { study, edit: (file, next) => setEditing({ file, edit: next }) }
}
