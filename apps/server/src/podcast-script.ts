/**
 * Grounded two-host podcast script generation and segment chunking.
 *
 * Uses the configured ChatProvider's read-only MCP session (via CORVUS_MCP_READONLY=1)
 * so the model can search, read chapters/files, check annotations, and inspect the study log
 * before returning structured JSON. Falls back to Gemini text REST if no CLI provider is present.
 */
import type { DatabaseSync } from 'node:sqlite'
import type {
  ArtifactScope,
  PodcastLength,
  PodcastOptions,
  PodcastScript,
  PodcastTurn,
  ProvenanceDto,
} from '@corvus/shared'
import { buildDigest } from './agent/digest.ts'
import { checkCitations } from './generators/citations.ts'
import { podcastScriptSchema } from './podcasts.ts'
import type { ChatProvider } from './providers/types.ts'
import { getSource, loadSource } from './registry.ts'
import type { Source } from './sources/index.ts'

export const DEFAULT_TTS_CHUNK_MAX_TURNS = 10
export const DEFAULT_TTS_CHUNK_MAX_CHARS = 2200

const LENGTH_GUIDANCE: Record<PodcastLength, string> = {
  short: 'Aim for 18 to 25 dialogue turns (roughly 500–800 words total, ~3–5 minutes spoken).',
  standard:
    'Aim for 34 to 48 dialogue turns (roughly 1,100–1,600 words total, ~7–10 minutes spoken).',
  deep: 'Aim for 55 to 75 dialogue turns (roughly 1,900–2,500 words total, ~12–16 minutes spoken).',
}

export type ScriptChunk = {
  index: number
  startTurn: number
  endTurn: number
  turns: PodcastTurn[]
}

/** Splits turns into balanced TTS chunks, preferring chapter boundaries when nearby. */
export function chunkScriptTurns(
  turns: readonly PodcastTurn[],
  chapters: readonly { turnIndex: number }[] = [],
  maxTurns = DEFAULT_TTS_CHUNK_MAX_TURNS,
  maxChars = DEFAULT_TTS_CHUNK_MAX_CHARS,
): ScriptChunk[] {
  if (turns.length === 0) return []
  const chapterStarts = new Set(chapters.map((c) => c.turnIndex))
  const chunks: ScriptChunk[] = []
  let start = 0

  while (start < turns.length) {
    let end = start
    let chars = 0
    while (end < turns.length && end - start < maxTurns) {
      const turn = turns[end]
      if (!turn) break
      const turnCost = turn.speaker.length + turn.text.length + 12
      if (end > start && chars + turnCost > maxChars) break
      if (end > start + 2 && chapterStarts.has(end)) break
      chars += turnCost
      end += 1
    }
    if (end === start) end = start + 1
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
  const script = podcastScriptSchema.parse(parsed)
  const validChapters = script.chapters
    .filter((ch) => ch.turnIndex >= 0 && ch.turnIndex < script.turns.length)
    .sort((a, b) => a.turnIndex - b.turnIndex)
  return {
    ...script,
    title: script.title.trim(),
    summary: script.summary.trim(),
    chapters: validChapters,
    turns: script.turns.map((t) => ({
      speaker: t.speaker,
      text: t.text.trim(),
      ...(t.citations && t.citations.length > 0 ? { citations: t.citations } : {}),
    })),
  }
}

export function buildScriptSystemPrompt(options: PodcastOptions, digest: string): string {
  const [host1, host2] = options.speakers
  return [
    'You write grounded, engaging two-host educational podcast scripts for Corvus.',
    `Host1 (${host1.name}): curious, synthesizes the big picture, connects concepts, asks sharp clarifying questions.`,
    `Host2 (${host2.name}): technical deep-diver, walks through concrete mechanics, edge cases, and examples grounded in the learner's sources.`,
    '',
    'How to gather material:',
    '- Use the read-only Corvus tools (sources, book_toc, search, read, list, recent_changes, list_annotations, list_study_log) to inspect the requested scope.',
    '- Prioritize passages tagged #confused, #revisit, or #question, and open misconceptions in the study log when relevant.',
    '- Ground every factual claim in lines you actually read. Never fabricate details or refs.',
    '',
    'Writing rules for spoken audio:',
    `- ${LENGTH_GUIDANCE[options.length]}`,
    '- Write natural spoken dialogue with contractions, pacing, and genuine back-and-forth (never robotic monologues).',
    '- Plain spoken text only in `text`: NO markdown (`**`, `` ` ``, `#`), NO bullet lists, NO reading raw URLs or citation strings (`source:path#L...`) aloud inside `text`.',
    '- Put source citations in each turn\'s optional `citations` array (`"source:path#Lstart-end"` or `"source:path#b<id>"`).',
    '- Include 3 to 6 `chapters` with `turnIndex` pointing to the first turn of each topic shift.',
    '',
    'Output format:',
    '- Reply with ONE valid JSON object matching this exact shape (no surrounding commentary):',
    '  {"title": "...", "summary": "...", "chapters": [{"title": "...", "turnIndex": 0}], "turns": [{"speaker": "Host1", "text": "...", "citations": ["..."]}]}',
    '',
    digest,
  ].join('\n')
}

export function buildScriptUserPrompt(scope: ArtifactScope, options: PodcastOptions): string {
  const parts: string[] = ['Create a two-host podcast script from this notebook.']
  if (scope.refs && scope.refs.length > 0) {
    parts.push(`Focus on these refs/sources: ${scope.refs.join(', ')}.`)
  }
  if (scope.changesSince) {
    parts.push(`Cover work and commits since ${scope.changesSince}.`)
  }
  if (scope.query) {
    parts.push(`Topic: ${scope.query}.`)
  }
  if (options.focus?.trim()) {
    parts.push(`Listener instructions: ${options.focus.trim()}.`)
  }
  parts.push('Read the relevant material first, then respond with the JSON script only.')
  return parts.join('\n')
}

export type GeneratedScriptResult = {
  script: PodcastScript
  provenance: ProvenanceDto[]
  model: string | null
}

async function callGeminiScriptFallback(
  apiKey: string,
  system: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<{ text: string; model: string }> {
  const model = 'gemini-2.5-flash'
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

export async function generatePodcastScript(opts: {
  db: DatabaseSync
  notebookId: string
  scope: ArtifactScope
  options: PodcastOptions
  provider: ChatProvider | null
  model?: string
  geminiApiKey?: string | null
  signal?: AbortSignal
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

  let rawText = ''
  let resolvedModel: string | null = opts.model ?? null

  if (opts.provider) {
    let doneError: string | undefined
    let doneStatus: 'completed' | 'interrupted' | 'failed' = 'failed'
    for await (const event of opts.provider.turn({
      prompt,
      system,
      history: [],
      model: opts.model,
      mcpEnv: {
        CORVUS_NOTEBOOK_ID: opts.notebookId,
        CORVUS_MCP_READONLY: '1',
      },
      signal: opts.signal,
    })) {
      if (event.type === 'model') resolvedModel = event.model
      else if (event.type === 'text') rawText += event.text
      else if (event.type === 'done') {
        doneStatus = event.status
        doneError = event.error
      }
    }
    if (doneStatus === 'interrupted') {
      throw new Error('Cancelled')
    }
    if (doneStatus === 'failed') {
      throw new Error(doneError || 'Script generation failed')
    }
  } else if (opts.geminiApiKey) {
    const fallback = await callGeminiScriptFallback(opts.geminiApiKey, system, prompt, opts.signal)
    rawText = fallback.text
    resolvedModel = fallback.model
  } else {
    throw new Error('No chat provider or Gemini API key available to write the script')
  }

  const parsed = parsePodcastScript(rawText)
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
    model: resolvedModel,
  }
}
