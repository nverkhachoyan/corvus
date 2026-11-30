/**
 * Cost model for reading N blocks from a hard disk, either scattered over the
 * disk (every block pays its own seek and rotational delay) or laid out
 * contiguously (one seek and one rotational delay, then the blocks stream
 * past the head). Used by SeqVsRandom.tsx; no DOM code here.
 *
 * Drive figures are OSTEP's example drives (Arpaci-Dusseau, "Hard Disk
 * Drives", Fig. 37.5): Seagate Barracuda and Cheetah 15K.5. The formula is
 * OSTEP's eq. 37.1, T = T_seek + T_rotation + T_transfer, with the average
 * seek as rated by the maker and an average rotational delay of half a turn.
 *
 * Simplifications, stated in the component too:
 *  - a contiguous run ignores the short head and track switches it crosses
 *    roughly every 0.9 MB (track skew hides most of their cost);
 *  - scattered blocks are independent random requests (no reordering).
 */

export interface Drive {
  id: 'barracuda' | 'cheetah'
  name: string
  rpm: number
  /** Maker's average seek (ms). */
  avgSeekMs: number
  /** Maximum sustained transfer rate (MB/s, 1 MB = 10^6 bytes). */
  maxMBps: number
}

export const DRIVES: Drive[] = [
  { id: 'barracuda', name: 'Barracuda', rpm: 7200, avgSeekMs: 9, maxMBps: 105 },
  { id: 'cheetah', name: 'Cheetah 15K.5', rpm: 15000, avgSeekMs: 4, maxMBps: 125 },
]

export const BLOCK_BYTES = 4096

/** Spindle speeds offered for the "what if" control. */
export const RPM_CHOICES = [5400, 7200, 10000, 15000] as const

/** Average rotational delay: half a revolution. */
export const avgRotationMs = (rpm: number) => 60000 / rpm / 2

/**
 * Transfer rate at another spindle speed. Each track holds the same bytes
 * whatever the speed, so the rate scales with revolutions per second.
 */
export const rateAt = (d: Drive, rpm: number) => (d.maxMBps * rpm) / d.rpm

/** Time for `bytes` to pass under the head at `mbps`. */
export const transferMsFor = (bytes: number, mbps: number) => (bytes / (mbps * 1e6)) * 1000

export interface Cost {
  seek: number
  rotation: number
  transfer: number
  total: number
  /** Throughput in MB/s (10^6 bytes per second). */
  mbps: number
}

function cost(seek: number, rotation: number, transfer: number, bytes: number): Cost {
  const total = seek + rotation + transfer
  return { seek, rotation, transfer, total, mbps: total > 0 ? bytes / 1e6 / (total / 1000) : 0 }
}

/** Every block is a separate random request. */
export function scattered(n: number, d: Drive, rpm = d.rpm): Cost {
  const x = transferMsFor(BLOCK_BYTES, rateAt(d, rpm))
  return cost(n * d.avgSeekMs, n * avgRotationMs(rpm), n * x, n * BLOCK_BYTES)
}

/** One positioning, then all n blocks stream past the head. */
export function contiguous(n: number, d: Drive, rpm = d.rpm): Cost {
  const x = transferMsFor(n * BLOCK_BYTES, rateAt(d, rpm))
  return cost(d.avgSeekMs, avgRotationMs(rpm), x, n * BLOCK_BYTES)
}

export function fmtTime(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10000 ? 1 : 2)} s`
  if (ms >= 10) return `${ms.toFixed(1)} ms`
  if (ms >= 0.1) return `${ms.toFixed(2)} ms`
  return `${(ms * 1000).toFixed(0)} µs`
}

export function fmtRate(mbps: number): string {
  return mbps >= 10 ? `${mbps.toFixed(1)} MB/s` : `${mbps.toFixed(2)} MB/s`
}
