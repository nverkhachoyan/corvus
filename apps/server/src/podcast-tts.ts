/**
 * Gemini multi-speaker TTS client.
 *
 * Gemini 3.8 models (`gemini-3.8-flash-tts`) take one item per turn and perform the script's
 * laughs, pauses and overlapping reactions. Older ones (`gemini-2.5-*`, `gemini-3.1-*`) take the
 * dialogue as one prompt, without the overlaps. Both give 16-bit little-endian mono PCM.
 *
 * Chunks are written to disk, so a retry resumes from the ones already synthesized.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseTurnText, spokenText, toLegacyTurnText } from '@corvus/shared/podcast-markup'
import type { PodcastOptions, PodcastScript } from '@corvus/shared/podcasts'
import { z } from 'zod'
import { chunkScriptTurns, type ScriptChunk } from './podcast-script.ts'

export const DEFAULT_PCM_SAMPLE_RATE = 24_000
const MAX_RETRIES = 3
const BASE_RETRY_MS = 1_500
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta'

/** Silence between two takes: a normal turn change, or a breath before a new chapter. */
const TURN_GAP_SEC = 0.2
const CHAPTER_GAP_SEC = 0.7

/** The voice model now and then leaves two seconds of dead air; a long beat is about one. */
const PAUSE_MAX_SEC = 1.1

/** Frames quieter than this (RMS, full scale) count as silence. */
const SILENCE_DB = -50
const SILENCE_FRAME_SEC = 0.01
const SILENCE_KEEP_SEC = 0.08

/** Speech runs at about 16 characters a second; far outside that, the take was cut off or looped. */
const MAX_CHARS_PER_SEC = 35
const MIN_CHARS_PER_SEC = 6
const DURATION_SLACK_SEC = 20

export type TtsFetch = typeof fetch

export type SynthesizedChunk = {
  index: number
  path: string
  sampleRate: number
  durationSec: number
  startTurn: number
  endTurn: number
  startSec: number
  /** Silence the stitcher adds after this chunk. */
  gapAfterSec: number
}

export function parseAudioMimeSampleRate(mimeType: string | undefined): number {
  if (!mimeType) return DEFAULT_PCM_SAMPLE_RATE
  const match = /(?:^|[;\s])rate=(\d+)/i.exec(mimeType)
  if (!match?.[1]) return DEFAULT_PCM_SAMPLE_RATE
  const parsed = Number.parseInt(match[1], 10)
  return Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000
    ? parsed
    : DEFAULT_PCM_SAMPLE_RATE
}

export function pcmDurationSec(byteLength: number, sampleRate = DEFAULT_PCM_SAMPLE_RATE): number {
  if (byteLength <= 0 || sampleRate <= 0) return 0
  return byteLength / (sampleRate * 2)
}

export function isLegacyTtsModel(model: string): boolean {
  return /^gemini-(2\.5|3\.1)-/.test(model)
}

function buildLegacyPrompt(
  chunk: ScriptChunk,
  options: PodcastOptions,
  totalChunks: number,
): string {
  const [h1, h2] = options.speakers
  const lines = chunk.turns.map((turn) => {
    const label = turn.speaker === 'Host1' ? h1.name : h2.name
    return `${label}: ${toLegacyTurnText(turn.text)}`
  })
  const styleCue =
    chunk.index === 0
      ? `Read the following conversational podcast dialogue between ${h1.name} and ${h2.name} in an engaging, natural, warm tone:`
      : `Continue the conversational podcast dialogue between ${h1.name} and ${h2.name} smoothly in the same natural, warm tone (part ${chunk.index + 1} of ${totalChunks}):`
  return `${styleCue}\n${lines.join('\n')}`
}

function buildLegacyRequestBody(chunk: ScriptChunk, options: PodcastOptions, totalChunks: number) {
  const [h1, h2] = options.speakers
  return {
    contents: [
      {
        parts: [{ text: buildLegacyPrompt(chunk, options, totalChunks) }],
      },
    ],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: [
            {
              speaker: h1.name,
              voiceConfig: { prebuiltVoiceConfig: { voiceName: h1.voice } },
            },
            {
              speaker: h2.name,
              voiceConfig: { prebuiltVoiceConfig: { voiceName: h2.voice } },
            },
          ],
        },
      },
    },
  }
}

/** One content item per turn. No `style`: the script carries the performance, and prompts cause drift. */
function buildDialogueRequestBody(chunk: ScriptChunk, options: PodcastOptions, model: string) {
  const [h1, h2] = options.speakers
  return {
    model,
    store: false,
    input: [
      {
        type: 'user_input',
        content: chunk.turns.map((turn) => ({
          type: 'text',
          text: turn.text,
          annotations: [
            { type: 'speech_metadata', speaker: turn.speaker === 'Host1' ? h1.name : h2.name },
          ],
        })),
      },
    ],
    response_format: { type: 'audio', mime_type: 'audio/l16' },
    generation_config: {
      speech_config: {
        speakers: [
          { speaker: h1.name, voice: h1.voice },
          { speaker: h2.name, voice: h2.voice },
        ],
      },
    },
  }
}

export function buildTtsRequest(
  chunk: ScriptChunk,
  options: PodcastOptions,
  model: string,
  totalChunks: number,
): { url: string; body: string } {
  return isLegacyTtsModel(model)
    ? {
        url: `${API_BASE}/models/${encodeURIComponent(model)}:generateContent`,
        body: JSON.stringify(buildLegacyRequestBody(chunk, options, totalChunks)),
      }
    : {
        url: `${API_BASE}/interactions`,
        body: JSON.stringify(buildDialogueRequestBody(chunk, options, model)),
      }
}

const legacyResponseSchema = z.object({
  candidates: z.array(
    z.object({
      content: z.object({
        parts: z.array(
          z.object({
            inlineData: z.object({ mimeType: z.string().optional(), data: z.string() }).optional(),
          }),
        ),
      }),
    }),
  ),
})

const dialogueResponseSchema = z.object({
  steps: z.array(
    z.object({
      type: z.string(),
      content: z
        .array(
          z.object({
            type: z.string(),
            mime_type: z.string().optional(),
            data: z.string().optional(),
          }),
        )
        .optional(),
    }),
  ),
})

type Audio = { pcm: Uint8Array; sampleRate: number }

/** The audio in a response, or null when there is none. */
function readAudio(model: string, json: unknown): Audio | null {
  let parts: { mimeType: string | undefined; data: string | undefined }[] = []
  if (isLegacyTtsModel(model)) {
    const parsed = legacyResponseSchema.safeParse(json)
    parts = (parsed.data?.candidates[0]?.content.parts ?? []).map((p) => ({
      mimeType: p.inlineData?.mimeType,
      data: p.inlineData?.data,
    }))
  } else {
    const parsed = dialogueResponseSchema.safeParse(json)
    parts = (parsed.data?.steps ?? [])
      .filter((step) => step.type === 'model_output')
      .flatMap((step) => step.content ?? [])
      .filter((item) => item.type === 'audio')
      .map((item) => ({ mimeType: item.mime_type, data: item.data }))
  }
  const pcm = Buffer.concat(parts.map((p) => Buffer.from(p.data ?? '', 'base64')))
  if (pcm.byteLength === 0) return null
  const mimeType = parts.find((p) => p.data)?.mimeType
  return { pcm: new Uint8Array(pcm), sampleRate: parseAudioMimeSampleRate(mimeType) }
}

/** Sample ranges of near-silence, in order. */
function silentRuns(pcm: Uint8Array, sampleRate: number): { from: number; to: number }[] {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  const samples = Math.floor(pcm.byteLength / 2)
  const frame = Math.max(1, Math.round(sampleRate * SILENCE_FRAME_SEC))
  const threshold = 32_768 * 10 ** (SILENCE_DB / 20)
  const runs: { from: number; to: number }[] = []
  for (let from = 0; from < samples; from += frame) {
    const to = Math.min(samples, from + frame)
    let sum = 0
    for (let i = from; i < to; i++) sum += view.getInt16(i * 2, true) ** 2
    if (Math.sqrt(sum / (to - from)) > threshold) continue
    const last = runs.at(-1)
    if (last?.to === from) last.to = to
    else runs.push({ from, to })
  }
  return runs
}

/**
 * Caps the pauses inside a take and trims the silence at its ends, so the gaps between takes are
 * the ones we choose. All-silent audio comes back unchanged.
 */
export function trimSilence(pcm: Uint8Array, sampleRate = DEFAULT_PCM_SAMPLE_RATE): Uint8Array {
  const samples = Math.floor(pcm.byteLength / 2)
  const keepAtEnds = Math.round(sampleRate * SILENCE_KEEP_SEC)
  const kept: Uint8Array[] = []
  let cursor = 0
  for (const { from, to } of silentRuns(pcm, sampleRate)) {
    if (from === 0 && to === samples) return pcm
    const length = to - from
    const atEnd = from === 0 || to === samples
    const keep = Math.min(length, atEnd ? keepAtEnds : Math.round(sampleRate * PAUSE_MAX_SEC))
    if (keep === length) continue
    // Cut from the middle, so both voices keep their own tail and lead-in.
    const head = from === 0 ? 0 : to === samples ? keep : Math.floor(keep / 2)
    kept.push(pcm.subarray(cursor * 2, (from + head) * 2))
    cursor = to - (keep - head)
  }
  kept.push(pcm.subarray(cursor * 2, samples * 2))
  return new Uint8Array(Buffer.concat(kept))
}

/** Whether a take is far too short or long for its words. */
export function isImplausibleDuration(chunk: ScriptChunk, durationSec: number): boolean {
  const chars = chunk.turns.reduce((sum, t) => sum + spokenText(t.text).length, 0)
  const cues = chunk.turns.reduce(
    (sum, t) => sum + parseTurnText(t.text).filter((s) => s.type === 'cue').length,
    0,
  )
  return (
    durationSec < chars / MAX_CHARS_PER_SEC ||
    durationSec > chars / MIN_CHARS_PER_SEC + cues * 2 + DURATION_SLACK_SEC
  )
}

/** A failure another attempt may fix. */
class RetryableTtsError extends Error {}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new Error('Cancelled')
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('Cancelled'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** A failure that would only repeat. */
class FatalTtsError extends Error {}

async function requestAudio(opts: {
  apiKey: string
  model: string
  chunk: ScriptChunk
  request: { url: string; body: string }
  fetchFn: TtsFetch
  signal?: AbortSignal
}): Promise<Audio> {
  const label = `segment ${opts.chunk.index + 1}`
  let json: unknown
  try {
    const res = await opts.fetchFn(opts.request.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': opts.apiKey,
      },
      body: opts.request.body,
      signal: opts.signal,
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      const message = `Gemini TTS failed (${res.status}): ${detail.slice(0, 300)}`
      throw isRetryableStatus(res.status)
        ? new RetryableTtsError(message)
        : new FatalTtsError(message)
    }
    json = await res.json()
  } catch (err) {
    if (err instanceof FatalTtsError) throw err
    // Anything else here is a dropped connection or a garbled body.
    throw new RetryableTtsError(err instanceof Error ? err.message : String(err))
  }

  const audio = readAudio(opts.model, json)
  if (!audio) throw new RetryableTtsError(`Gemini TTS returned no audio for ${label}`)
  const pcm = trimSilence(audio.pcm, audio.sampleRate)
  const durationSec = pcmDurationSec(pcm.byteLength, audio.sampleRate)
  if (isImplausibleDuration(opts.chunk, durationSec)) {
    throw new RetryableTtsError(
      `Gemini TTS returned ${Math.round(durationSec)}s of audio for ${label}, which doesn't fit its script`,
    )
  }
  return { pcm, sampleRate: audio.sampleRate }
}

export async function synthesizeChunk(opts: {
  apiKey: string
  model: string
  chunk: ScriptChunk
  request: { url: string; body: string }
  fetchFn?: TtsFetch
  signal?: AbortSignal
  retryDelayMs?: number
}): Promise<Audio> {
  const baseDelay = opts.retryDelayMs ?? BASE_RETRY_MS
  for (let attempt = 0; ; attempt++) {
    if (opts.signal?.aborted) throw new Error('Cancelled')
    try {
      return await requestAudio({ ...opts, fetchFn: opts.fetchFn ?? fetch })
    } catch (err) {
      if (opts.signal?.aborted) throw new Error('Cancelled')
      if (!(err instanceof RetryableTtsError) || attempt >= MAX_RETRIES) throw err
      await sleepWithAbort(baseDelay * 2 ** attempt, opts.signal)
    }
  }
}

const chunkMetaSchema = z.object({ sampleRate: z.number().positive(), fingerprint: z.string() })

export async function synthesizePodcastChunks(opts: {
  apiKey: string
  model: string
  script: PodcastScript
  options: PodcastOptions
  tmpDir: string
  fetchFn?: TtsFetch
  signal?: AbortSignal
  retryDelayMs?: number
  onProgress?: (done: number, total: number) => void | Promise<void>
}): Promise<{ chunks: SynthesizedChunk[]; scriptWithTimestamps: PodcastScript }> {
  const chunks = chunkScriptTurns(opts.script.turns, opts.script.chapters)
  const chapterStarts = new Set(opts.script.chapters.map((c) => c.turnIndex))
  const results: SynthesizedChunk[] = []
  let elapsedSec = 0

  await opts.onProgress?.(0, chunks.length)

  for (const chunk of chunks) {
    if (opts.signal?.aborted) throw new Error('Cancelled')
    const filename = `chunk-${String(chunk.index).padStart(3, '0')}.pcm`
    const metaFilename = `chunk-${String(chunk.index).padStart(3, '0')}.json`
    const chunkPath = join(opts.tmpDir, filename)
    const metaPath = join(opts.tmpDir, metaFilename)

    const request = buildTtsRequest(chunk, opts.options, opts.model, chunks.length)
    const fingerprint = createHash('sha256').update(`${request.url}\n${request.body}`).digest('hex')

    let sampleRate = DEFAULT_PCM_SAMPLE_RATE
    let byteLength = 0

    // Reuse a chunk already synthesized for exactly this request (text, voices and model).
    if (existsSync(chunkPath) && existsSync(metaPath)) {
      const info = await stat(chunkPath).catch(() => null)
      const metaRaw = await readFile(metaPath, 'utf-8').catch(() => null)
      if (info && info.size > 0 && metaRaw) {
        try {
          const meta = chunkMetaSchema.parse(JSON.parse(metaRaw))
          if (meta.fingerprint === fingerprint) {
            sampleRate = meta.sampleRate
            byteLength = info.size
          }
        } catch {
          byteLength = 0
        }
      }
    }

    if (byteLength === 0) {
      const synthesized = await synthesizeChunk({
        apiKey: opts.apiKey,
        model: opts.model,
        chunk,
        request,
        fetchFn: opts.fetchFn,
        signal: opts.signal,
        retryDelayMs: opts.retryDelayMs,
      })
      sampleRate = synthesized.sampleRate
      byteLength = synthesized.pcm.byteLength
      await writeFile(chunkPath, synthesized.pcm)
      await writeFile(metaPath, JSON.stringify({ sampleRate, fingerprint }))
    }

    const durationSec = pcmDurationSec(byteLength, sampleRate)
    const isLast = chunk.index === chunks.length - 1
    const gapAfterSec = isLast
      ? 0
      : chapterStarts.has(chunk.endTurn)
        ? CHAPTER_GAP_SEC
        : TURN_GAP_SEC
    results.push({
      index: chunk.index,
      path: chunkPath,
      sampleRate,
      durationSec,
      startTurn: chunk.startTurn,
      endTurn: chunk.endTurn,
      startSec: elapsedSec,
      gapAfterSec,
    })
    elapsedSec += durationSec + gapAfterSec
    await opts.onProgress?.(chunk.index + 1, chunks.length)
  }

  // Estimate chapter start timestamps inside their chunk by how much of its text comes before.
  const chars = (from: number, to: number): number =>
    opts.script.turns.slice(from, to).reduce((sum, t) => sum + spokenText(t.text).length, 0)
  const chapters = opts.script.chapters.map((chapter) => {
    const owner = results.find(
      (c) => chapter.turnIndex >= c.startTurn && chapter.turnIndex < c.endTurn,
    )
    if (!owner) return chapter
    const total = Math.max(1, chars(owner.startTurn, owner.endTurn))
    const offsetRatio = chars(owner.startTurn, chapter.turnIndex) / total
    return {
      ...chapter,
      startSec: Math.round((owner.startSec + owner.durationSec * offsetRatio) * 10) / 10,
    }
  })

  return {
    chunks: results,
    scriptWithTimestamps: {
      ...opts.script,
      chapters,
    },
  }
}
