import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import {
  buildTtsRequest,
  isImplausibleDuration,
  parseAudioMimeSampleRate,
  pcmDurationSec,
  synthesizePodcastChunks,
  trimSilence,
} from './podcast-tts.ts'
import { DEFAULT_SPEAKERS } from './podcasts.ts'

const OPTIONS = { length: 'short' as const, speakers: DEFAULT_SPEAKERS }

const CHUNK = {
  index: 0,
  startTurn: 0,
  endTurn: 2,
  turns: [
    { speaker: 'Host1' as const, text: 'Hello Sam! |hey| <laugh> Ready?' },
    { speaker: 'Host2' as const, text: 'Hey Alex!' },
  ],
}

/** A 24 kHz tone: something that isn't silence. */
function pcmTone(seconds: number): Uint8Array {
  const samples = Int16Array.from({ length: 24_000 * seconds }, (_, i) => 8000 * Math.sin(i / 10))
  return new Uint8Array(samples.buffer)
}

describe('podcast-tts', () => {
  it('parses PCM sample rate and computes duration', () => {
    expect(parseAudioMimeSampleRate('audio/L16;codec=pcm;rate=24000')).toBe(24000)
    expect(parseAudioMimeSampleRate('audio/L16; rate=16000')).toBe(16000)
    expect(parseAudioMimeSampleRate(undefined)).toBe(24000)
    expect(pcmDurationSec(48000, 24000)).toBe(1)
  })

  it('sends one item per turn to current models, with the performance markup intact', () => {
    const { url, body } = buildTtsRequest(CHUNK, OPTIONS, 'gemini-3.8-flash-tts', 1)
    expect(url).toMatch(/\/v1beta\/interactions$/)
    expect(JSON.parse(body)).toMatchObject({
      model: 'gemini-3.8-flash-tts',
      store: false,
      input: [
        {
          type: 'user_input',
          content: [
            {
              type: 'text',
              text: 'Hello Sam! |hey| <laugh> Ready?',
              annotations: [{ type: 'speech_metadata', speaker: 'Alex' }],
            },
            {
              type: 'text',
              text: 'Hey Alex!',
              annotations: [{ type: 'speech_metadata', speaker: 'Sam' }],
            },
          ],
        },
      ],
      response_format: { type: 'audio', mime_type: 'audio/l16' },
      generation_config: {
        speech_config: {
          speakers: [
            { speaker: 'Alex', voice: 'Callirrhoe' },
            { speaker: 'Sam', voice: 'Umbriel' },
          ],
        },
      },
    })
  })

  it('sends older models one prompt in the markup they understand', () => {
    const { url, body } = buildTtsRequest(CHUNK, OPTIONS, 'gemini-2.5-flash-preview-tts', 1)
    expect(url).toMatch(/gemini-2\.5-flash-preview-tts:generateContent$/)
    const parsed: unknown = JSON.parse(body)
    expect(parsed).toMatchObject({
      contents: [
        { parts: [{ text: expect.stringContaining('Alex: Hello Sam! [laugh] Ready?\nSam: Hey') }] },
      ],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          multiSpeakerVoiceConfig: {
            speakerVoiceConfigs: [
              {
                speaker: 'Alex',
                voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Callirrhoe' } },
              },
              { speaker: 'Sam', voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Umbriel' } } },
            ],
          },
        },
      },
    })
  })

  it('trims silence at the ends of a take and caps the pauses inside it', () => {
    const take = (...parts: Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts))
    const silence = (seconds: number): Uint8Array => new Uint8Array(48_000 * seconds)
    const seconds = (pcm: Uint8Array): number => pcmDurationSec(pcm.byteLength)

    expect(seconds(trimSilence(take(silence(0.5), pcmTone(1), silence(0.5))))).toBeCloseTo(1.16, 1)
    // Pauses stay as performed, except dead air.
    expect(seconds(trimSilence(take(pcmTone(1), silence(0.8), pcmTone(1))))).toBeCloseTo(2.8, 2)
    expect(seconds(trimSilence(take(pcmTone(1), silence(4), pcmTone(1))))).toBeCloseTo(3.1, 1)
    const silent = silence(1)
    expect(trimSilence(silent)).toBe(silent)
  })

  it('spots takes that were cut off or looped', () => {
    const chunk = {
      ...CHUNK,
      turns: [{ speaker: 'Host1' as const, text: 'word '.repeat(200).trim() }],
    }
    expect(isImplausibleDuration(chunk, 60)).toBe(false)
    expect(isImplausibleDuration(chunk, 5)).toBe(true)
    expect(isImplausibleDuration(chunk, 400)).toBe(true)
  })

  it('synthesizes chunks with retry & resume', async () => {
    const tmp = await tempDir('corvus-tts-tmp-')
    const b64 = Buffer.from(pcmTone(1)).toString('base64')

    let calls = 0
    const fetchMock: typeof fetch = async (_url, init) => {
      calls += 1
      const headers = init?.headers as Record<string, string> | undefined
      expect(headers?.['x-goog-api-key']).toBe('test-key')
      if (calls === 1) {
        return new Response('rate limit', { status: 429 })
      }
      return new Response(
        JSON.stringify({
          status: 'completed',
          steps: [
            {
              type: 'model_output',
              content: [{ type: 'audio', mime_type: 'audio/l16; rate=24000', data: b64 }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }

    const script = {
      title: 'Test Episode',
      summary: 'Summary',
      chapters: [{ title: 'Start', turnIndex: 0 }],
      turns: [
        { speaker: 'Host1' as const, text: 'Hello' },
        { speaker: 'Host2' as const, text: 'Hi' },
      ],
    }

    const progress: [number, number][] = []
    const res = await synthesizePodcastChunks({
      apiKey: 'test-key',
      model: 'gemini-3.8-flash-tts',
      script,
      options: OPTIONS,
      tmpDir: tmp,
      fetchFn: fetchMock,
      retryDelayMs: 1,
      onProgress: (done, total) => {
        progress.push([done, total])
      },
    })

    expect(calls).toBe(2) // 1 retry after 429 + 1 success
    expect(progress).toEqual([
      [0, 1],
      [1, 1],
    ])
    expect(res.chunks).toHaveLength(1)
    expect(res.chunks[0]?.durationSec).toBe(1)
    expect(res.scriptWithTimestamps.chapters[0]?.startSec).toBe(0)
    expect(existsSync(join(tmp, 'chunk-000.pcm'))).toBe(true)

    // Re-running on the same tmpDir reuses cached chunk without fetching again.
    let secondCalls = 0
    const resumed = await synthesizePodcastChunks({
      apiKey: 'test-key',
      model: 'gemini-3.8-flash-tts',
      script,
      options: OPTIONS,
      tmpDir: tmp,
      fetchFn: async () => {
        secondCalls += 1
        return new Response('unexpected', { status: 500 })
      },
    })
    expect(secondCalls).toBe(0)
    expect(resumed.chunks[0]?.durationSec).toBe(1)

    // A changed script doesn't play back the old take.
    await synthesizePodcastChunks({
      apiKey: 'test-key',
      model: 'gemini-3.8-flash-tts',
      script: { ...script, turns: [{ speaker: 'Host1', text: 'Something else' }] },
      options: OPTIONS,
      tmpDir: tmp,
      fetchFn: fetchMock,
    })
    expect(calls).toBe(3)
  })
})
