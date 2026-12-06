import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { buildFfmpegStitchArgs, type ExecFileFn, stitchPodcastAudio } from './podcast-audio.ts'
import type { SynthesizedChunk } from './podcast-tts.ts'

describe('podcast-audio', () => {
  it('builds ffmpeg execFile argument arrays for multi-chunk stitching and loudnorm', () => {
    const chunks: SynthesizedChunk[] = [
      {
        index: 0,
        path: '/tmp/a.pcm',
        sampleRate: 24000,
        durationSec: 1.5,
        startTurn: 0,
        endTurn: 2,
        startSec: 0,
      },
      {
        index: 1,
        path: '/tmp/b.pcm',
        sampleRate: 24000,
        durationSec: 2.0,
        startTurn: 2,
        endTurn: 4,
        startSec: 1.75,
      },
    ]
    const args = buildFfmpegStitchArgs(chunks, '/tmp/out.mp3.tmp')
    expect(args).toContain('-f')
    expect(args).toContain('s16le')
    expect(args).toContain('libmp3lame')
    const fcIndex = args.indexOf('-filter_complex')
    expect(fcIndex).toBeGreaterThan(-1)
    expect(args[fcIndex + 1]).toContain('concat=n=2:v=0:a=1,loudnorm=I=-16:TP=-1.5:LRA=11[outa]')
    expect(args.at(-1)).toBe('/tmp/out.mp3.tmp')
  })

  it('stitches via execFn, renames atomically, and probes duration', async () => {
    const dir = await tempDir('corvus-audio-')
    const outPath = join(dir, 'audio.mp3')
    const calls: { file: string; args: readonly string[] }[] = []

    const execMock: ExecFileFn = async (file, args) => {
      calls.push({ file, args })
      if (file === 'ffmpeg') {
        const tmpFile = args.at(-1)
        if (!tmpFile) throw new Error('Missing output path')
        await writeFile(tmpFile, Buffer.from('ID3-fake-mp3-bytes'))
        return { stdout: '', stderr: '' }
      }
      if (file === 'ffprobe') {
        return { stdout: JSON.stringify({ format: { duration: '3.75' } }), stderr: '' }
      }
      throw new Error(`Unexpected binary: ${file}`)
    }

    const res = await stitchPodcastAudio({
      chunks: [
        {
          index: 0,
          path: join(dir, 'chunk-000.pcm'),
          sampleRate: 24000,
          durationSec: 3.75,
          startTurn: 0,
          endTurn: 2,
          startSec: 0,
        },
      ],
      outputPath: outPath,
      execFn: execMock,
    })

    expect(calls.map((c) => c.file)).toEqual(['ffmpeg', 'ffprobe'])
    expect(res.durationSec).toBe(3.8)
    expect(res.bytes).toBeGreaterThan(0)
  })
})
