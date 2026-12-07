/**
 * Podcast persistence, disk path guards, and capability detection.
 * Audio files live under `<data dir>/notebooks/<notebookId>/podcasts/<podcastId>/audio.mp3`.
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import type { ArtifactScope, ProvenanceDto } from '@corvus/shared/artifacts'
import {
  PODCAST_LENGTHS,
  PODCAST_STATUSES,
  PODCAST_VOICES,
  type PodcastCapabilityDto,
  type PodcastDto,
  type PodcastOptions,
  type PodcastScript,
  type PodcastStatus,
  type PodcastSummaryDto,
} from '@corvus/shared/podcasts'
import { z } from 'zod'
import { scopeSchema } from '../generators/schemas.ts'
import { notebookDir } from '../notebooks/cover.ts'

const execFileAsync = promisify(execFile)

const PODCAST_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]*$/
export const PODCAST_AUDIO_FILENAME = 'audio.mp3'

export const DEFAULT_SPEAKERS: PodcastOptions['speakers'] = [
  { speaker: 'Host1', name: 'Alex', voice: 'Callirrhoe' },
  { speaker: 'Host2', name: 'Sam', voice: 'Umbriel' },
]

export const podcastSpeakerSchema = z.object({
  speaker: z.enum(['Host1', 'Host2']),
  name: z.string().min(1).max(40),
  voice: z.enum(PODCAST_VOICES),
})

export const podcastOptionsSchema = z.object({
  length: z.enum(PODCAST_LENGTHS),
  focus: z.string().optional(),
  speakers: z.tuple([podcastSpeakerSchema, podcastSpeakerSchema]),
})

export const podcastTurnSchema = z.object({
  speaker: z.enum(['Host1', 'Host2']),
  text: z.string().min(1),
  citations: z.array(z.string().min(1)).optional(),
})

export const podcastChapterSchema = z.object({
  title: z.string().min(1).max(120),
  turnIndex: z.number().int().min(0),
  startSec: z.number().min(0).optional(),
})

export const podcastScriptSchema = z.object({
  title: z.string().min(1).max(120),
  summary: z.string().min(1).max(1000),
  chapters: z.array(podcastChapterSchema),
  turns: z.array(podcastTurnSchema).min(1),
})

const provenanceArraySchema = z.array(
  z.object({
    sourceId: z.string().min(1),
    path: z.string().min(1),
    version: z.string(),
  }),
)

export type PodcastRow = {
  id: string
  notebookId: string
  threadId: string | null
  title: string
  status: PodcastStatus
  stageDetail: string | null
  progressDone: number
  progressTotal: number
  scope: ArtifactScope
  options: PodcastOptions
  script: PodcastScript | null
  provenance: ProvenanceDto[]
  audioFile: string | null
  durationSec: number | null
  bytes: number | null
  model: string | null
  ttsModel: string | null
  error: string | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

function str(row: Record<string, unknown>, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') throw new Error(`Expected string column ${key}`)
  return value
}

function strOrNull(row: Record<string, unknown>, key: string): string | null {
  const value = row[key]
  return typeof value === 'string' ? value : null
}

function num(row: Record<string, unknown>, key: string): number {
  const value = row[key]
  if (typeof value === 'number') return value
  if (typeof value === 'bigint') return Number(value)
  throw new Error(`Expected number column ${key}`)
}

function numOrNull(row: Record<string, unknown>, key: string): number | null {
  const value = row[key]
  return value === null || value === undefined ? null : num(row, key)
}

function parseStatus(value: string): PodcastStatus {
  if ((PODCAST_STATUSES as readonly string[]).includes(value)) {
    return value as PodcastStatus
  }
  throw new Error(`Unknown podcast status: ${value}`)
}

function toRow(row: Record<string, unknown>): PodcastRow {
  const scriptRaw = strOrNull(row, 'script_json')
  return {
    id: str(row, 'id'),
    notebookId: str(row, 'notebook_id'),
    threadId: strOrNull(row, 'thread_id'),
    title: str(row, 'title'),
    status: parseStatus(str(row, 'status')),
    stageDetail: strOrNull(row, 'stage_detail'),
    progressDone: num(row, 'progress_done'),
    progressTotal: num(row, 'progress_total'),
    scope: scopeSchema.parse(JSON.parse(str(row, 'scope_json'))),
    options: podcastOptionsSchema.parse(JSON.parse(str(row, 'options_json'))),
    script: scriptRaw ? podcastScriptSchema.parse(JSON.parse(scriptRaw)) : null,
    provenance: provenanceArraySchema.parse(JSON.parse(str(row, 'provenance_json'))),
    audioFile: strOrNull(row, 'audio_file'),
    durationSec: numOrNull(row, 'duration_sec'),
    bytes: numOrNull(row, 'bytes'),
    model: strOrNull(row, 'model'),
    ttsModel: strOrNull(row, 'tts_model'),
    error: strOrNull(row, 'error'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    completedAt: strOrNull(row, 'completed_at'),
  }
}

export function podcastsDirFor(notebooksDir: string, notebookId: string): string {
  return join(notebookDir(notebooksDir, notebookId), 'podcasts')
}

export function podcastDirFor(notebooksDir: string, notebookId: string, podcastId: string): string {
  if (!PODCAST_ID_RE.test(podcastId)) throw new Error(`Invalid podcast id: ${podcastId}`)
  return join(resolve(podcastsDirFor(notebooksDir, notebookId)), podcastId)
}

export function podcastAudioPath(
  notebooksDir: string,
  notebookId: string,
  podcastId: string,
  audioFile = PODCAST_AUDIO_FILENAME,
): string {
  if (audioFile !== PODCAST_AUDIO_FILENAME) {
    throw new Error(`Invalid podcast audio file: ${audioFile}`)
  }
  return join(podcastDirFor(notebooksDir, notebookId, podcastId), audioFile)
}

export function podcastTmpDir(notebooksDir: string, notebookId: string, podcastId: string): string {
  return join(podcastDirFor(notebooksDir, notebookId, podcastId), 'tmp')
}

export type CreatePodcastInput = {
  notebookId: string
  threadId?: string | null
  title: string
  scope: ArtifactScope
  options: PodcastOptions
  ttsModel?: string | null
}

export function createPodcast(db: DatabaseSync, input: CreatePodcastInput): PodcastRow {
  const id = randomUUID()
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO podcasts (
       id, notebook_id, thread_id, title, status, stage_detail,
       progress_done, progress_total, scope_json, options_json,
       provenance_json, tts_model, created_at, updated_at
     ) VALUES (?, ?, ?, ?, 'queued', 'Queued', 0, 0, ?, ?, '[]', ?, ?, ?)`,
  ).run(
    id,
    input.notebookId,
    input.threadId ?? null,
    input.title.trim() || 'Audio overview',
    JSON.stringify(input.scope),
    JSON.stringify(input.options),
    input.ttsModel ?? null,
    now,
    now,
  )
  const created = getPodcast(db, id)
  if (!created) throw new Error(`Failed to read created podcast ${id}`)
  return created
}

export function getPodcast(db: DatabaseSync, id: string): PodcastRow | null {
  const row = db.prepare('SELECT * FROM podcasts WHERE id = ?').get(id)
  return row ? toRow(row) : null
}

export function listPodcasts(db: DatabaseSync, notebookId: string): PodcastRow[] {
  return db
    .prepare('SELECT * FROM podcasts WHERE notebook_id = ? ORDER BY created_at DESC, rowid DESC')
    .all(notebookId)
    .map(toRow)
}

export function listQueuedPodcastIds(db: DatabaseSync): string[] {
  return db
    .prepare("SELECT id FROM podcasts WHERE status = 'queued' ORDER BY created_at ASC, rowid ASC")
    .all()
    .map((row) => str(row, 'id'))
}

export type PodcastPatch = {
  title?: string
  status?: PodcastStatus
  stageDetail?: string | null
  progressDone?: number
  progressTotal?: number
  script?: PodcastScript | null
  provenance?: ProvenanceDto[]
  audioFile?: string | null
  durationSec?: number | null
  bytes?: number | null
  model?: string | null
  ttsModel?: string | null
  error?: string | null
  completedAt?: string | null
}

export function updatePodcast(
  db: DatabaseSync,
  id: string,
  patch: PodcastPatch,
): PodcastRow | null {
  const existing = getPodcast(db, id)
  if (!existing) return null
  const updatedAt = new Date().toISOString()
  db.prepare(
    `UPDATE podcasts SET
       title = ?,
       status = ?,
       stage_detail = ?,
       progress_done = ?,
       progress_total = ?,
       script_json = ?,
       provenance_json = ?,
       audio_file = ?,
       duration_sec = ?,
       bytes = ?,
       model = ?,
       tts_model = ?,
       error = ?,
       updated_at = ?,
       completed_at = ?
     WHERE id = ?`,
  ).run(
    patch.title !== undefined ? patch.title : existing.title,
    patch.status !== undefined ? patch.status : existing.status,
    patch.stageDetail !== undefined ? patch.stageDetail : existing.stageDetail,
    patch.progressDone !== undefined ? patch.progressDone : existing.progressDone,
    patch.progressTotal !== undefined ? patch.progressTotal : existing.progressTotal,
    patch.script !== undefined
      ? patch.script === null
        ? null
        : JSON.stringify(patch.script)
      : existing.script === null
        ? null
        : JSON.stringify(existing.script),
    patch.provenance !== undefined
      ? JSON.stringify(
          patch.provenance.map(({ sourceId, path, version }) => ({ sourceId, path, version })),
        )
      : JSON.stringify(existing.provenance),
    patch.audioFile !== undefined ? patch.audioFile : existing.audioFile,
    patch.durationSec !== undefined ? patch.durationSec : existing.durationSec,
    patch.bytes !== undefined ? patch.bytes : existing.bytes,
    patch.model !== undefined ? patch.model : existing.model,
    patch.ttsModel !== undefined ? patch.ttsModel : existing.ttsModel,
    patch.error !== undefined ? patch.error : existing.error,
    updatedAt,
    patch.completedAt !== undefined ? patch.completedAt : existing.completedAt,
    id,
  )
  return getPodcast(db, id)
}

/** Marks any jobs left mid-flight by an earlier restart as failed so Retry can resume them. */
export function settleInterruptedPodcasts(db: DatabaseSync): number {
  const now = new Date().toISOString()
  const result = db
    .prepare(
      `UPDATE podcasts
       SET status = 'failed',
           stage_detail = 'Interrupted by server restart',
           error = 'Interrupted by server restart',
           updated_at = ?
       WHERE status IN ('scripting', 'synthesizing', 'stitching')`,
    )
    .run(now)
  return Number(result.changes)
}

export async function removePodcastFiles(
  notebooksDir: string,
  notebookId: string,
  podcastId: string,
): Promise<void> {
  await rm(podcastDirFor(notebooksDir, notebookId, podcastId), { recursive: true, force: true })
}

export async function ensurePodcastDirs(
  notebooksDir: string,
  notebookId: string,
  podcastId: string,
): Promise<{ dir: string; tmpDir: string }> {
  const dir = podcastDirFor(notebooksDir, notebookId, podcastId)
  const tmpDir = podcastTmpDir(notebooksDir, notebookId, podcastId)
  await mkdir(tmpDir, { recursive: true })
  return { dir, tmpDir }
}

export function deletePodcast(db: DatabaseSync, id: string): boolean {
  return db.prepare('DELETE FROM podcasts WHERE id = ?').run(id).changes > 0
}

export function toPodcastSummaryDto(row: PodcastRow, staleFiles = 0): PodcastSummaryDto {
  return {
    id: row.id,
    notebookId: row.notebookId,
    threadId: row.threadId,
    title: row.title,
    status: row.status,
    stageDetail: row.stageDetail,
    progressDone: row.progressDone,
    progressTotal: row.progressTotal,
    scope: row.scope,
    options: row.options,
    durationSec: row.durationSec,
    bytes: row.bytes,
    model: row.model,
    ttsModel: row.ttsModel,
    error: row.error,
    files: row.provenance.length,
    staleFiles,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt,
  }
}

export function toPodcastDto(
  row: PodcastRow,
  provenance: ProvenanceDto[],
  staleFiles: number,
): PodcastDto {
  return {
    ...toPodcastSummaryDto(row, staleFiles),
    script: row.script,
    provenance,
    audioUrl:
      row.status === 'ready' && row.audioFile
        ? `/api/podcasts/${encodeURIComponent(row.id)}/audio`
        : null,
  }
}

export function isPodcastActive(status: PodcastStatus): boolean {
  return (
    status === 'queued' ||
    status === 'scripting' ||
    status === 'synthesizing' ||
    status === 'stitching'
  )
}

export async function detectFfmpeg(
  ffmpegBin = 'ffmpeg',
  execFn: typeof execFileAsync = execFileAsync,
): Promise<boolean> {
  try {
    await execFn(ffmpegBin, ['-version'], { timeout: 5_000 })
    return true
  } catch {
    return false
  }
}

export function createPodcastCapabilityChecker(opts: {
  geminiApiKey: string | null
  ffmpegBin?: string
  detectFfmpegFn?: () => Promise<boolean>
}): () => Promise<PodcastCapabilityDto> {
  let cachedFfmpeg: boolean | null = null
  const checkFfmpeg = opts.detectFfmpegFn ?? (() => detectFfmpeg(opts.ffmpegBin ?? 'ffmpeg'))

  return async () => {
    if (!opts.geminiApiKey) {
      return {
        available: false,
        reason: 'Set GEMINI_API_KEY in .env to enable Gemini multi-speaker podcast generation.',
      }
    }
    if (cachedFfmpeg !== true) {
      cachedFfmpeg = await checkFfmpeg()
    }
    if (!cachedFfmpeg) {
      return {
        available: false,
        reason: 'Install ffmpeg on PATH (or set CORVUS_FFMPEG_BIN) to stitch podcast audio.',
      }
    }
    return { available: true, reason: null }
  }
}
