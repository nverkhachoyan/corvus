/**
 * Grounded two-host podcast script generation and segment chunking.
 *
 * Two passes. The draft uses the configured ChatProvider's read-only MCP session (via
 * CORVUS_MCP_READONLY=1) so the model can search, read chapters/files, check annotations, and
 * inspect the study log. The performance pass then rewrites that draft, without tools, into
 * spoken dialogue with the laughs, pauses and interjections of `@corvus/shared/podcast-markup`.
 * Both fall back to Gemini text REST if no CLI provider is present.
 */
import type { DatabaseSync } from 'node:sqlite'
import type { ChatProvider } from '@corvus/provider-core/types'
import type { ArtifactScope, ProvenanceDto } from '@corvus/shared/artifacts'
import { normalizeTurnText, spokenText } from '@corvus/shared/podcast-markup'
import type { PodcastOptions, PodcastScript, PodcastTurn } from '@corvus/shared/podcasts'
import { z } from 'zod'
import { buildDigest } from './agent/digest.ts'
import { checkCitations } from './generators/citations.ts'
import {
  buildPerformanceSystemPrompt,
  buildPerformanceUserPrompt,
  buildScriptSystemPrompt,
  buildScriptUserPrompt,
} from './podcast-prompt.ts'
import { podcastScriptSchema, podcastTurnSchema } from './podcasts.ts'
import { getSource, loadSource } from './registry.ts'
import type { Source } from './sources/index.ts'

/**
 * About 3.5 minutes of audio. Each chunk is a separate take, so fewer and longer ones keep the
 * conversation flowing; Gemini caps one response at about 10 minutes.
 */
export const DEFAULT_TTS_CHUNK_MAX_CHARS = 3600
/** A chapter start ends the chunk early once it has this many characters. */
const CHAPTER_BREAK_MIN_CHARS = 1000
/** A chunk shouldn't start on a short reaction: its timing depends on the line before it. */
const REACTION_MAX_CHARS = 60
const REACTION_LOOKBACK_TURNS = 6

/** A rewrite with less of the draft's words or citations than this lost content: keep the draft. */
const MIN_PERFORMANCE_WORDS = 0.6
const MIN_PERFORMANCE_CITATIONS = 0.5

export type ScriptChunk = {
  index: number
  startTurn: number
  endTurn: number
  turns: PodcastTurn[]
}

function turnCost(turn: PodcastTurn): number {
  return turn.speaker.length + turn.text.length + 12
}

/** Splits turns into TTS chunks, at chapter starts where possible and never before a quick reaction. */
export function chunkScriptTurns(
  turns: readonly PodcastTurn[],
  chapters: readonly { turnIndex: number }[] = [],
  maxChars = DEFAULT_TTS_CHUNK_MAX_CHARS,
  chapterBreakMinChars = CHAPTER_BREAK_MIN_CHARS,
): ScriptChunk[] {
  const chapterStarts = new Set(chapters.map((c) => c.turnIndex))
  const chunks: ScriptChunk[] = []
  let start = 0

  while (start < turns.length) {
    let end = start
    let chars = 0
    let full = false
    for (let turn = turns[end]; turn; turn = turns[end]) {
      if (end > start && chars + turnCost(turn) > maxChars) {
        full = true
        break
      }
      if (chars >= chapterBreakMinChars && chapterStarts.has(end)) break
      chars += turnCost(turn)
      end += 1
    }
    if (full) {
      for (let cut = end; cut > start && cut >= end - REACTION_LOOKBACK_TURNS; cut -= 1) {
        const opener = turns[cut]
        if (opener && spokenText(opener.text).length > REACTION_MAX_CHARS) {
          end = cut
          break
        }
      }
    }
    chunks.push({
      index: chunks.length,
      startTurn: start,
      endTurn: end,
      turns: turns.slice(start, end),
    })
    start = end
  }

  return chunks
}

/** What the model writes: a chapter sits on its first turn, so nothing depends on it counting turns. */
const modelScriptSchema = podcastScriptSchema.extend({
  chapters: podcastScriptSchema.shape.chapters.default([]),
  turns: z
    .array(podcastTurnSchema.extend({ chapter: z.string().trim().max(120).nullish() }))
    .min(1),
})

/** Extracts and validates a PodcastScript JSON object from raw LLM output. */
export function parsePodcastScript(raw: string): PodcastScript {
  const trimmed = raw.trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)
  const candidate = fenced?.[1]?.trim() ?? trimmed
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start === -1 || end === -1 || end < start) {
    throw new Error('Model response did not contain a JSON script object')
  }
  const parsed: unknown = JSON.parse(candidate.slice(start, end + 1))
  const script = modelScriptSchema.parse(parsed)
  // Turns left with nothing to say after clean-up go, and chapters move to the turn after.
  const turns: PodcastTurn[] = []
  const starts = new Map<number, string>()
  const listed = new Map(script.chapters.map((c) => [c.turnIndex, c.title]))
  script.turns.forEach((turn, i) => {
    const chapter = turn.chapter || listed.get(i)
    if (chapter) starts.set(turns.length, chapter)
    const text = normalizeTurnText(turn.text)
    if (!text) return
    turns.push({
      speaker: turn.speaker,
      text,
      ...(turn.citations && turn.citations.length > 0 ? { citations: turn.citations } : {}),
    })
  })
  if (turns.length === 0) throw new Error('Model response contained no spoken turns')
  const chapters = [...starts]
    .filter(([turnIndex]) => turnIndex < turns.length)
    .map(([turnIndex, title]) => ({ title, turnIndex }))
  return { title: script.title.trim(), summary: script.summary.trim(), chapters, turns }
}

export type GeneratedScriptResult = {
  script: PodcastScript
  provenance: ProvenanceDto[]
  model: string | null
}

async function callGemini(
  apiKey: string,
  system: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<{ text: string; model: string }> {
  const model = 'gemini-3.8-flash'
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
      signal,
    },
  )
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Gemini script request failed (${res.status}): ${body.slice(0, 300)}`)
  }
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[]
  }
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
  if (!text.trim()) throw new Error('Gemini script request returned empty text')
  return { text, model }
}

type ModelReply = { text: string; model: string | null }

/** Drains one provider turn; the read-only MCP session is there but a prompt need not use it. */
async function runTurn(
  provider: ChatProvider,
  input: {
    notebookId: string
    system: string
    prompt: string
    model?: string
    signal?: AbortSignal
  },
): Promise<ModelReply> {
  let text = ''
  let model: string | null = input.model ?? null
  let error: string | undefined
  let status: 'completed' | 'interrupted' | 'failed' = 'failed'
  for await (const event of provider.turn({
    prompt: input.prompt,
    system: input.system,
    history: [],
    model: input.model,
    mcpEnv: {
      CORVUS_NOTEBOOK_ID: input.notebookId,
      CORVUS_MCP_READONLY: '1',
    },
    signal: input.signal,
  })) {
    if (event.type === 'model') model = event.model
    else if (event.type === 'text') text += event.text
    else if (event.type === 'done') {
      status = event.status
      error = event.error
    }
  }
  if (status === 'interrupted') throw new Error('Cancelled')
  if (status === 'failed') throw new Error(error || 'Script generation failed')
  return { text, model }
}

function wordCount(script: PodcastScript): number {
  return script.turns.reduce((sum, t) => sum + spokenText(t.text).split(/\s+/).length, 0)
}

function citationSet(script: PodcastScript): Set<string> {
  return new Set(script.turns.flatMap((t) => t.citations ?? []))
}

/**
 * The rewritten script with refs the draft didn't have removed, or null when the rewrite threw
 * away too much of the draft to be trusted.
 */
export function acceptPerformance(
  draft: PodcastScript,
  rewrite: PodcastScript,
): PodcastScript | null {
  if (wordCount(rewrite) < wordCount(draft) * MIN_PERFORMANCE_WORDS) return null
  if (draft.chapters.length > 0 && rewrite.chapters.length === 0) return null
  const known = citationSet(draft)
  const turns = rewrite.turns.map(({ citations, ...turn }): PodcastTurn => {
    const kept = (citations ?? []).filter((ref) => known.has(ref))
    return kept.length > 0 ? { ...turn, citations: kept } : turn
  })
  const result = { ...rewrite, title: draft.title, summary: draft.summary, turns }
  if (citationSet(result).size < known.size * MIN_PERFORMANCE_CITATIONS) return null
  return result
}

export async function generatePodcastScript(opts: {
  db: DatabaseSync
  notebookId: string
  scope: ArtifactScope
  options: PodcastOptions
  provider: ChatProvider | null
  model?: string
  geminiApiKey?: string | null
  signal?: AbortSignal
  /** Called when the second pass starts. */
  onPerformance?: () => void
  log?: (message: string) => void
}): Promise<GeneratedScriptResult> {
  const notebookLoadSource = (id: string): Promise<Source> => {
    if (getSource(opts.db, id)?.notebookId !== opts.notebookId) {
      return Promise.reject(new Error(`Unknown source: ${id}`))
    }
    return loadSource(opts.db, id)
  }

  const digest = await buildDigest(opts.db, opts.notebookId, notebookLoadSource)
  const system = buildScriptSystemPrompt(opts.options, digest.text)
  const prompt = buildScriptUserPrompt(opts.scope, opts.options)

  const { provider, geminiApiKey } = opts

  let drafted: ModelReply
  if (provider) {
    drafted = await runTurn(provider, {
      notebookId: opts.notebookId,
      system,
      prompt,
      model: opts.model,
      signal: opts.signal,
    })
  } else if (geminiApiKey) {
    drafted = await callGemini(geminiApiKey, system, prompt, opts.signal)
  } else {
    throw new Error('No chat provider or Gemini API key available to write the script')
  }
  const draft = parsePodcastScript(drafted.text)

  // The rewrite only improves delivery, so a failure keeps the draft instead of losing the episode.
  let parsed = draft
  opts.onPerformance?.()
  try {
    const performanceSystem = buildPerformanceSystemPrompt(opts.options)
    const performancePrompt = buildPerformanceUserPrompt(draft)
    let reply: { text: string }
    if (provider?.complete) {
      reply = await provider.complete({
        system: performanceSystem,
        text: performancePrompt,
        model: opts.model,
        signal: opts.signal,
      })
    } else if (provider) {
      reply = await runTurn(provider, {
        notebookId: opts.notebookId,
        system: performanceSystem,
        prompt: performancePrompt,
        model: opts.model,
        signal: opts.signal,
      })
    } else {
      reply = await callGemini(
        geminiApiKey ?? '',
        performanceSystem,
        performancePrompt,
        opts.signal,
      )
    }
    const accepted = acceptPerformance(draft, parsePodcastScript(reply.text))
    if (accepted) parsed = accepted
    else opts.log?.('podcasts: rewrite dropped too much of the draft; using the draft')
  } catch (err) {
    if (opts.signal?.aborted) throw new Error('Cancelled')
    opts.log?.(
      `podcasts: rewrite failed, using the draft: ${err instanceof Error ? err.message : String(err)}`,
    )
  }

  const allRefs = parsed.turns.flatMap((t) => t.citations ?? [])
  const checked =
    allRefs.length > 0
      ? await checkCitations(allRefs, notebookLoadSource)
      : { normalized: new Map<string, string>(), provenance: [], errors: [] }

  // Keep only verified citations so broken refs never leak into the UI or provenance.
  const sanitizedTurns = parsed.turns.map((turn) => {
    const valid = (turn.citations ?? [])
      .map((ref) => checked.normalized.get(ref) ?? null)
      .filter((ref): ref is string => ref !== null)
    const { citations: _dropped, ...rest } = turn
    return valid.length > 0 ? { ...rest, citations: [...new Set(valid)] } : rest
  })

  return {
    script: {
      ...parsed,
      turns: sanitizedTurns,
    },
    provenance: checked.provenance,
    model: drafted.model,
  }
}
