/**
 * Audio stitching and mastering with `ffmpeg` and `ffprobe`.
 * Uses `execFile` with argument arrays only (no shell strings).
 */
import { execFile } from 'node:child_process'
import { rename, stat } from 'node:fs/promises'
import { promisify } from 'node:util'
import type { SynthesizedChunk } from './podcast-tts.ts'

const execFileAsync = promisify(execFile)

export type ExecFileFn = (
  file: string,
  args: readonly string[],
  options?: { signal?: AbortSignal; timeout?: number },
) => Promise<{ stdout: string; stderr: string }>

export const DEFAULT_INTER_CHUNK_GAP_SEC = 0.25

/** Builds the `ffmpeg` argument array for concatenating PCM chunks, normalizing loudness, and encoding MP3. */
export function buildFfmpegStitchArgs(
  chunks: readonly SynthesizedChunk[],
  outputTmpPath: string,
  gapSec = DEFAULT_INTER_CHUNK_GAP_SEC,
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
  for (let i = 0; i < chunks.length; i++) {
    const paddedLabel = `p${i}`
    if (i < chunks.length - 1 && gapSec > 0) {
      filterParts.push(`[${i}:a]aresample=24000,apad=pad_dur=${gapSec}[${paddedLabel}]`)
    } else {
      filterParts.push(`[${i}:a]aresample=24000[${paddedLabel}]`)
    }
    concatInputs.push(`[${paddedLabel}]`)
  }

  const filterComplex = [
    ...filterParts,
    `${concatInputs.join('')}concat=n=${chunks.length}:v=0:a=1,loudnorm=I=-16:TP=-1.5:LRA=11[outa]`,
  ].join(';')

  args.push(
    '-filter_complex',
    filterComplex,
    '-map',
    '[outa]',
    '-c:a',
    'libmp3lame',
    '-b:a',
    '128k',
    '-ac',
    '1',
    '-f',
    'mp3',
    outputTmpPath,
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
  const args = buildFfmpegStitchArgs(opts.chunks, tmpOutput)

  await execFn(ffmpegBin, args, { signal: opts.signal, timeout: 120_000 })
  await rename(tmpOutput, opts.outputPath)

  const info = await stat(opts.outputPath)
  const probed = await probeAudioDuration(opts.outputPath, {
    ffprobeBin: opts.ffprobeBin,
    execFn,
    signal: opts.signal,
  })
  const fallbackDuration = opts.chunks.reduce(
    (sum, c, idx) =>
      sum + c.durationSec + (idx < opts.chunks.length - 1 ? DEFAULT_INTER_CHUNK_GAP_SEC : 0),
    0,
  )
  return {
    durationSec: probed ?? Math.round(fallbackDuration * 10) / 10,
    bytes: info.size,
  }
}
