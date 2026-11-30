/**
 * What statx() returned on this machine on 2026-11-24 (Linux 7.3.4, glibc
 * 2.44) for three paths. Bit values are the kernel uapi constants. The
 * patterns are a measurement, not a rule other filesystems must follow:
 * statx(2) allows the kernel to add fields and to skip fields.
 *
 * Probe (request mask → stx_mask), AT_SYMLINK_NOFOLLOW:
 *   /usr/bin/ls   0, SIZE, BTIME, MODE, UID → 0x9f3f
 *                 MTIME, CTIME, MTIME|CTIME, BASIC, ALL → 0x9fff
 *   /proc/uptime  every mask tried, including BTIME and DIOALIGN → 0x17ff
 *   /dev/null     masks without BTIME → 0x17ff; masks with BTIME → 0x1fff
 */

export const STATX_TYPE = 0x0001
export const STATX_MODE = 0x0002
export const STATX_NLINK = 0x0004
export const STATX_UID = 0x0008
export const STATX_GID = 0x0010
export const STATX_ATIME = 0x0020
export const STATX_MTIME = 0x0040
export const STATX_CTIME = 0x0080
export const STATX_INO = 0x0100
export const STATX_SIZE = 0x0200
export const STATX_BLOCKS = 0x0400
export const STATX_BASIC_STATS = 0x07ff
export const STATX_BTIME = 0x0800
export const STATX_MNT_ID = 0x1000
export const STATX_SUBVOL = 0x8000
/** STATX_BASIC_STATS | STATX_BTIME, which is also the frozen value of STATX_ALL. */
export const BOOK_MASK = STATX_BASIC_STATS | STATX_BTIME

export interface MaskBit {
  id: string
  bit: number
  /** Member the bit refers to, as statx(2) describes it. */
  field: string
  /** Listed in the book's mask table (pp. 282–283). */
  book: boolean
}

export const BOOK_BITS: MaskBit[] = [
  { id: 'TYPE', bit: STATX_TYPE, field: 'file type in stx_mode', book: true },
  { id: 'MODE', bit: STATX_MODE, field: 'permission bits in stx_mode', book: true },
  { id: 'NLINK', bit: STATX_NLINK, field: 'stx_nlink', book: true },
  { id: 'UID', bit: STATX_UID, field: 'stx_uid', book: true },
  { id: 'GID', bit: STATX_GID, field: 'stx_gid', book: true },
  { id: 'ATIME', bit: STATX_ATIME, field: 'stx_atime', book: true },
  { id: 'MTIME', bit: STATX_MTIME, field: 'stx_mtime', book: true },
  { id: 'CTIME', bit: STATX_CTIME, field: 'stx_ctime', book: true },
  { id: 'INO', bit: STATX_INO, field: 'stx_ino', book: true },
  { id: 'SIZE', bit: STATX_SIZE, field: 'stx_size', book: true },
  { id: 'BLOCKS', bit: STATX_BLOCKS, field: 'stx_blocks', book: true },
  { id: 'BTIME', bit: STATX_BTIME, field: 'stx_btime', book: true },
]

export const EXTRA_BITS: MaskBit[] = [
  { id: 'MNT_ID', bit: STATX_MNT_ID, field: 'stx_mnt_id', book: false },
  { id: 'SUBVOL', bit: STATX_SUBVOL, field: 'stx_subvol', book: false },
]

export type ProfileId = 'ls' | 'uptime' | 'null'

export interface Profile {
  id: ProfileId
  path: string
  fs: string
  kind: string
  /** stx_blksize. Filled with no request bit. */
  blksize: number
  /** stx_size when the SIZE bit is set in the result. */
  size: number
  /** stx_blocks (512-byte units) when the BLOCKS bit is set. */
  blocks: number
  /**
   * Bits set even when the request mask is 0.
   * 0x9f3f = (BASIC|BTIME) without MTIME|CTIME, plus MNT_ID and SUBVOL.
   * 0x17ff = BASIC plus MNT_ID.
   */
  base: number
  /** If the request overlaps `when`, set `add` as well. */
  boosts: { when: number; add: number }[]
  /** One sentence the caption can show. Measured, not a general rule. */
  measured: string
}

export const PROFILES: Profile[] = [
  {
    id: 'ls',
    path: '/usr/bin/ls',
    fs: 'btrfs',
    kind: 'regular file',
    blksize: 4096,
    size: 153448,
    blocks: 304,
    base: 0x9f3f,
    boosts: [{ when: STATX_MTIME | STATX_CTIME, add: STATX_MTIME | STATX_CTIME }],
    measured:
      'On this btrfs file, birth came back even when it was not requested. Modify and Change came back only when at least one of them was requested, and then both did.',
  },
  {
    id: 'uptime',
    path: '/proc/uptime',
    fs: 'proc',
    kind: 'regular file',
    blksize: 1024,
    size: 0,
    blocks: 0,
    base: 0x17ff,
    boosts: [],
    measured:
      'On this proc file, birth stayed clear in every mask that was tried, including a request for birth alone. The seconds field in the buffer was 0.',
  },
  {
    id: 'null',
    path: '/dev/null',
    fs: 'devtmpfs',
    kind: 'character special file',
    blksize: 4096,
    size: 0,
    blocks: 0,
    base: 0x17ff,
    boosts: [{ when: STATX_BTIME, add: STATX_BTIME }],
    measured:
      'On this devtmpfs file, birth came back when it was requested and stayed clear when it was not.',
  },
]

export const PRESETS: { id: string; label: string; mask: number }[] = [
  { id: 'book', label: 'Book default', mask: BOOK_MASK },
  { id: 'size', label: 'Size only', mask: STATX_SIZE },
  { id: 'birth', label: 'Birth only', mask: STATX_BTIME },
  { id: 'none', label: 'Nothing', mask: 0 },
]

export type RowStatus = 'both' | 'missing' | 'extra' | 'absent'

export interface MaskRow {
  id: string
  field: string
  book: boolean
  requested: boolean
  returned: boolean
  status: RowStatus
}

export function returnedMask(profile: Profile, request: number): number {
  let mask = profile.base
  for (const boost of profile.boosts) {
    if (request & boost.when) mask |= boost.add
  }
  return mask >>> 0
}

export function maskRows(profile: Profile, request: number): MaskRow[] {
  const got = returnedMask(profile, request)
  const rows: MaskRow[] = []
  for (const bit of [...BOOK_BITS, ...EXTRA_BITS]) {
    const requested = bit.book && (request & bit.bit) !== 0
    const returned = (got & bit.bit) !== 0
    if (!bit.book && !returned) continue
    let status: RowStatus
    if (requested && returned) status = 'both'
    else if (requested && !returned) status = 'missing'
    else if (!requested && returned) status = 'extra'
    else status = 'absent'
    rows.push({ id: bit.id, field: bit.field, book: bit.book, requested, returned, status })
  }
  return rows
}

export function hex4(n: number): string {
  return `0x${(n >>> 0).toString(16)}`
}

export function statusLabel(status: RowStatus): string {
  switch (status) {
    case 'both':
      return 'Requested and returned'
    case 'missing':
      return 'Requested, not returned'
    case 'extra':
      return 'Returned, not requested'
    case 'absent':
      return 'Not requested, not returned'
  }
}

/** Throws if the model drifts from the probe table at the top of this file. */
