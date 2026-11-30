import type { DatabaseSync } from 'node:sqlite'
import type { ArtifactContent, ArtifactScope, ProvenanceDto } from '@corvus/shared'
import type { Source } from '../sources/index.ts'
import { saveArtifact } from './artifacts.ts'
import { checkCitations } from './citations.ts'

/** Who is generating: the notebook it lands in, the chat thread and the requested model. */
export type ArtifactOrigin = { notebookId: string; threadId: string | null; model: string | null }

export type SaveResult =
  | { ok: true; id: string; provenance: ProvenanceDto[] }
  | { ok: false; errors: string[] }

function citationsOf(content: ArtifactContent): string[] {
  return content.kind === 'quiz'
    ? content.payload.questions.flatMap((q) => q.citations)
    : content.payload.cards.flatMap((c) => c.citations)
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
 * the version of each cited file as provenance, and stores the artifact. Nothing is stored if
 * any citation is invalid.
 */
export async function saveGenerated(
  db: DatabaseSync,
  loadSource: (id: string) => Promise<Source>,
  input: ArtifactContent & { title: string; scope: ArtifactScope },
  origin: ArtifactOrigin,
): Promise<SaveResult> {
  const check = await checkCitations(citationsOf(input), loadSource)
  if (check.errors.length > 0) {
    return { ok: false, errors: check.errors }
  }
  const content = normalize(input, check.normalized)
  const id = saveArtifact(db, {
    ...content,
    title: input.title.trim(),
    scope: input.scope,
    model: origin.model,
    notebookId: origin.notebookId,
    threadId: origin.threadId,
    provenance: check.provenance,
  })
  return { ok: true, id, provenance: check.provenance }
}
