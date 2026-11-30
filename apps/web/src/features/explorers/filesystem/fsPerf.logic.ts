/**
 * Pure models for Section 6.5 (Performance Considerations):
 *  1. Locality simulator (single inode table vs ext2/3/4 block groups, with
 *     optional inode caching and SSD comparison), reusing diskModel.ts's
 *     40-track 7200 RPM seek and rotation functions read-only.
 *  2. Block-size trade-off explorer (internal fragmentation vs block count
 *     across four realistic fixed file-size workloads).
 *
 * Tutoring constraints (Chapter 6 exercises, pp. 309-310):
 *  - No indirect-block count calculator (Ex. 1-2).
 *  - No block-group capacity formula for arbitrary 2^B (Ex. 3).
 */

import { type DiskConfig, periodMs, seekMs } from '../disk/disk.logic.ts'
import { at } from '../kit/lookup.ts'

/** Same 40-track (40-cylinder-band), 7200 RPM toy disk used in Section 6.2. */
export const PERF_TRACKS = 40
export const PERF_GROUPS = 8
export const TRACKS_PER_GROUP = PERF_TRACKS / PERF_GROUPS // 5 tracks per group

export const PERF_DISK: DiskConfig = {
  platters: 3,
  tracks: PERF_TRACKS,
  sectors: 8,
  zoned: false,
  sectorsPerBlock: 2,
  rpm: 7200,
}

export const AVG_ROTATION_MS = periodMs(PERF_DISK.rpm) / 2 // 4.1667 ms

export type LocalityLayout = 'single-table' | 'block-groups'
export type MediaKind = 'hdd' | 'ssd'

export interface ReadHop {
  step: number
  file: string
  what: 'inode' | 'data'
  fromTrack: number
  toTrack: number
  distance: number
  cached: boolean
  seekMs: number
  rotationMs: number
}

export interface LocalitySummary {
  hops: ReadHop[]
  diskReads: number
  totalTracksMoved: number
  totalSeekMs: number
  totalRotationMs: number
  totalOverheadMs: number
}

const SAMPLE_FILES = ['a.c', 'b.c', 'c.c', 'd.c', 'e.c', 'f.c'] as const

/**
 * Data tracks for the six files under each layout:
 *  - single-table: all inodes sit at track 0; data blocks ended up spread
 *    across tracks 20..38 after earlier files filled tracks 1..19.
 *  - block-groups: the directory and all six files live in Block Group 4
 *    (tracks 20..24), with the group's inode table at track 20 and data blocks
 *    right beside it on tracks 21..23.
 */
const SINGLE_TABLE_DATA_TRACKS = [20, 23, 27, 30, 34, 38] as const
const GROUP_INODE_TRACK = 20
const GROUP_DATA_TRACKS = [21, 21, 22, 22, 23, 23] as const

export function simulateDirectoryRead(
  layout: LocalityLayout,
  inodesCached: boolean,
  media: MediaKind,
): LocalitySummary {
  const hops: ReadHop[] = []
  let head = 0
  let step = 0
  let diskReads = 0
  let totalTracksMoved = 0
  let totalSeek = 0
  let totalRot = 0

  SAMPLE_FILES.forEach((file, i) => {
    const inodeTrack = layout === 'single-table' ? 0 : GROUP_INODE_TRACK
    const dataTrack = at(
      layout === 'single-table' ? SINGLE_TABLE_DATA_TRACKS : GROUP_DATA_TRACKS,
      i,
    )

    // Step 1: read the file's inode
    step += 1
    if (inodesCached) {
      hops.push({
        step,
        file,
        what: 'inode',
        fromTrack: head,
        toTrack: head,
        distance: 0,
        cached: true,
        seekMs: 0,
        rotationMs: 0,
      })
    } else {
      const dist = Math.abs(inodeTrack - head)
      const s = media === 'hdd' ? seekMs(dist, PERF_DISK) : 0
      const r = media === 'hdd' ? AVG_ROTATION_MS : 0
      hops.push({
        step,
        file,
        what: 'inode',
        fromTrack: head,
        toTrack: inodeTrack,
        distance: dist,
        cached: false,
        seekMs: s,
        rotationMs: r,
      })
      head = inodeTrack
      diskReads += 1
      totalTracksMoved += dist
      totalSeek += s
      totalRot += r
    }

    // Step 2: read the file's data block
    step += 1
    const dist = Math.abs(dataTrack - head)
    const s = media === 'hdd' ? seekMs(dist, PERF_DISK) : 0
    const r = media === 'hdd' ? AVG_ROTATION_MS : 0
    hops.push({
      step,
      file,
      what: 'data',
      fromTrack: head,
      toTrack: dataTrack,
      distance: dist,
      cached: false,
      seekMs: s,
      rotationMs: r,
    })
    head = dataTrack
    diskReads += 1
    totalTracksMoved += dist
    totalSeek += s
    totalRot += r
  })

  return {
    hops,
    diskReads,
    totalTracksMoved,
    totalSeekMs: totalSeek,
    totalRotationMs: totalRot,
    totalOverheadMs: totalSeek + totalRot,
  }
}

/* ==========================================================================
 * Part 2: Block-size trade-off (internal fragmentation vs block count)
 * ========================================================================== */

export const BLOCK_SIZES = [1024, 2048, 4096, 8192] as const
export type BlockSize = (typeof BLOCK_SIZES)[number]

export interface WorkloadPreset {
  id: 'tiny' | 'small' | 'medium' | 'large'
  label: string
  subtitle: string
  count: number
  minBytes: number
  maxBytes: number
  /** Representative single file size drawn in the last-block visualiser. */
  sampleBytes: number
  sampleName: string
}

/**
 * Four deterministic workloads. Sizes are evenly spaced across [minBytes, maxBytes]
 * so last-block fill averages smoothly near 50% without single-size alignment quirks.
 */
export const WORKLOADS: WorkloadPreset[] = [
  {
    id: 'tiny',
    label: 'Tiny config files (~1.5 KiB)',
    subtitle: '1,000 files from 200 B to 2,800 B',
    count: 1000,
    minBytes: 200,
    maxBytes: 2800,
    sampleBytes: 1500,
    sampleName: 'fstab.conf (1,500 B)',
  },
  {
    id: 'small',
    label: 'Small source files (~14 KiB)',
    subtitle: '1,000 files from 10,000 B to 18,000 B',
    count: 1000,
    minBytes: 10_000,
    maxBytes: 18_000,
    sampleBytes: 14_300,
    sampleName: 'parser.c (14,300 B)',
  },
  {
    id: 'medium',
    label: 'Medium documents (~98 KiB)',
    subtitle: '1,000 files from 94,000 B to 102,000 B',
    count: 1000,
    minBytes: 94_000,
    maxBytes: 102_000,
    sampleBytes: 100_300,
    sampleName: 'report.pdf (100,300 B)',
  },
  {
    id: 'large',
    label: 'Large media files (~10 MiB)',
    subtitle: '20 files around 10 MiB (±4 KiB)',
    count: 20,
    minBytes: 10 * 1024 * 1024 - 4096,
    maxBytes: 10 * 1024 * 1024 + 4096,
    sampleBytes: 10 * 1024 * 1024 + 2000,
    sampleName: 'clip.mp4 (10 MiB + 2,000 B)',
  },
]

/** The block size and workload the explorer starts at, from its catalog parameters. */
export function blockTradeoffStart(params: Readonly<Record<string, string>>): {
  blockSize: BlockSize
  workloadId: WorkloadPreset['id']
} {
  const blockSize = BLOCK_SIZES.find((b) => String(b) === params.blockSize) ?? 4096
  const workload = WORKLOADS.find((w) => w.id === params.workload)
  return { blockSize, workloadId: workload?.id ?? 'small' }
}

export interface BlockTradeoffStats {
  actualBytes: number
  allocatedBytes: number
  wastedBytes: number
  /** Wasted share of allocated space, in percent (0..100). */
  wastePct: number
  totalBlocks: number
  sampleBlocks: number
  sampleLastUsed: number
  sampleLastWasted: number
}

export function computeBlockTradeoff(w: WorkloadPreset, blockSize: BlockSize): BlockTradeoffStats {
  let actual = 0
  let allocated = 0
  let totalBlocks = 0

  for (let i = 0; i < w.count; i++) {
    const frac = w.count > 1 ? i / (w.count - 1) : 0.5
    const size = Math.round(w.minBytes + frac * (w.maxBytes - w.minBytes))
    const blocks = Math.ceil(size / blockSize)
    actual += size
    allocated += blocks * blockSize
    totalBlocks += blocks
  }

  const wasted = allocated - actual
  const wastePct = allocated > 0 ? (wasted / allocated) * 100 : 0

  const sampleBlocks = Math.ceil(w.sampleBytes / blockSize)
  const rem = w.sampleBytes % blockSize
  const sampleLastUsed = rem === 0 ? blockSize : rem
  const sampleLastWasted = blockSize - sampleLastUsed

  return {
    actualBytes: actual,
    allocatedBytes: allocated,
    wastedBytes: wasted,
    wastePct,
    totalBlocks,
    sampleBlocks,
    sampleLastUsed,
    sampleLastWasted,
  }
}

export function fmtSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${bytes.toLocaleString()} B`
}

export function fmtPct(pct: number): string {
  if (pct > 0 && pct < 0.01) return '< 0.01%'
  if (pct < 0.1 && pct > 0) return `${pct.toFixed(2)}%`
  return `${pct.toFixed(1)}%`
}
