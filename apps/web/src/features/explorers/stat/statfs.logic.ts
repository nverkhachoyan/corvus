/**
 * One paired run of statfs()/statvfs() and `df -B1` on 2026-11-24.
 * Block counts are in f_frsize units. On this snapshot f_frsize and
 * f_bsize are both 4096, so the products match either multiplier:
 *   249372928 * 4096 = 1021431513088
 *   used blocks 6848064 * 4096 = 28049670144
 *   241979940 * 4096 = 991149834240
 * Free counts move as the machine runs. These are that snapshot, not a
 * live reading. Magic numbers are f_type from the same calls, and they
 * match the names in statfs(2).
 */

export interface Mount {
  id: 'root' | 'dev' | 'proc'
  path: string
  /** What `stat -f` printed in the Type field. */
  typeName: string
  /** statfs f_type. */
  magic: number
  /** How statfs(2) writes the constant. Same number as `magic`. */
  magicText: string
  /** Name in statfs(2). */
  magicMacro: string
  bsize: number
  frsize: number
  blocks: number
  bfree: number
  bavail: number
  files: number
  ffree: number
  namemax: number
  /** Use% text df printed for this mount on that run. Null when df prints a dash. */
  dfUse: string | null
  /** Size text `df -h` printed. Only the filesystem size is stable; used/avail are not. */
  dfHSize: string | null
}

export const MOUNTS: Mount[] = [
  {
    id: 'root',
    path: '/',
    typeName: 'btrfs',
    magic: 0x9123683e,
    magicText: '0x9123683e',
    magicMacro: 'BTRFS_SUPER_MAGIC',
    bsize: 4096,
    frsize: 4096,
    blocks: 249372928,
    bfree: 242524864,
    bavail: 241979940,
    files: 0,
    ffree: 0,
    namemax: 255,
    dfUse: '3%',
    dfHSize: '952G',
  },
  {
    id: 'dev',
    path: '/dev',
    typeName: 'tmpfs',
    magic: 0x01021994,
    magicText: '0x01021994',
    magicMacro: 'TMPFS_MAGIC',
    bsize: 4096,
    frsize: 4096,
    blocks: 1024,
    bfree: 1024,
    bavail: 1024,
    files: 7114917,
    ffree: 7113958,
    namemax: 255,
    dfUse: '0%',
    dfHSize: '4.0M',
  },
  {
    id: 'proc',
    path: '/proc',
    typeName: 'proc',
    magic: 0x9fa0,
    magicText: '0x9fa0',
    magicMacro: 'PROC_SUPER_MAGIC',
    bsize: 4096,
    frsize: 4096,
    blocks: 0,
    bfree: 0,
    bavail: 0,
    files: 0,
    ffree: 0,
    namemax: 255,
    dfUse: null,
    dfHSize: null,
  },
]

export interface Usage {
  usedBlocks: number
  reservedBlocks: number
  /** used + available. Zero when a percentage is undefined. */
  denomBlocks: number
  /** One-decimal percentage, or null when denomBlocks is 0. */
  pct1: string | null
  totalBytes: number
  usedBytes: number
  availBytes: number
  reservedBytes: number
}

export function usageOf(mount: Mount): Usage {
  const usedBlocks = mount.blocks - mount.bfree
  const reservedBlocks = mount.bfree - mount.bavail
  const denomBlocks = usedBlocks + mount.bavail
  const pct1 = denomBlocks === 0 ? null : ((usedBlocks / denomBlocks) * 100).toFixed(1)
  return {
    usedBlocks,
    reservedBlocks,
    denomBlocks,
    pct1,
    totalBytes: mount.blocks * mount.frsize,
    usedBytes: usedBlocks * mount.frsize,
    availBytes: mount.bavail * mount.frsize,
    reservedBytes: reservedBlocks * mount.frsize,
  }
}

/** GiB to one decimal, or MiB to one decimal below 1 GiB. */
export function humanBytes(bytes: number): string {
  const gib = bytes / 1024 ** 3
  if (gib >= 1) return `${gib.toFixed(1)} GiB`
  const mib = bytes / 1024 ** 2
  if (mib >= 1) return `${mib.toFixed(1)} MiB`
  return `${bytes.toLocaleString('en-US')} B`
}

export function hexMagic(n: number): string {
  return `0x${n.toString(16)}`
}

/**
 * The book's fsidtest numbers (p. 305). statvfs printed the unsigned long
 * one way; printing the low 32 bits and then the high 32 bits matches
 * `stat -f`.
 */
export const BOOK_FSID = {
  raw: '7798a2a57e58ac74',
  low: '7e58ac74',
  high: '7798a2a5',
  printed: '7e58ac747798a2a5',
}

export const STEPS = [
  { id: 'lines', title: 'Which call' },
  { id: 'vfs', title: 'statvfs' },
  { id: 'fs', title: 'statfs for the type' },
  { id: 'magic', title: 'Magic to a name' },
  { id: 'df', title: 'What df reads' },
] as const

export type StepId = (typeof STEPS)[number]['id']

export type LineSource = 'argv' | 'statvfs' | 'statfs'

export interface OutLine {
  label: string
  value: string
  source: LineSource
}

export function outLines(mount: Mount): OutLine[] {
  const u = usageOf(mount)
  return [
    { label: 'File', value: mount.path, source: 'argv' },
    { label: 'Namelen', value: String(mount.namemax), source: 'statvfs' },
    { label: 'Type', value: mount.typeName, source: 'statfs' },
    { label: 'Block size', value: mount.bsize.toLocaleString('en-US'), source: 'statvfs' },
    {
      label: 'Fundamental block size',
      value: mount.frsize.toLocaleString('en-US'),
      source: 'statvfs',
    },
    { label: 'Blocks total', value: mount.blocks.toLocaleString('en-US'), source: 'statvfs' },
    { label: 'Blocks free', value: mount.bfree.toLocaleString('en-US'), source: 'statvfs' },
    { label: 'Blocks available', value: mount.bavail.toLocaleString('en-US'), source: 'statvfs' },
    { label: 'Inodes total', value: mount.files.toLocaleString('en-US'), source: 'statvfs' },
    { label: 'Inodes free', value: mount.ffree.toLocaleString('en-US'), source: 'statvfs' },
    {
      label: 'Bytes available',
      value: `${u.availBytes.toLocaleString('en-US')} (${humanBytes(u.availBytes)})`,
      source: 'statvfs',
    },
  ]
}
