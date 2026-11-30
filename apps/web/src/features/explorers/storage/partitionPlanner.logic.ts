/**
 * Pure model for the PartitionPlanner (the interactive counterpart of the
 * book's Figure 6-5). The disk is drawn as DISK_SLICES equal slices, each
 * standing for 1/40 of the disk: a band of neighbouring cylinders. Slice 0
 * holds the partition table (the book's "disk (master) record"); a real
 * table is a few sectors, drawn here far wider than life. In the GPT scheme
 * the last slice holds the backup table.
 *
 * For timing, slice 0 is at the outer edge and the last slice at the inner
 * edge (drives number sectors from the outside in), and seek times come from
 * the shared diskModel.
 */

import { averageSeekMs, type DiskConfig, periodMs } from '../disk/disk.logic.ts'
import { at, must } from '../kit/lookup.ts'

export type Use = 'fs' | 'swap' | 'raw'
export type Scheme = 'book' | 'gpt'
export type MountOpt = 'ro' | 'nosuid' | 'noexec'

export interface Partition {
  id: number
  start: number
  size: number
  use: Use
  /** Only meaningful for filesystems. */
  blockSize: 1024 | 4096
  /** Only meaningful for filesystems. */
  opts: Record<MountOpt, boolean>
}

export const DISK_SLICES = 40
export const MAX_PARTITIONS = 6
export const MIN_SIZE = 1

export const USE_LABEL: Record<Use, string> = {
  fs: 'Filesystem',
  swap: 'Swap area',
  raw: 'Raw (database)',
}

export const USES: Use[] = ['fs', 'swap', 'raw']
export const SCHEMES: Scheme[] = ['book', 'gpt']

export const SCHEME_LABEL: Record<Scheme, string> = {
  book: "Book's model: one record at the start",
  gpt: 'GPT: table at the start, backup at the end',
}

/** What each mount option does, in a few words (from mount(8)). */
export const OPT_EFFECT: Record<MountOpt, string> = {
  ro: 'files can be read but nothing can be created, changed or deleted',
  nosuid: 'set-user-ID and set-group-ID bits on programs here are ignored',
  noexec: 'programs stored here cannot be run directly',
}

/** Slices at the end of the disk reserved by the scheme (GPT's backup table). */
export const tailSlices = (scheme: Scheme) => (scheme === 'gpt' ? 1 : 0)
/** First slice after the last usable one. */
export const usableEnd = (scheme: Scheme) => DISK_SLICES - tailSlices(scheme)

/** The toy disk used for seek timing: one track (cylinder band) per slice. */
export const PLANNER_DISK: DiskConfig = {
  platters: 3,
  tracks: DISK_SLICES,
  sectors: 8,
  zoned: false,
  sectorsPerBlock: 2,
  rpm: 7200,
}

const NO_OPTS: Record<MountOpt, boolean> = { ro: false, nosuid: false, noexec: false }

export const INITIAL_PARTITIONS: Partition[] = [
  { id: 1, start: 1, size: 9, use: 'fs', blockSize: 4096, opts: { ...NO_OPTS } },
  { id: 2, start: 10, size: 4, use: 'swap', blockSize: 4096, opts: { ...NO_OPTS } },
  { id: 3, start: 14, size: 12, use: 'fs', blockSize: 4096, opts: { ...NO_OPTS } },
  { id: 4, start: 26, size: 8, use: 'raw', blockSize: 4096, opts: { ...NO_OPTS } },
]

export type Segment =
  | { kind: 'record'; start: number; size: number }
  | { kind: 'backup'; start: number; size: number }
  | { kind: 'part'; start: number; size: number; part: Partition; n: number }
  | { kind: 'free'; start: number; size: number }

export const sorted = (parts: Partition[]) => [...parts].sort((a, b) => a.start - b.start)

/** The whole disk as consecutive segments: table, partitions, free gaps, backup. */
export function segments(parts: Partition[], scheme: Scheme): Segment[] {
  const out: Segment[] = [{ kind: 'record', start: 0, size: 1 }]
  const end = usableEnd(scheme)
  let at = 1
  sorted(parts).forEach((p, i) => {
    if (p.start > at) out.push({ kind: 'free', start: at, size: p.start - at })
    out.push({ kind: 'part', start: p.start, size: p.size, part: p, n: i + 1 })
    at = p.start + p.size
  })
  if (at < end) out.push({ kind: 'free', start: at, size: end - at })
  if (scheme === 'gpt') out.push({ kind: 'backup', start: end, size: 1 })
  return out
}

/** Partition number (1-based, in disk order) of a partition id. */
export const numberOf = (parts: Partition[], id: number) =>
  sorted(parts).findIndex((p) => p.id === id) + 1

/** Can this layout use the scheme? (GPT needs the last slice free.) */
export const fitsScheme = (parts: Partition[], scheme: Scheme) =>
  parts.every((p) => p.start + p.size <= usableEnd(scheme))

export type GrowResult =
  | { ok: true }
  | { ok: false; reason: 'neighbour'; neighbour: number }
  | { ok: false; reason: 'end' }

/** Try to move a partition's end one slice further in. */
export function growEnd(
  parts: Partition[],
  id: number,
  scheme: Scheme,
): { parts: Partition[]; result: GrowResult } {
  const list = sorted(parts)
  const i = list.findIndex((p) => p.id === id)
  const p = at(list, i)
  const end = p.start + p.size // first slice after the partition
  if (end >= usableEnd(scheme)) return { parts, result: { ok: false, reason: 'end' } }
  const next = list[i + 1]
  if (next && next.start === end)
    return { parts, result: { ok: false, reason: 'neighbour', neighbour: i + 2 } }
  return {
    parts: parts.map((q) => (q.id === id ? { ...q, size: q.size + 1 } : q)),
    result: { ok: true },
  }
}

export function shrinkEnd(parts: Partition[], id: number): Partition[] | null {
  const p = must(
    parts.find((q) => q.id === id),
    'partition',
  )
  if (p.size <= MIN_SIZE) return null
  return parts.map((q) => (q.id === id ? { ...q, size: q.size - 1 } : q))
}

/** Add a partition at the start of a free gap, filling up to `want` slices of it. */
export function addInGap(
  parts: Partition[],
  start: number,
  gapSize: number,
  want = 6,
): { parts: Partition[]; id: number } | null {
  if (parts.length >= MAX_PARTITIONS || gapSize < MIN_SIZE) return null
  const id = Math.max(0, ...parts.map((p) => p.id)) + 1
  const p: Partition = {
    id,
    start,
    size: Math.min(gapSize, want),
    use: 'fs',
    blockSize: 4096,
    opts: { ...NO_OPTS },
  }
  return { parts: [...parts, p], id }
}

/** Which segment covers a slice? */
export function segmentAt(parts: Partition[], scheme: Scheme, slice: number): Segment {
  return must(
    segments(parts, scheme).find((s) => slice >= s.start && slice < s.start + s.size),
    `segment at slice ${slice}`,
  )
}

/** Average seek for random requests inside slices first..last vs over the whole disk. */
export function seekComparison(first: number, last: number) {
  return {
    inside: averageSeekMs(first, last, PLANNER_DISK),
    whole: averageSeekMs(0, DISK_SLICES - 1, PLANNER_DISK),
  }
}

/** Average rotational delay of the planner's drive: half a revolution. */
export const AVG_ROTATION_MS = periodMs(PLANNER_DISK.rpm) / 2

/**
 * Block-size trade-off for the filesystem panel. Every file occupies a whole
 * number of blocks, so the unused tail of its last block is wasted; a big file
 * is made of many blocks for the filesystem to track.
 */
export const SMALL_FILES = 10_000
export const SMALL_FILE_BYTES = 300
export const BIG_FILE_BYTES = 1024 ** 3 // 1 GiB

export function blockTradeoff(blockSize: number) {
  const perSmall = Math.ceil(SMALL_FILE_BYTES / blockSize) * blockSize
  return {
    /** Bytes of disk used by SMALL_FILES files of SMALL_FILE_BYTES each. */
    smallUsed: SMALL_FILES * perSmall,
    /** Of which wasted (allocated but holding no data). */
    smallWasted: SMALL_FILES * (perSmall - SMALL_FILE_BYTES),
    /** Blocks that make up one BIG_FILE_BYTES file. */
    bigBlocks: Math.ceil(BIG_FILE_BYTES / blockSize),
  }
}

/** The option string a tool like findmnt would print for a filesystem. */
export function optString(p: Partition): string {
  const list = [p.opts.ro ? 'ro' : 'rw']
  if (p.opts.nosuid) list.push('nosuid')
  if (p.opts.noexec) list.push('noexec')
  return list.join(',')
}

export function fmtBytes(n: number): string {
  if (n >= 1024 ** 3) return `${+(n / 1024 ** 3).toFixed(1)} GiB`
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MiB`
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KiB`
  return `${n} B`
}
