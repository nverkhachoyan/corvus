/**
 * Gemini Multi-Speaker TTS client (`gemini-2.5-flash-preview-tts` / `gemini-2.5-pro-preview-tts`).
 *
 * Synthesizes chunked dialogue into raw 16-bit signed little-endian PCM files (`s16le`),
 * supporting resume from existing chunk files and bounded exponential backoff on 429/5xx.
 */
import { existsSync } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PodcastOptions, PodcastScript } from '@corvus/shared'
import { chunkScriptTurns, type ScriptChunk } from './podcast-script.ts'

export const DEFAULT_PCM_SAMPLE_RATE = 24_000
const MAX_RETRIES = 3
const BASE_RETRY_MS = 1_500

export type TtsFetch = typeof fetch

export type SynthesizedChunk = {
  index: number
  path: string
  sampleRate: number
  durationSec: number
  startTurn: number
  endTurn: number
  startSec: number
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

export function buildMultiSpeakerPrompt(
  chunk: ScriptChunk,
  options: PodcastOptions,
  totalChunks: number,
): string {
  const [h1, h2] = options.speakers
  const lines = chunk.turns.map((turn) => {
    const label = turn.speaker === 'Host1' ? h1.name : h2.name
    return `${label}: ${turn.text}`
  })
  const styleCue =
    chunk.index === 0
      ? `Read the following conversational podcast dialogue between ${h1.name} and ${h2.name} in an engaging, natural, warm tone:`
      : `Continue the conversational podcast dialogue between ${h1.name} and ${h2.name} smoothly in the same natural, warm tone (part ${chunk.index + 1} of ${totalChunks}):`
  return `${styleCue}\n${lines.join('\n')}`
}

export function buildMultiSpeakerRequestBody(
  chunk: ScriptChunk,
  options: PodcastOptions,
  totalChunks: number,
) {
  const [h1, h2] = options.speakers
  return {
    contents: [
      {
        parts: [{ text: buildMultiSpeakerPrompt(chunk, options, totalChunks) }],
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

export async function synthesizeChunk(opts: {
  apiKey: string
  model: string
  chunk: ScriptChunk
  totalChunks: number
  options: PodcastOptions
  fetchFn?: TtsFetch
  signal?: AbortSignal
  retryDelayMs?: number
}): Promise<{ pcm: Uint8Array; sampleRate: number }> {
  const fetchFn = opts.fetchFn ?? fetch
  const baseDelay = opts.retryDelayMs ?? BASE_RETRY_MS
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(opts.model)}:generateContent`
  const body = JSON.stringify(
    buildMultiSpeakerRequestBody(opts.chunk, opts.options, opts.totalChunks),
  )

  let lastError: Error | null = null
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (opts.signal?.aborted) throw new Error('Cancelled')
    let res: Response
    try {
      res = await fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': opts.apiKey,
        },
        body,
        signal: opts.signal,
      })
    } catch (err) {
      if (opts.signal?.aborted) throw new Error('Cancelled')
      lastError = err instanceof Error ? err : new Error(String(err))
      if (attempt < MAX_RETRIES) {
        await sleepWithAbort(baseDelay * 2 ** attempt, opts.signal)
        continue
      }
      throw lastError
    }

    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      const err = new Error(`Gemini TTS failed (${res.status}): ${detail.slice(0, 300)}`)
      if (isRetryableStatus(res.status) && attempt < MAX_RETRIES) {
        lastError = err
        await sleepWithAbort(baseDelay * 2 ** attempt, opts.signal)
        continue
      }
      throw err
    }

    const json = (await res.json()) as {
      candidates?: {
        content?: {
          parts?: { inlineData?: { mimeType?: string; data?: string } }[]
        }
      }[]
    }
    const parts = json.candidates?.[0]?.content?.parts ?? []
    const audioPart = parts.find(
      (p) => typeof p.inlineData?.data === 'string' && p.inlineData.data.length > 0,
    )
    const inlineData = audioPart?.inlineData
    if (!inlineData?.data) {
      throw new Error(`Gemini TTS returned no audio data for chunk ${opts.chunk.index + 1}`)
    }
    const pcm = Buffer.from(inlineData.data, 'base64')
    if (pcm.byteLength === 0) {
      throw new Error(`Gemini TTS returned empty audio buffer for chunk ${opts.chunk.index + 1}`)
    }
    return {
      pcm: new Uint8Array(pcm),
      sampleRate: parseAudioMimeSampleRate(inlineData.mimeType),
    }
  }

  throw lastError ?? new Error('Gemini TTS failed')
}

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
  const results: SynthesizedChunk[] = []
  let elapsedSec = 0

  await opts.onProgress?.(0, chunks.length)

  for (const chunk of chunks) {
    if (opts.signal?.aborted) throw new Error('Cancelled')
    const filename = `chunk-${String(chunk.index).padStart(3, '0')}.pcm`
    const metaFilename = `chunk-${String(chunk.index).padStart(3, '0')}.json`
    const chunkPath = join(opts.tmpDir, filename)
    const metaPath = join(opts.tmpDir, metaFilename)

    let sampleRate = DEFAULT_PCM_SAMPLE_RATE
    let byteLength = 0

    // Reuse an already-synthesized non-empty chunk on retry if its metadata exists.
    if (existsSync(chunkPath) && existsSync(metaPath)) {
      const info = await stat(chunkPath).catch(() => null)
      const metaRaw = await readFile(metaPath, 'utf-8').catch(() => null)
      if (info && info.size > 0 && metaRaw) {
        try {
          const meta = JSON.parse(metaRaw) as { sampleRate?: number }
          if (typeof meta.sampleRate === 'number' && meta.sampleRate > 0) {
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
        totalChunks: chunks.length,
        options: opts.options,
        fetchFn: opts.fetchFn,
        signal: opts.signal,
        retryDelayMs: opts.retryDelayMs,
      })
      sampleRate = synthesized.sampleRate
      byteLength = synthesized.pcm.byteLength
      await writeFile(chunkPath, synthesized.pcm)
      await writeFile(metaPath, JSON.stringify({ sampleRate }))
    }

    const durationSec = pcmDurationSec(byteLength, sampleRate)
    results.push({
      index: chunk.index,
      path: chunkPath,
      sampleRate,
      durationSec,
      startTurn: chunk.startTurn,
      endTurn: chunk.endTurn,
      startSec: elapsedSec,
    })
    elapsedSec += durationSec + (chunk.index < chunks.length - 1 ? 0.25 : 0)
    await opts.onProgress?.(chunk.index + 1, chunks.length)
  }

  // Estimate chapter start timestamps proportionally inside the chunk holding turnIndex.
  const chapters = opts.script.chapters.map((chapter) => {
    const owner = results.find(
      (c) => chapter.turnIndex >= c.startTurn && chapter.turnIndex < c.endTurn,
    )
    if (!owner) return chapter
    const span = Math.max(1, owner.endTurn - owner.startTurn)
    const offsetRatio = (chapter.turnIndex - owner.startTurn) / span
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
