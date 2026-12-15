import type { PassageCardDto } from '@corvus/shared/artifacts'
import type { AnnotationDto } from '@corvus/shared/books'
import { createElement, Fragment, useMemo, useState } from 'react'
import { type AnnotationEdit, AnnotationEditor, AnnotationList } from './Annotations.tsx'
import { annotationsByBlock, editedAnnotation } from './annotate.logic.ts'
import { PassageCards } from './PassageCards.tsx'
import { cardsByBlock } from './passageCards.logic.ts'
import type { StudyRows } from './useBookMarkdown.ts'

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
  const study = useMemo(() => {
    const rows = new Map<string, StudyRows>()
    for (const file of files) {
      const own = annotationsByBlock(marks, file)
      const carded = cardsByBlock(cards, file)
      const edit = editing?.file === file ? editing.edit : null
      const onEdit = (next: AnnotationEdit) => setEditing({ file, edit: next })
      rows.set(file, {
        blocks: new Set([...own.keys(), ...carded.keys(), ...(edit ? [edit.block] : [])]),
        render: (block) =>
          createElement(
            Fragment,
            null,
            carded.has(block)
              ? createElement(PassageCards, { cards: carded.get(block) ?? [], onCite })
              : null,
            own.has(block)
              ? createElement(AnnotationList, { marks: own.get(block) ?? [], onEdit })
              : null,
            edit?.block === block
              ? createElement(AnnotationEditor, {
                  key: `${edit.id ?? ''}|${edit.quote ?? ''}`,
                  bookId,
                  edit,
                  existing: editedAnnotation(marks, edit),
                  onClose: () => setEditing(null),
                })
              : null,
          ),
      })
    }
    return rows
  }, [files, marks, cards, onCite, editing, bookId])
  return { study, edit: (file, next) => setEditing({ file, edit: next }) }
}
