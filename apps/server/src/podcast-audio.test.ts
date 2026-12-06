import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import {
  buildFfmpegStitchArgs,
  type ExecFileFn,
  parseLoudness,
  stitchPodcastAudio,
} from './podcast-audio.ts'
import type { SynthesizedChunk } from './podcast-tts.ts'

const LOUDNESS = {
  input_i: '-19.2',
  input_tp: '-3.1',
  input_lra: '5.0',
  input_thresh: '-29.5',
  target_offset: '0.1',
}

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
        gapAfterSec: 0.25,
      },
      {
        index: 1,
        path: '/tmp/b.pcm',
        sampleRate: 24000,
        durationSec: 2.0,
        startTurn: 2,
        endTurn: 4,
        startSec: 1.75,
        gapAfterSec: 0,
      },
    ]
    const measure = buildFfmpegStitchArgs(chunks, { measure: true })
    expect(measure.slice(-3)).toEqual(['-f', 'null', '-'])
    expect(measure[measure.indexOf('-filter_complex') + 1]).toContain(
      'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json[outa]',
    )

    const args = buildFfmpegStitchArgs(chunks, { path: '/tmp/out.mp3.tmp', loudness: LOUDNESS })
    expect(args).toContain('-f')
    expect(args).toContain('s16le')
    expect(args).toContain('libmp3lame')
    const filter = args[args.indexOf('-filter_complex') + 1]
    expect(filter).toContain('[0:a]aresample=24000,apad=pad_dur=0.25[p0];[1:a]aresample=24000[p1]')
    expect(filter).toContain('concat=n=2:v=0:a=1,loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=-19.2:')
    expect(filter).toContain('linear=true[outa]')
    expect(args.at(-1)).toBe('/tmp/out.mp3.tmp')

    const unmeasured = buildFfmpegStitchArgs(chunks, { path: '/tmp/out.mp3.tmp', loudness: null })
    expect(unmeasured[unmeasured.indexOf('-filter_complex') + 1]).toContain(
      'loudnorm=I=-16:TP=-1.5:LRA=11[outa]',
    )
  })

  it('reads the loudness measurement, and ignores a missing or silent one', () => {
    expect(parseLoudness(`frame info\n${JSON.stringify(LOUDNESS)}\n`)).toEqual(LOUDNESS)
    expect(parseLoudness('no json here')).toBeNull()
    expect(parseLoudness(JSON.stringify({ ...LOUDNESS, input_i: '-inf' }))).toBeNull()
  })

  it('stitches via execFn, renames atomically, and probes duration', async () => {
    const dir = await tempDir('corvus-audio-')
    const outPath = join(dir, 'audio.mp3')
    const calls: { file: string; args: readonly string[] }[] = []

    const execMock: ExecFileFn = async (file, args) => {
      calls.push({ file, args })
      if (file === 'ffmpeg') {
        if (args.at(-1) === '-') return { stdout: '', stderr: JSON.stringify(LOUDNESS) }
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
          gapAfterSec: 0,
        },
      ],
      outputPath: outPath,
      execFn: execMock,
    })

    expect(calls.map((c) => c.file)).toEqual(['ffmpeg', 'ffmpeg', 'ffprobe'])
    expect(res.durationSec).toBe(3.8)
    expect(res.bytes).toBeGreaterThan(0)
  })
})
