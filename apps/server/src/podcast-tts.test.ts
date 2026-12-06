import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import {
  buildMultiSpeakerRequestBody,
  parseAudioMimeSampleRate,
  pcmDurationSec,
  synthesizePodcastChunks,
} from './podcast-tts.ts'
import { DEFAULT_SPEAKERS } from './podcasts.ts'

describe('podcast-tts', () => {
  it('parses PCM sample rate and computes duration', () => {
    expect(parseAudioMimeSampleRate('audio/L16;codec=pcm;rate=24000')).toBe(24000)
    expect(parseAudioMimeSampleRate('audio/L16; rate=16000')).toBe(16000)
    expect(parseAudioMimeSampleRate(undefined)).toBe(24000)
    expect(pcmDurationSec(48000, 24000)).toBe(1)
  })

  it('builds multiSpeakerVoiceConfig payload and synthesizes chunks with retry & resume', async () => {
    const tmp = await tempDir('corvus-tts-tmp-')
    const samplePcm = new Uint8Array(24_000 * 2) // 1 second of 24kHz 16-bit mono PCM
    const b64 = Buffer.from(samplePcm).toString('base64')

    const body = buildMultiSpeakerRequestBody(
      {
        index: 0,
        startTurn: 0,
        endTurn: 2,
        turns: [
          { speaker: 'Host1', text: 'Hello Sam!' },
          { speaker: 'Host2', text: 'Hey Alex!' },
        ],
      },
      { length: 'short', speakers: DEFAULT_SPEAKERS },
      1,
    )
    expect(body.generationConfig.responseModalities).toEqual(['AUDIO'])
    expect(body.generationConfig.speechConfig.multiSpeakerVoiceConfig.speakerVoiceConfigs).toEqual([
      { speaker: 'Alex', voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
      { speaker: 'Sam', voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } } },
    ])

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
          candidates: [
            {
              content: {
                parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: b64 } }],
              },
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
      model: 'gemini-2.5-flash-preview-tts',
      script,
      options: { length: 'short', speakers: DEFAULT_SPEAKERS },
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
    await writeFile(join(tmp, 'chunk-000.pcm'), samplePcm)
    let secondCalls = 0
    const resumed = await synthesizePodcastChunks({
      apiKey: 'test-key',
      model: 'gemini-2.5-flash-preview-tts',
      script,
      options: { length: 'short', speakers: DEFAULT_SPEAKERS },
      tmpDir: tmp,
      fetchFn: async () => {
        secondCalls += 1
        return new Response('unexpected', { status: 500 })
      },
    })
    expect(secondCalls).toBe(0)
    expect(resumed.chunks[0]?.durationSec).toBe(1)
  })
})
