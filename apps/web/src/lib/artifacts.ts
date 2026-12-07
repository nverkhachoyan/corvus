import type { ArtifactKind, ArtifactScope } from '@corvus/shared/artifacts'
import type { ChatEvent } from '@corvus/shared/chat'

export type SavedArtifact = { id: string; kind: ArtifactKind; title: string | null }
export type SavedPodcast = { id: string; title: string | null }

const SAVE_TOOLS: Record<string, ArtifactKind> = {
  save_quiz: 'quiz',
  save_flashcards: 'flashcards',
}
const SAVED_ID_RE = /\(id ([0-9a-f-]{36})\)/

/** Podcasts queued during a turn via `create_podcast`. */
export function savedPodcasts(events: readonly ChatEvent[]): SavedPodcast[] {
  const calls = new Map<string, string | null>()
  const saved: SavedPodcast[] = []
  for (const event of events) {
    if (event.type === 'tool_call') {
      const name = event.name.replace(/^mcp__corvus__/, '')
      if (name === 'create_podcast') {
        const input = event.input
        const title =
          typeof input === 'object' &&
          input !== null &&
          'title' in input &&
          typeof input.title === 'string'
            ? input.title
            : null
        calls.set(event.id, title)
      }
    } else if (event.type === 'tool_result' && !event.isError && calls.has(event.id)) {
      const id = SAVED_ID_RE.exec(event.output)?.[1]
      if (id) saved.push({ id, title: calls.get(event.id) ?? null })
    }
  }
  return saved
}

/** Artifacts a turn saved, from its save_* tool calls and their successful results. */
export function savedArtifacts(events: readonly ChatEvent[]): SavedArtifact[] {
  const calls = new Map<string, { kind: ArtifactKind; title: string | null }>()
  const saved: SavedArtifact[] = []
  for (const event of events) {
    if (event.type === 'tool_call') {
      const name = event.name.replace(/^mcp__corvus__/, '')
      const kind = SAVE_TOOLS[name]
      if (kind) {
        const input = event.input
        const title =
          typeof input === 'object' &&
          input !== null &&
          'title' in input &&
          typeof input.title === 'string'
            ? input.title
            : null
        calls.set(event.id, { kind, title })
      }
    } else if (event.type === 'tool_result' && !event.isError) {
      const call = calls.get(event.id)
      const id = SAVED_ID_RE.exec(event.output)?.[1]
      if (call && id) saved.push({ id, ...call })
    }
  }
  return saved
}

export const KIND_LABEL: Record<ArtifactKind, string> = {
  quiz: 'Quiz',
  flashcards: 'Flashcards',
}

/** One line describing what an artifact covers. */
export function describeScope(scope: ArtifactScope): string {
  const parts: string[] = []
  if (scope.query) parts.push(scope.query)
  if (scope.changesSince) parts.push(`since ${scope.changesSince}`)
  if (scope.refs && scope.refs.length > 0) {
    const [first, ...rest] = scope.refs
    parts.push(rest.length > 0 ? `${first} +${rest.length}` : (first ?? ''))
  }
  return parts.length > 0 ? parts.join(' · ') : '—'
}

/** A quiz score as questions right out of the total (`6/8`), the form Review shows it in. */
export function formatScore(score: number | null, total: number): string {
  return score === null ? '—' : `${Math.round(score * total)}/${total}`
}

export type RegenerateTarget = {
  id: string
  title: string
  attemptCount?: number
  staleFiles?: number
}

/** The chat message that asks the agent to generate an artifact. */
export function generatePrompt(kind: ArtifactKind, scope: string, count?: number): string {
  const what =
    kind === 'quiz'
      ? `a quiz${count ? ` with ${count} questions` : ''}`
      : `a flashcard deck${count ? ` with ${count} cards` : ''}`
  return `Make ${what} on ${scope.trim().replace(/[.\s]+$/, '')}.`
}

/** The chat message that asks the agent to regenerate an existing artifact in place. */
export function regeneratePrompt(
  kind: ArtifactKind,
  target: Pick<RegenerateTarget, 'id' | 'title'>,
  scope: string,
  count?: number,
): string {
  const noun = kind === 'quiz' ? 'quiz' : 'flashcard deck'
  const countNote = count ? ` with ${count} ${kind === 'quiz' ? 'questions' : 'cards'}` : ''
  const cleanScope = scope.trim().replace(/[.\s]+$/, '')
  const historyNote =
    kind === 'quiz'
      ? 'past attempts and history are preserved'
      : 'past attempts and spaced-repetition scheduling are preserved'
  return (
    `Regenerate the existing ${noun} "${target.title}" (id ${target.id})${countNote} ` +
    `from the current sources on ${cleanScope}. ` +
    `Save it with replaces="${target.id}" so ${historyNote}.`
  )
}

/** What a Generate request covers when the topic is left empty. */
export const DEFAULT_SCOPE = "this week's work"

export type GenerateSize = 'fewer' | 'standard' | 'more'
export type GenerateDifficulty = 'easy' | 'medium' | 'hard'

/** Item counts for Fewer and More; Standard leaves the count to the agent (5–8 / 10–15). */
export const SIZE_COUNTS: Record<ArtifactKind, { fewer: number; more: number }> = {
  quiz: { fewer: 4, more: 12 },
  flashcards: { fewer: 6, more: 25 },
}

const DIFFICULTY_NOTE: Record<GenerateDifficulty, string> = {
  easy: ' Keep it easy: key facts, definitions and what things are for.',
  medium: '',
  hard: ' Make it hard: reasoning, edge cases and reading code, not recall.',
}

export type GenerateOptions = {
  kind: ArtifactKind
  topic: string
  size: GenerateSize
  difficulty: GenerateDifficulty
  /** Limit the material to one source; null uses them all. */
  sourceId: string | null
  /** Existing artifact to regenerate in place, preserving attempts and history. */
  replaces?: Pick<RegenerateTarget, 'id' | 'title'>
}

/** The chat message for the Generate dialog's choices. */
export function generateRequest(options: GenerateOptions): string {
  const count = options.size === 'standard' ? undefined : SIZE_COUNTS[options.kind][options.size]
  const topic = options.topic.trim().replace(/\s*\n\s*/g, '; ') || DEFAULT_SCOPE
  let text = options.replaces
    ? regeneratePrompt(options.kind, options.replaces, topic, count)
    : generatePrompt(options.kind, topic, count)
  text += DIFFICULTY_NOTE[options.difficulty]
  if (options.sourceId) text += ` Use only the ${options.sourceId} source.`
  return text
}
