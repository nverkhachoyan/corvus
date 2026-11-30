/**
 * Pure geometry and timing model for the toy hard disk used by the Chapter 6
 * explorers. No three.js or DOM code here, so the numbers can be checked in
 * isolation and shared by the 2D and 3D views.
 *
 * Conventions
 *  - Track 0 is the OUTERMOST track (as on real drives); track numbers grow inward.
 *  - Angles are radians in the platter's own frame, measured from its index mark.
 *  - Sector k on a track spans angles [k·Δ, (k+1)·Δ), Δ = 2π / sectorsOnTrack.
 *  - Surface s belongs to platter ⌊s/2⌋; even s is the top side, odd s the bottom.
 */

export interface DiskConfig {
  platters: number
  tracks: number
  /** Sectors per track (for zoned disks: on the innermost zone). */
  sectors: number
  /** Zoned recording: outer zones hold more sectors than inner ones. */
  zoned: boolean
  /** Sectors grouped into one physical block (1, 2 or 4). */
  sectorsPerBlock: number
  rpm: number
}

export interface Selection {
  surface: number
  track: number
  sector: number
}

export const SECTOR_BYTES = 512

/** Scene units. The platter is 2 units in radius. */
export const GEOM = {
  outerR: 2.0,
  hubR: 0.5,
  dataInner: 0.62,
  dataOuter: 1.92,
  parkR: 2.28,
} as const

/** Mechanical model, loosely based on a 7200 RPM desktop drive. */
export const MECH = {
  /** Time to settle on a track after any movement (ms). */
  settleMs: 0.8,
  /** Full-stroke seek, outermost to innermost track (ms). */
  fullStrokeMs: 16,
} as const

export const ZONES = 3

export function trackBounds(track: number, cfg: DiskConfig): [number, number] {
  const w = (GEOM.dataOuter - GEOM.dataInner) / cfg.tracks
  const outer = GEOM.dataOuter - track * w
  return [outer - w, outer]
}

export const trackMid = (track: number, cfg: DiskConfig) => {
  const [a, b] = trackBounds(track, cfg)
  return (a + b) / 2
}

export function zoneOf(track: number, cfg: DiskConfig): number {
  return Math.min(ZONES - 1, Math.floor((track * ZONES) / cfg.tracks))
}

/**
 * Sectors on a given track. With zoned recording, each zone keeps roughly the
 * same linear bit density, so outer zones fit proportionally more sectors.
 * Counts are kept a multiple of 4 so blocks of 1, 2 or 4 sectors always fit.
 */
export function sectorsOnTrack(track: number, cfg: DiskConfig): number {
  if (!cfg.zoned) return cfg.sectors
  const zone = zoneOf(track, cfg)
  // Innermost radius of this zone vs innermost radius of the disk.
  const lastTrackInZone = Math.min(cfg.tracks - 1, Math.ceil(((zone + 1) * cfg.tracks) / ZONES) - 1)
  const ratio = trackBounds(lastTrackInZone, cfg)[0] / GEOM.dataInner
  return Math.max(4, Math.floor((cfg.sectors * ratio) / 4) * 4)
}

export function trackAtRadius(r: number, cfg: DiskConfig): number | null {
  if (r < GEOM.dataInner || r > GEOM.dataOuter) return null
  const w = (GEOM.dataOuter - GEOM.dataInner) / cfg.tracks
  return Math.min(cfg.tracks - 1, Math.floor((GEOM.dataOuter - r) / w))
}

export function sectorAtAngle(angle: number, track: number, cfg: DiskConfig) {
  const n = sectorsOnTrack(track, cfg)
  const a = ((angle % TAU) + TAU) % TAU
  return Math.min(n - 1, Math.floor((a / TAU) * n))
}

export const TAU = Math.PI * 2

export const surfaces = (cfg: DiskConfig) => cfg.platters * 2

export const periodMs = (rpm: number) => 60000 / rpm

/**
 * Seek time for moving the heads across `distance` tracks. A common
 * first-order model: a fixed settle time plus a term that grows with the
 * square root of the distance (the arm accelerates, then decelerates).
 * Distance is expressed as a fraction of the full stroke so that the toy
 * disk's handful of tracks behaves like a real drive's hundreds of thousands.
 */
export function seekMs(distance: number, cfg: DiskConfig): number {
  if (distance === 0) return 0
  const frac = distance / Math.max(1, cfg.tracks - 1)
  return MECH.settleMs + (MECH.fullStrokeMs - MECH.settleMs) * Math.sqrt(frac)
}

/** Time for `count` sectors on `track` to pass under the head. */
export function transferMs(track: number, count: number, cfg: DiskConfig) {
  return (count / sectorsOnTrack(track, cfg)) * periodMs(cfg.rpm)
}

export function capacityBytes(cfg: DiskConfig): number {
  let perSurface = 0
  for (let t = 0; t < cfg.tracks; t++) perSurface += sectorsOnTrack(t, cfg)
  return perSurface * surfaces(cfg) * SECTOR_BYTES
}

export function blockOf(sel: Selection, cfg: DiskConfig) {
  const block = Math.floor(sel.sector / cfg.sectorsPerBlock)
  const first = block * cfg.sectorsPerBlock
  return { block, first, last: first + cfg.sectorsPerBlock - 1 }
}

/**
 * Expected time per random single-block request, averaged over every pair of
 * (start track, target track), with an average rotational delay of half a
 * revolution. Used for the "where does the time go?" breakdown.
 */
export function averageAccess(cfg: DiskConfig) {
  let seek = 0
  let xfer = 0
  const n = cfg.tracks
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) seek += seekMs(Math.abs(a - b), cfg)
  for (let t = 0; t < n; t++) xfer += transferMs(t, cfg.sectorsPerBlock, cfg)
  return {
    seek: seek / (n * n),
    rotation: periodMs(cfg.rpm) / 2,
    transfer: xfer / n,
  }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n % 1024 ? 1 : 0)} KiB`
  return `${(n / 1024 / 1024).toFixed(2)} MiB`
}

export const fmtMs = (ms: number) =>
  ms < 0.1 ? `${(ms * 1000).toFixed(0)} µs` : `${ms.toFixed(2)} ms`

/**
 * Average seek time for random requests whose current and target tracks are
 * both uniformly distributed over tracks first..last (inclusive), using the
 * same seekMs() model as averageAccess(). Over the whole disk
 * (0..cfg.tracks-1) it equals averageAccess(cfg).seek. Used by the Chapter 6
 * partition planner to compare a partition with the whole disk.
 */
export function averageSeekMs(first: number, last: number, cfg: DiskConfig): number {
  const n = last - first + 1
  if (n <= 1) return 0
  // Pairs at distance d occur 2·(n − d) times among the n² ordered pairs.
  let sum = 0
  for (let d = 1; d < n; d++) sum += 2 * (n - d) * seekMs(d, cfg)
  return sum / (n * n)
}

/**
 * Sectors on one track of a real drive, for the "real-size track" transfer
 * figures in the 3D explorer. Derived from OSTEP's Barracuda example (Fig.
 * 37.5): a 105 MB/s drive at 7200 RPM passes 105e6 B/s × 8.33 ms ≈ 875 000 B,
 * about 1700 sectors of 512 B, under the head in one revolution. The number of
 * sectors on a track does not depend on the spindle speed.
 */
export const REAL_SECTORS_PER_TRACK = 1700

/** Time for `count` sectors to pass under the head on a real-size track. */
export function realTrackTransferMs(count: number, rpm: number): number {
  return (count / REAL_SECTORS_PER_TRACK) * periodMs(rpm)
}
