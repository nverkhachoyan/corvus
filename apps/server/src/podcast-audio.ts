/**
 * Audio stitching and mastering with `ffmpeg` and `ffprobe`.
 * Uses `execFile` with argument arrays only (no shell strings).
 */
import { execFile } from 'node:child_process'
import { rename, stat } from 'node:fs/promises'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { SynthesizedChunk } from './podcast-tts.ts'

const execFileAsync = promisify(execFile)

export type ExecFileFn = (
  file: string,
  args: readonly string[],
  options?: { signal?: AbortSignal; timeout?: number },
) => Promise<{ stdout: string; stderr: string }>

const LOUDNORM = 'loudnorm=I=-16:TP=-1.5:LRA=11'
const STITCH_TIMEOUT_MS = 180_000

/** What loudnorm's first pass measured, as it printed it. */
const loudnessSchema = z.object({
  input_i: z.string(),
  input_tp: z.string(),
  input_lra: z.string(),
  input_thresh: z.string(),
  target_offset: z.string(),
})
export type Loudness = z.infer<typeof loudnessSchema>

/** Reads the JSON loudnorm prints at the end of stderr; null when it's missing or the audio is silent. */
export function parseLoudness(stderr: string): Loudness | null {
  const start = stderr.lastIndexOf('{')
  const end = stderr.lastIndexOf('}')
  if (start === -1 || end < start) return null
  try {
    const parsed = loudnessSchema.parse(JSON.parse(stderr.slice(start, end + 1)))
    return Object.values(parsed).every((v) => Number.isFinite(Number(v))) ? parsed : null
  } catch {
    return null
  }
}

/**
 * `ffmpeg` arguments that concatenate the PCM chunks and either measure their loudness (`measure`)
 * or normalize it and encode an MP3. Given a measurement, normalizing is one constant gain; without
 * it, loudnorm rides the level and flattens the quiet and loud moments.
 */
export function buildFfmpegStitchArgs(
  chunks: readonly SynthesizedChunk[],
  output: { measure: true } | { path: string; loudness: Loudness | null },
): string[] {
  if (chunks.length === 0) {
    throw new Error('Cannot stitch zero audio chunks')
  }
  const args: string[] = ['-y']
  for (const chunk of chunks) {
    args.push('-f', 's16le', '-ar', String(chunk.sampleRate), '-ac', '1', '-i', chunk.path)
  }

  const filterParts: string[] = []
  const concatInputs: string[] = []
  chunks.forEach((chunk, i) => {
    const pad = chunk.gapAfterSec > 0 ? `,apad=pad_dur=${chunk.gapAfterSec}` : ''
    filterParts.push(`[${i}:a]aresample=24000${pad}[p${i}]`)
    concatInputs.push(`[p${i}]`)
  })

  const measuring = 'measure' in output
  const measured = measuring ? null : output.loudness
  const loudnorm = measuring
    ? `${LOUDNORM}:print_format=json`
    : measured
      ? `${LOUDNORM}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true`
      : LOUDNORM

  const filterComplex = [
    ...filterParts,
    `${concatInputs.join('')}concat=n=${chunks.length}:v=0:a=1,${loudnorm}[outa]`,
  ].join(';')

  args.push('-filter_complex', filterComplex, '-map', '[outa]')
  if (measuring) {
    args.push('-f', 'null', '-')
    return args
  }
  args.push(
    '-c:a',
    'libmp3lame',
    '-b:a',
    '128k',
    '-ac',
    '1',
    // loudnorm resamples to 192 kHz internally.
    '-ar',
    '44100',
    '-f',
    'mp3',
    output.path,
  )
  return args
}

export async function probeAudioDuration(
  audioPath: string,
  opts?: { ffprobeBin?: string; execFn?: ExecFileFn; signal?: AbortSignal },
): Promise<number | null> {
  const ffprobeBin = opts?.ffprobeBin ?? 'ffprobe'
  const execFn = opts?.execFn ?? (execFileAsync as ExecFileFn)
  try {
    const { stdout } = await execFn(
      ffprobeBin,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', audioPath],
      { signal: opts?.signal, timeout: 15_000 },
    )
    const parsed = JSON.parse(stdout) as { format?: { duration?: string } }
    const duration = Number(parsed.format?.duration)
    return Number.isFinite(duration) && duration >= 0 ? Math.round(duration * 10) / 10 : null
  } catch {
    return null
  }
}

export async function stitchPodcastAudio(opts: {
  chunks: readonly SynthesizedChunk[]
  outputPath: string
  ffmpegBin?: string
  ffprobeBin?: string
  execFn?: ExecFileFn
  signal?: AbortSignal
}): Promise<{ durationSec: number; bytes: number }> {
  const ffmpegBin = opts.ffmpegBin ?? 'ffmpeg'
  const execFn = opts.execFn ?? (execFileAsync as ExecFileFn)
  const tmpOutput = `${opts.outputPath}.tmp`
  const run = { signal: opts.signal, timeout: STITCH_TIMEOUT_MS }

  const pass1 = await execFn(ffmpegBin, buildFfmpegStitchArgs(opts.chunks, { measure: true }), run)
  const loudness = parseLoudness(pass1.stderr)
  await execFn(ffmpegBin, buildFfmpegStitchArgs(opts.chunks, { path: tmpOutput, loudness }), run)
  await rename(tmpOutput, opts.outputPath)

  const info = await stat(opts.outputPath)
  const probed = await probeAudioDuration(opts.outputPath, {
    ffprobeBin: opts.ffprobeBin,
    execFn,
    signal: opts.signal,
  })
  const fallbackDuration = opts.chunks.reduce((sum, c) => sum + c.durationSec + c.gapAfterSec, 0)
  return {
    durationSec: probed ?? Math.round(fallbackDuration * 10) / 10,
    bytes: info.size,
  }
}
