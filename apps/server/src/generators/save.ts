import type { DatabaseSync } from 'node:sqlite'
import type { ArtifactContent, ArtifactScope, ProvenanceDto } from '@corvus/shared/artifacts'
import type { Source } from '../sources/index.ts'
import { listStudyLog } from '../study-log.ts'
import { getArtifact, saveArtifact, updateArtifact } from './artifacts.ts'
import { checkCitations } from './citations.ts'

/** Who is generating: the notebook it lands in, the chat thread and the requested model. */
export type ArtifactOrigin = { notebookId: string; threadId: string | null; model: string | null }

export type SaveResult =
  | { ok: true; id: string; provenance: ProvenanceDto[]; replaced: boolean }
  | { ok: false; errors: string[] }

function citationsOf(content: ArtifactContent): string[] {
  return content.kind === 'quiz'
    ? content.payload.questions.flatMap((q) => q.citations)
    : content.payload.cards.flatMap((c) => c.citations)
}

function studyLogIdsOf(content: ArtifactContent): string[] {
  const items = content.kind === 'quiz' ? content.payload.questions : content.payload.cards
  return [...new Set(items.flatMap((item) => item.studyLogIds ?? []))]
}

function studyLogErrors(db: DatabaseSync, notebookId: string, ids: string[]): string[] {
  if (ids.length === 0) return []
  const known = new Set(listStudyLog(db, notebookId, { ids }).map((e) => e.id))
  return ids
    .filter((id) => !known.has(id))
    .map((id) => `studyLogIds: ${id} is not an entry in this notebook's study log`)
}

function normalize(content: ArtifactContent, map: Map<string, string>): ArtifactContent {
  const fix = (refs: string[]) => refs.map((r) => map.get(r) ?? r)
  return content.kind === 'quiz'
    ? {
        kind: 'quiz',
        payload: {
          questions: content.payload.questions.map((q) => ({ ...q, citations: fix(q.citations) })),
        },
      }
    : {
        kind: 'flashcards',
        payload: {
          cards: content.payload.cards.map((c) => ({ ...c, citations: fix(c.citations) })),
        },
      }
}

/**
 * The end of the generator pipeline: checks every citation against the live sources, records
 * the version of each cited file as provenance, and stores (or updates in place when `replaces`
 * is provided) the artifact. Nothing is stored or modified if any citation, study log id, or
 * target artifact is invalid.
 */
export async function saveGenerated(
  db: DatabaseSync,
  loadSource: (id: string) => Promise<Source>,
  input: ArtifactContent & { title: string; scope: ArtifactScope; replaces?: string },
  origin: ArtifactOrigin,
): Promise<SaveResult> {
  const errors: string[] = []
  if (input.replaces !== undefined) {
    const existing = getArtifact(db, input.replaces)
    if (!existing || existing.notebookId !== origin.notebookId) {
      errors.push(`replaces: ${input.replaces} is not an artifact in this notebook`)
    } else if (existing.kind !== input.kind) {
      errors.push(
        `replaces: ${input.replaces} is a ${existing.kind}, cannot replace with ${input.kind}`,
      )
    }
  }
  const check = await checkCitations(citationsOf(input), loadSource)
  errors.push(...check.errors, ...studyLogErrors(db, origin.notebookId, studyLogIdsOf(input)))
  if (errors.length > 0) {
    return { ok: false, errors }
  }
  const content = normalize(input, check.normalized)
  if (input.replaces !== undefined) {
    updateArtifact(db, input.replaces, {
      ...content,
      title: input.title.trim(),
      scope: input.scope,
      model: origin.model,
      threadId: origin.threadId,
      provenance: check.provenance,
    })
    return { ok: true, id: input.replaces, provenance: check.provenance, replaced: true }
  }
  const id = saveArtifact(db, {
    ...content,
    title: input.title.trim(),
    scope: input.scope,
    model: origin.model,
    notebookId: origin.notebookId,
    threadId: origin.threadId,
    provenance: check.provenance,
  })
  return { ok: true, id, provenance: check.provenance, replaced: false }
}
