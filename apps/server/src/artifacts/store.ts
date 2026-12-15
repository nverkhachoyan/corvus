import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  ArtifactContent,
  ArtifactDto,
  ArtifactKind,
  ArtifactScope,
  ArtifactSummaryDto,
  AttemptDto,
  Flashcard,
  ProvenanceDto,
  QuizConfidence,
} from '@corvus/shared/artifacts'
import { MAX_TYPED_ANSWER, QUIZ_CONFIDENCE } from '@corvus/shared/artifacts'
import { z } from 'zod'
import { remapDeckSchedule, restartCardLapses } from './fsrs.ts'
import { flashcardsPayloadSchema, quizPayloadSchema, scopeSchema } from './schemas.ts'

const UNKNOWN_MODEL = 'unknown'

export type NewArtifact = ArtifactContent & {
  title: string
  scope: ArtifactScope
  model: string | null
  notebookId: string
  threadId: string | null
  provenance: ProvenanceDto[]
}

const answersSchema = z.array(z.number().int().min(0).nullable())
const confidenceSchema = z.array(z.enum(QUIZ_CONFIDENCE).nullable())
const typedSchema = z.array(z.string().nullable())

function str(row: Record<string, unknown>, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') throw new Error(`Expected string column ${key}`)
  return value
}

function strOrNull(row: Record<string, unknown>, key: string): string | null {
  const value = row[key]
  return typeof value === 'string' ? value : null
}

function num(row: Record<string, unknown>, key: string): number {
  const value = row[key]
  if (typeof value === 'number') return value
  if (typeof value === 'bigint') return Number(value)
  throw new Error(`Expected number column ${key}`)
}

function numOrNull(row: Record<string, unknown>, key: string): number | null {
  const value = row[key]
  return value === null || value === undefined ? null : num(row, key)
}

function parseKind(value: string): ArtifactKind {
  if (value === 'quiz' || value === 'flashcards') return value
  throw new Error(`Unknown artifact kind: ${value}`)
}

function parseContent(kind: ArtifactKind, json: string): ArtifactContent {
  const value: unknown = JSON.parse(json)
  return kind === 'quiz'
    ? { kind, payload: quizPayloadSchema.parse(value) }
    : { kind, payload: flashcardsPayloadSchema.parse(value) }
}

function itemCount(content: ArtifactContent): number {
  return content.kind === 'quiz' ? content.payload.questions.length : content.payload.cards.length
}

export function saveArtifact(db: DatabaseSync, input: NewArtifact): string {
  const id = randomUUID()
  const createdAt = new Date().toISOString()
  db.exec('BEGIN')
  try {
    db.prepare(
      `INSERT INTO artifacts
         (id, kind, title, scope_json, payload_json, model, created_at, thread_id, notebook_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.kind,
      input.title,
      JSON.stringify(input.scope),
      JSON.stringify(input.payload),
      input.model ?? UNKNOWN_MODEL,
      createdAt,
      input.threadId,
      input.notebookId,
    )
    const insert = db.prepare(
      'INSERT INTO provenance (artifact_id, source_id, path, version) VALUES (?, ?, ?, ?)',
    )
    for (const p of input.provenance) {
      insert.run(id, p.sourceId, p.path, p.version)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return id
}

export type UpdateArtifact = ArtifactContent & {
  title: string
  scope: ArtifactScope
  model: string | null
  threadId: string | null
  provenance: ProvenanceDto[]
}

export function updateArtifact(
  db: DatabaseSync,
  id: string,
  input: UpdateArtifact,
): { revision: number; updatedAt: string } {
  const existing = db
    .prepare('SELECT kind, payload_json, revision FROM artifacts WHERE id = ?')
    .get(id)
  if (!existing) throw new Error(`Artifact not found: ${id}`)
  const existingKind = parseKind(str(existing, 'kind'))
  if (existingKind !== input.kind) {
    throw new Error(`Artifact kind mismatch: ${id} is ${existingKind}, not ${input.kind}`)
  }
  const oldContent = parseContent(existingKind, str(existing, 'payload_json'))
  const nextRevision = num(existing, 'revision') + 1
  const updatedAt = new Date().toISOString()

  db.exec('BEGIN')
  try {
    db.prepare(
      `UPDATE artifacts
       SET title = ?, scope_json = ?, payload_json = ?, model = ?,
           thread_id = COALESCE(?, thread_id),
           revision = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      input.title,
      JSON.stringify(input.scope),
      JSON.stringify(input.payload),
      input.model ?? UNKNOWN_MODEL,
      input.threadId,
      nextRevision,
      updatedAt,
      id,
    )
    db.prepare('DELETE FROM provenance WHERE artifact_id = ?').run(id)
    const insert = db.prepare(
      'INSERT INTO provenance (artifact_id, source_id, path, version) VALUES (?, ?, ?, ?)',
    )
    for (const p of input.provenance) {
      insert.run(id, p.sourceId, p.path, p.version)
    }
    if (oldContent.kind === 'flashcards' && input.kind === 'flashcards') {
      remapDeckSchedule(db, id, oldContent.payload.cards, input.payload.cards)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { revision: nextRevision, updatedAt }
}

export type DeckCardRework = {
  cards: Flashcard[]
  cardIndex: number
  addsCards: boolean
  provenance: ProvenanceDto[]
  model: string | null
  threadId: string | null
}

// Card indices stay put (added cards go at the end), so schedules and attempts keep lining up;
// the revision moves only when the deck grows.
export function reworkDeckCard(
  db: DatabaseSync,
  id: string,
  input: DeckCardRework,
  now: Date = new Date(),
): { revision: number; lapsesBefore: number } {
  const existing = db.prepare('SELECT kind, revision FROM artifacts WHERE id = ?').get(id)
  if (!existing || str(existing, 'kind') !== 'flashcards') {
    throw new Error(`Flashcard deck not found: ${id}`)
  }
  const revision = num(existing, 'revision') + (input.addsCards ? 1 : 0)
  db.exec('BEGIN')
  try {
    db.prepare(
      `UPDATE artifacts
       SET payload_json = ?, model = ?, thread_id = COALESCE(?, thread_id),
           revision = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      JSON.stringify({ cards: input.cards }),
      input.model ?? UNKNOWN_MODEL,
      input.threadId,
      revision,
      now.toISOString(),
      id,
    )
    db.prepare('DELETE FROM provenance WHERE artifact_id = ?').run(id)
    const insert = db.prepare(
      'INSERT INTO provenance (artifact_id, source_id, path, version) VALUES (?, ?, ?, ?)',
    )
    for (const p of input.provenance) insert.run(id, p.sourceId, p.path, p.version)
    const lapsesBefore = restartCardLapses(db, id, input.cardIndex, now)
    db.exec('COMMIT')
    return { revision, lapsesBefore }
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

const SUMMARY_SQL = `
  SELECT a.*,
    (SELECT COUNT(*) FROM provenance p WHERE p.artifact_id = a.id) AS files,
    (SELECT COUNT(*) FROM attempts t WHERE t.artifact_id = a.id) AS attempt_count,
    (SELECT t.score FROM attempts t WHERE t.artifact_id = a.id
       ORDER BY t.created_at DESC, t.id DESC LIMIT 1) AS last_score
  FROM artifacts a`

function toSummary(row: Record<string, unknown>): {
  summary: Omit<ArtifactSummaryDto, 'kind'>
  content: ArtifactContent
} {
  const content = parseContent(parseKind(str(row, 'kind')), str(row, 'payload_json'))
  return {
    content,
    summary: {
      id: str(row, 'id'),
      title: str(row, 'title'),
      scope: scopeSchema.parse(JSON.parse(str(row, 'scope_json'))),
      itemCount: itemCount(content),
      model: str(row, 'model'),
      notebookId: str(row, 'notebook_id'),
      threadId: strOrNull(row, 'thread_id'),
      createdAt: str(row, 'created_at'),
      updatedAt: strOrNull(row, 'updated_at'),
      revision: num(row, 'revision'),
      files: num(row, 'files'),
      attemptCount: num(row, 'attempt_count'),
      lastScore: numOrNull(row, 'last_score'),
    },
  }
}

export function listArtifacts(db: DatabaseSync, notebookId: string): ArtifactSummaryDto[] {
  return db
    .prepare(`${SUMMARY_SQL} WHERE a.notebook_id = ? ORDER BY a.created_at DESC, a.rowid DESC`)
    .all(notebookId)
    .map((row) => {
      const { summary, content } = toSummary(row)
      return { ...summary, kind: content.kind }
    })
}

export function getArtifact(db: DatabaseSync, id: string): ArtifactDto | null {
  const row = db.prepare(`${SUMMARY_SQL} WHERE a.id = ?`).get(id)
  if (!row) return null
  const { summary, content } = toSummary(row)
  const provenance = db
    .prepare(
      'SELECT source_id, path, version FROM provenance WHERE artifact_id = ? ORDER BY source_id, path',
    )
    .all(id)
    .map((p) => ({
      sourceId: str(p, 'source_id'),
      path: str(p, 'path'),
      version: str(p, 'version'),
    }))
  const attempts = db
    .prepare('SELECT * FROM attempts WHERE artifact_id = ? ORDER BY created_at DESC, id DESC')
    .all(id)
    .map(toAttempt)
  return { ...summary, ...content, provenance, attempts }
}

export function deleteArtifact(db: DatabaseSync, id: string): boolean {
  return db.prepare('DELETE FROM artifacts WHERE id = ?').run(id).changes > 0
}

function attemptConfidence(row: Record<string, unknown>): Pick<AttemptDto, 'confidence'> {
  const json = strOrNull(row, 'confidence_json')
  return json === null ? {} : { confidence: confidenceSchema.parse(JSON.parse(json)) }
}

function attemptTyped(row: Record<string, unknown>): Pick<AttemptDto, 'typed'> {
  const json = strOrNull(row, 'typed_json')
  return json === null ? {} : { typed: typedSchema.parse(JSON.parse(json)) }
}

function toAttempt(row: Record<string, unknown>): AttemptDto {
  return {
    id: num(row, 'id'),
    answers: answersSchema.parse(JSON.parse(str(row, 'answers_json'))),
    ...attemptConfidence(row),
    ...attemptTyped(row),
    score: numOrNull(row, 'score') ?? 0,
    createdAt: str(row, 'created_at'),
    revision: num(row, 'artifact_revision'),
  }
}

export function addAttempt(
  db: DatabaseSync,
  artifactId: string,
  answers: (number | null)[],
  confidence?: (QuizConfidence | null)[],
  typed?: (string | null)[],
): AttemptDto {
  const artifact = getArtifact(db, artifactId)
  if (!artifact) throw new Error(`Artifact not found: ${artifactId}`)
  const items = artifact.kind === 'quiz' ? artifact.payload.questions : artifact.payload.cards
  const noun = artifact.kind === 'quiz' ? 'answers' : 'ratings'
  if (answers.length !== items.length) {
    throw new Error(`Expected ${items.length} ${noun}, got ${answers.length}`)
  }
  const rated = confidence?.some((c) => c !== null) ? confidence : undefined
  if (rated) {
    if (artifact.kind !== 'quiz') throw new Error('Only quiz answers take a confidence')
    if (rated.length !== answers.length) {
      throw new Error(`Expected ${answers.length} confidence ratings, got ${rated.length}`)
    }
    rated.forEach((c, i) => {
      if (c !== null && answers[i] === null) {
        throw new Error(`Answer ${i + 1} is skipped, so it takes no confidence`)
      }
    })
  }
  const written = writtenAnswers(artifact.kind, answers.length, typed)
  let correct = 0
  answers.forEach((answer, i) => {
    if (answer === null) return
    if (artifact.kind === 'flashcards') {
      if (answer > 1) throw new Error(`Rating ${i + 1} must be 0 or 1`)
      correct += answer
      return
    }
    const question = artifact.payload.questions[i]
    if (question && answer >= question.choices.length) {
      throw new Error(`Answer ${i + 1} is not a valid choice`)
    }
    if (question && answer === question.answer) correct += 1
  })
  const score = items.length === 0 ? 0 : correct / items.length
  const createdAt = new Date().toISOString()
  const revision = artifact.revision ?? 1
  const result = db
    .prepare(
      'INSERT INTO attempts (artifact_id, answers_json, confidence_json, typed_json, score, created_at, artifact_revision) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      artifactId,
      JSON.stringify(answers),
      rated ? JSON.stringify(rated) : null,
      written ? JSON.stringify(written) : null,
      score,
      createdAt,
      revision,
    )
  return {
    id: Number(result.lastInsertRowid),
    answers,
    ...(rated ? { confidence: rated } : {}),
    ...(written ? { typed: written } : {}),
    score,
    createdAt,
    revision,
  }
}

function writtenAnswers(
  kind: ArtifactKind,
  count: number,
  typed: (string | null)[] | undefined,
): (string | null)[] | undefined {
  if (!typed) return undefined
  const kept = typed.map((text) => {
    const trimmed = text?.trim() ?? ''
    return trimmed === '' ? null : trimmed
  })
  if (!kept.some((text) => text !== null)) return undefined
  if (kind !== 'quiz') throw new Error('Only quiz answers can be written')
  if (kept.length !== count) {
    throw new Error(`Expected ${count} written answers, got ${kept.length}`)
  }
  kept.forEach((text, i) => {
    if (text !== null && text.length > MAX_TYPED_ANSWER) {
      throw new Error(`Written answer ${i + 1} is longer than ${MAX_TYPED_ANSWER} characters`)
    }
  })
  return kept
}

// Backfills actual turn model because MCP tool calls only see the requested model.
export function setArtifactModel(
  db: DatabaseSync,
  threadId: string,
  since: string,
  model: string,
): number {
  return Number(
    db
      .prepare(
        'UPDATE artifacts SET model = ? WHERE thread_id = ? AND COALESCE(updated_at, created_at) >= ?',
      )
      .run(model, threadId, since).changes,
  )
}
