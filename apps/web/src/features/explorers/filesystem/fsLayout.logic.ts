/**
 * Pure models for Section 6.4 (Filesystem Structure):
 *  1. Toy 10-group ext2/ext4 partition layout (classic rev-0 vs sparse_super),
 *     plus real ext2/ext4 defaults cited from Dave Poirier's ext2 doc and the
 *     Linux kernel ext4 documentation.
 *  2. Toy 1 KiB-block inode pointer tree (15 pointers: 12 direct, 1 single,
 *     1 double, 1 triple) across four fixed preset files, plus an ext4 extent
 *     comparison for the same 60-byte i_block field.
 *
 * Tutoring constraints (Chapter 6 exercises, pp. 309-310):
 *  - No arbitrary file-size or block-size indirect-block calculator (Ex. 1-2).
 *  - No general 2^B block-group capacity formula or calculator (Ex. 3).
 */

export type LayoutMode = 'book' | 'sparse'

export type GroupPartId =
  | 'boot'
  | 'superblock'
  | 'gdt'
  | 'block-bitmap'
  | 'inode-bitmap'
  | 'inode-table'
  | 'data-blocks'

export interface GroupPartInfo {
  id: GroupPartId
  short: string
  label: string
  sizeNote: string
  role: string
  realDetails: string
  /** CSS colour token suffix used by fs-layout.css */
  tone: 'boot' | 'sb' | 'gdt' | 'bmap' | 'imap' | 'itable' | 'data'
}

export const TOY_GROUP_COUNT = 10

/**
 * Under ext2/3/4 sparse_super, backup copies of the superblock and group
 * descriptor table live only in group 0 and groups whose index is a power of
 * 3, 5 or 7 (0, 1, 3, 5, 7, 9, 25, 27, 49, ...).
 */
function isPowerOf(n: number, base: number): boolean {
  if (n < 1) return false
  let v = 1
  while (v < n) v *= base
  return v === n
}

export function hasSuperblockCopy(group: number, mode: LayoutMode): boolean {
  if (mode === 'book') return true
  if (group === 0) return true
  return isPowerOf(group, 3) || isPowerOf(group, 5) || isPowerOf(group, 7)
}

/** First backup group after group 0 for a given layout mode. */
export function firstBackupGroup(mode: LayoutMode): number {
  for (let g = 1; g < TOY_GROUP_COUNT; g++) {
    if (hasSuperblockCopy(g, mode)) return g
  }
  return 1
}

/** Count how many groups carry a superblock + GDT copy in our 10-group toy partition. */
export function superblockCopyCount(mode: LayoutMode): number {
  let n = 0
  for (let g = 0; g < TOY_GROUP_COUNT; g++) {
    if (hasSuperblockCopy(g, mode)) n++
  }
  return n
}

/**
 * Parts present inside one block group of the toy partition, in on-disk order.
 * Note: real ext4 with flex_bg can pack bitmaps and inode tables for several
 * groups together in the first group of a flex group; the standard per-group
 * layout is shown here.
 */
export function partsForGroup(group: number, mode: LayoutMode): GroupPartInfo[] {
  const parts: GroupPartInfo[] = []
  const hasSb = hasSuperblockCopy(group, mode)

  if (group === 0) {
    parts.push({
      id: 'boot',
      short: 'Boot',
      label: 'Boot-sector padding (1,024 bytes)',
      sizeNote: '1,024 B before the superblock',
      role: 'Reserved space at the start of the partition so a legacy x86 bootloader can sit ahead of the filesystem.',
      realDetails:
        'In real ext2/3/4, the primary superblock always starts at byte offset 1,024: block 1 with 1 KiB blocks, or inside block 0 with 4 KiB blocks. On UEFI/GPT systems the firmware boots from the EFI System Partition instead.',
      tone: 'boot',
    })
  }

  if (hasSb) {
    parts.push({
      id: 'superblock',
      short: group === 0 ? 'SB' : 'SB*',
      label: group === 0 ? 'Primary Superblock' : `Backup Superblock (Group ${group})`,
      sizeNote: group === 0 ? '1,024 B (at byte 1,024)' : '1,024 B backup copy',
      role:
        group === 0
          ? 'Global filesystem metadata the kernel reads at mount time: block size, total blocks and inodes, counts per group, mount state, timestamps and feature flags.'
          : "Redundant copy of the superblock. The kernel uses Group 0's copy normally; recovery tools (e2fsck, mount -o sb=…) fall back to a backup copy if Group 0 is damaged.",
      realDetails:
        'Signature s_magic = 0xEF53 (shared by ext2, ext3 and ext4). At 4 KiB blocks the primary superblock shares block 0 with the 1,024 B boot padding; key fields include s_blocks_count, s_inodes_count, s_log_block_size, s_blocks_per_group, s_inodes_per_group and s_inode_size.',
      tone: 'sb',
    })

    parts.push({
      id: 'gdt',
      short: group === 0 ? 'GDT' : 'GDT*',
      label:
        group === 0
          ? 'Group Descriptor Table (all 10 groups)'
          : `Backup Group Descriptor Table (Group ${group})`,
      sizeNote: '1+ blocks (1 entry per group)',
      role: "One descriptor per block group in the entire partition, giving the starting block numbers of that group's bitmaps and inode table plus its free-block, free-inode and directory counts.",
      realDetails:
        '32 bytes per entry in ext2/ext3 and 32-bit ext4 (bg_block_bitmap, bg_inode_bitmap, bg_inode_table, bg_free_blocks_count, bg_free_inodes_count, bg_used_dirs_count); 64 bytes per entry in 64-bit ext4.',
      tone: 'gdt',
    })
  }

  parts.push({
    id: 'block-bitmap',
    short: 'B-map',
    label: 'Data Block Bitmap',
    sizeNote: '1 block (1 bit per block in group)',
    role: 'Tracks which blocks in this group are allocated (1) and which are free (0). Looking for free space scans bits instead of chasing a linked list across the disk.',
    realDetails:
      "Limited to a single block per group. At ext4's default 4 KiB block size, one bitmap block holds 32,768 bits, so a default block group spans 32,768 blocks (128 MiB).",
    tone: 'bmap',
  })

  parts.push({
    id: 'inode-bitmap',
    short: 'I-map',
    label: 'Inode Bitmap',
    sizeNote: '1 block (1 bit per inode slot)',
    role: "Tracks which entries in this group's inode table are in use (1) and which are free (0). When creating a file, the kernel claims a 0 bit here.",
    realDetails:
      "Inode numbering starts at 1 (there is no inode 0). Bit 0 of Group 0's inode bitmap represents inode #1; reserved inodes (such as #2 for the root directory '/') are marked in use at format time.",
    tone: 'imap',
  })

  parts.push({
    id: 'inode-table',
    short: 'Inodes',
    label: 'Inode Table',
    sizeNote: 'Many blocks (fixed-size records)',
    role: "A contiguous array of inode records for files placed in this group. Each inode stores a file's metadata and block pointers (or extents) — never its filename.",
    realDetails:
      '128 bytes per inode in ext2/ext3 (32 inodes per 4 KiB block). Ext4 defaults to 256-byte inode records (16 per 4 KiB block), leaving room past byte 128 (i_extra_isize) for nanosecond timestamps past 2038, creation time (i_crtime) and inline extended attributes.',
    tone: 'itable',
  })

  parts.push({
    id: 'data-blocks',
    short: 'Data Blocks',
    label: 'Data Block Area',
    sizeNote: 'Bulk of the group',
    role: "Stores file contents, directory entries, indirect pointer blocks (or extent tree blocks) and extended attributes. The allocator tries to place a file's data blocks in the same group as its inode.",
    realDetails:
      "Keeping a file's data blocks in the same block group as its inode keeps HDD arm seeks short; very large files spill into other block groups so one file does not crowd out unrelated files.",
    tone: 'data',
  })

  return parts
}

export interface ToyBit {
  index: number
  label: string
  used: boolean
  note: string
}

/**
 * Tiny 16-bit illustrative slice of a block or inode bitmap for the selected
 * group so the reader can see how 1/0 bits map directly to blocks or inodes.
 */
export function toyBitmapSlice(
  group: number,
  kind: 'block-bitmap' | 'inode-bitmap',
  mode: LayoutMode,
): ToyBit[] {
  if (kind === 'block-bitmap') {
    const hasSb = hasSuperblockCopy(group, mode)
    const metaCount = hasSb ? 6 : 4 // SB+GDT+Bmap+Imap+2 itable vs Bmap+Imap+2 itable
    const usedData = new Set(
      group % 2 === 0
        ? [metaCount, metaCount + 1, metaCount + 2, metaCount + 5]
        : [metaCount, metaCount + 3],
    )
    return Array.from({ length: 16 }, (_, i) => {
      if (i < metaCount) {
        return { index: i, label: `B${i}`, used: true, note: 'Group metadata block' }
      }
      const used = usedData.has(i)
      return {
        index: i,
        label: `B${i}`,
        used,
        note: used ? 'Allocated to a file in this group' : 'Free data block',
      }
    })
  }

  // Inode bitmap (1-based inode numbering; toy group holds 16 inodes per group)
  const base = group * 16 + 1
  return Array.from({ length: 16 }, (_, i) => {
    const ino = base + i
    if (group === 0) {
      if (ino === 2)
        return { index: i, label: `#${ino}`, used: true, note: 'Reserved: root directory (/)' }
      if (ino === 8)
        return { index: i, label: `#${ino}`, used: true, note: 'Reserved: ext3/ext4 journal inode' }
      if (ino <= 10)
        return { index: i, label: `#${ino}`, used: true, note: 'Reserved system inode (1–10)' }
      if (ino === 11)
        return {
          index: i,
          label: `#${ino}`,
          used: true,
          note: 'First non-reserved inode (often lost+found)',
        }
      const used = ino === 12 || ino === 13
      return {
        index: i,
        label: `#${ino}`,
        used,
        note: used ? 'Allocated file inode' : 'Free inode slot',
      }
    }
    const used = i === 0 || i === 1 || (group % 2 === 0 && i === 4)
    return {
      index: i,
      label: `#${ino}`,
      used,
      note: used ? 'Allocated file inode' : 'Free inode slot',
    }
  })
}

/* ==========================================================================
 * Part 2: The inode's 15-pointer block map, at a chosen block and pointer size
 * ========================================================================== */

export const INODE_BLOCK_SIZES = [1024, 2048, 4096] as const
export const POINTER_SIZES = [4, 8] as const
export type InodeBlockSize = (typeof INODE_BLOCK_SIZES)[number]
export type PointerSize = (typeof POINTER_SIZES)[number]

export const DIRECT_COUNT = 12 // blocks 0..11

/** A filesystem's block map: how many addresses an indirect block holds and where tiers end. */
export interface InodeGeometry {
  blockBytes: InodeBlockSize
  ptrBytes: PointerSize
  /** Addresses per indirect block. */
  perBlock: number
  /** First logical block past each tier. */
  singleLimit: number
  doubleLimit: number
  tripleLimit: number
}

export function inodeGeometry(blockBytes: InodeBlockSize, ptrBytes: PointerSize): InodeGeometry {
  const p = blockBytes / ptrBytes
  const singleLimit = DIRECT_COUNT + p
  const doubleLimit = singleLimit + p * p
  return {
    blockBytes,
    ptrBytes,
    perBlock: p,
    singleLimit,
    doubleLimit,
    tripleLimit: doubleLimit + p ** 3,
  }
}

/** The toy 1 KiB filesystem with 4-byte addresses the explorer opens on by default. */
export const TOY_GEOMETRY = inodeGeometry(1024, 4)

/** The block and pointer size it starts at, from its catalog parameters. */
export function inodePointersStart(params: Readonly<Record<string, string>>): InodeGeometry {
  const block = INODE_BLOCK_SIZES.find((b) => String(b) === params.blockSize) ?? 1024
  const ptr = POINTER_SIZES.find((b) => String(b) === params.pointerSize) ?? 4
  return inodeGeometry(block, ptr)
}

export type PointerTier = 'direct' | 'single' | 'double' | 'triple'

export interface ToyPresetFile {
  id: 'hello' | 'notes' | 'image' | 'backup'
  name: string
  sizeLabel: string
  blocks: number
  maxTier: PointerTier
  /** Valid sample logical block indices the reader can trace for this file. */
  targets: { block: number; label: string }[]
  /** How many contiguous extents ext4 needs (at most 32,768 blocks each). */
  ext4Extents: number
  ext4Note: string
}

/** `1 KiB`, `4 KiB`. */
export function blockLabel(bytes: number): string {
  return `${bytes / 1024} KiB`
}

/** A size in the largest binary unit that keeps it at or above 1, e.g. `300 KiB`, `4.1 GiB`. */
export function sizeLabel(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const text = Number.isInteger(value) ? String(value) : value.toFixed(1)
  return `${text} ${units[unit]}`
}

const EXTENT_BLOCKS = 32_768
const INLINE_EXTENTS = 4

function ext4Note(blocks: number, replaces: string): { ext4Extents: number; ext4Note: string } {
  const extents = Math.ceil(blocks / EXTENT_BLOCKS)
  if (extents === 1) {
    return {
      ext4Extents: 1,
      ext4Note: `1 extent in inode.i_block (ee_len = ${blocks.toLocaleString()})${replaces}`,
    }
  }
  const last = blocks - (extents - 1) * EXTENT_BLOCKS
  if (extents <= INLINE_EXTENTS) {
    const lens = [...Array(extents - 1).fill('32,768'), last.toLocaleString()].join(' + ')
    return {
      ext4Extents: extents,
      ext4Note: `${extents} contiguous extents (${lens} blocks) — all ${extents} still fit in the 4 inline slots of inode.i_block (0 extra metadata blocks).`,
    }
  }
  return {
    ext4Extents: extents,
    ext4Note: `${extents.toLocaleString()} extents of up to 32,768 blocks — more than the 4 inline slots, so ext4 grows a small extent tree: the inode points to one index block that holds them.`,
  }
}

/**
 * Four fixed files, each reaching one more tier: sized in blocks from the tier limits, so every
 * tier shows at any block size. There is no file size to type in, so the chapter's exercises
 * still have to be worked out by hand.
 */
export function toyFiles(g: InodeGeometry): ToyPresetFile[] {
  const file = (
    id: ToyPresetFile['id'],
    name: string,
    blocks: number,
    maxTier: PointerTier,
    targets: { block: number; label: string }[],
    replaces: string,
  ): ToyPresetFile => ({
    id,
    name,
    sizeLabel: sizeLabel(blocks * g.blockBytes),
    blocks,
    maxTier,
    targets,
    ...ext4Note(blocks, replaces),
  })
  const image = g.singleLimit + 32
  const backup = g.doubleLimit + 5876
  const n = (b: number) => b.toLocaleString()
  return [
    file(
      'hello',
      'hello.c',
      6,
      'direct',
      [
        { block: 0, label: 'Block 0 (first)' },
        { block: 5, label: 'Block 5 (last)' },
      ],
      ' — 0 extra metadata blocks.',
    ),
    file(
      'notes',
      'notes.txt',
      20,
      'single',
      [
        { block: 0, label: 'Block 0 (first)' },
        { block: 11, label: 'Block 11 (last direct)' },
        { block: 12, label: 'Block 12 (first indirect)' },
        { block: 19, label: 'Block 19 (last)' },
      ],
      ' — replaces the single-indirect block.',
    ),
    file(
      'image',
      'image.ppm',
      image,
      'double',
      [
        { block: 0, label: 'Block 0 (first)' },
        { block: 12, label: 'Block 12 (single-indirect)' },
        { block: g.singleLimit, label: `Block ${n(g.singleLimit)} (first double-indirect)` },
        { block: image - 1, label: `Block ${n(image - 1)} (last)` },
      ],
      ' — replaces single- and double-indirect blocks.',
    ),
    file(
      'backup',
      'backup.tar',
      backup,
      'triple',
      [
        { block: 0, label: 'Block 0 (first)' },
        { block: g.singleLimit, label: `Block ${n(g.singleLimit)} (double-indirect)` },
        { block: g.doubleLimit, label: `Block ${n(g.doubleLimit)} (first triple-indirect)` },
        { block: backup - 1, label: `Block ${n(backup - 1)} (last)` },
      ],
      ' — replaces all three indirect trees.',
    ),
  ]
}

export interface TraceHop {
  kind: 'inode' | 'triple' | 'double' | 'single' | 'data'
  title: string
  slotText: string
  detail: string
}

export interface PointerTrace {
  logicalBlock: number
  tier: PointerTier
  inodeSlot: number
  pointerBlockReads: number
  totalBlockReadsAfterInode: number
  hops: TraceHop[]
}

const ORDINALS = ['1st', '2nd', '3rd', '4th']

/** The reads that find one logical block of a file through the inode's pointers. */
export function tracePointerPath(
  logicalBlock: number,
  g: InodeGeometry = TOY_GEOMETRY,
): PointerTrace {
  const P = g.perBlock
  const size = blockLabel(g.blockBytes)
  const inode = (slot: string, detail: string): TraceHop => ({
    kind: 'inode',
    title: 'Inode i_block[]',
    slotText: slot,
    detail,
  })
  const data = (reads: number): TraceHop => ({
    kind: 'data',
    title: `File block #${logicalBlock.toLocaleString()}`,
    slotText: `${size} data block`,
    detail:
      reads === 1
        ? 'Read directly — 0 indirect pointer blocks needed.'
        : `${ORDINALS[reads - 1]} disk read: fetches the file data itself.`,
  })
  const entry = (i: number) => `entry [${i.toLocaleString()}] of ${P.toLocaleString()}`

  if (logicalBlock < DIRECT_COUNT) {
    return {
      logicalBlock,
      tier: 'direct',
      inodeSlot: logicalBlock,
      pointerBlockReads: 0,
      totalBlockReadsAfterInode: 1,
      hops: [
        inode(`i_block[${logicalBlock}]`, 'Direct pointer inside the inode (already in memory).'),
        data(1),
      ],
    }
  }

  if (logicalBlock < g.singleLimit) {
    return {
      logicalBlock,
      tier: 'single',
      inodeSlot: 12,
      pointerBlockReads: 1,
      totalBlockReadsAfterInode: 2,
      hops: [
        inode(
          'i_block[12] (single-indirect)',
          `Points to one ${size} block holding ${P.toLocaleString()} block addresses.`,
        ),
        {
          kind: 'single',
          title: 'Single-indirect block',
          slotText: entry(logicalBlock - DIRECT_COUNT),
          detail: "1st disk read (if not cached): yields the data block's disk address.",
        },
        data(2),
      ],
    }
  }

  if (logicalBlock < g.doubleLimit) {
    const rem = logicalBlock - g.singleLimit
    return {
      logicalBlock,
      tier: 'double',
      inodeSlot: 13,
      pointerBlockReads: 2,
      totalBlockReadsAfterInode: 3,
      hops: [
        inode(
          'i_block[13] (double-indirect)',
          `Points to a ${size} block of ${P.toLocaleString()} addresses of single-indirect blocks.`,
        ),
        {
          kind: 'double',
          title: 'Double-indirect block',
          slotText: entry(Math.floor(rem / P)),
          detail: '1st disk read: finds which single-indirect block covers this range.',
        },
        {
          kind: 'single',
          title: 'Single-indirect block',
          slotText: entry(rem % P),
          detail: "2nd disk read: finds the data block's disk address.",
        },
        data(3),
      ],
    }
  }

  const rem = logicalBlock - g.doubleLimit
  const rem2 = rem % (P * P)
  return {
    logicalBlock,
    tier: 'triple',
    inodeSlot: 14,
    pointerBlockReads: 3,
    totalBlockReadsAfterInode: 4,
    hops: [
      inode(
        'i_block[14] (triple-indirect)',
        `Points to a ${size} block of ${P.toLocaleString()} addresses of double-indirect blocks.`,
      ),
      {
        kind: 'triple',
        title: 'Triple-indirect block',
        slotText: entry(Math.floor(rem / (P * P))),
        detail: '1st disk read: selects the double-indirect block.',
      },
      {
        kind: 'double',
        title: 'Double-indirect block',
        slotText: entry(Math.floor(rem2 / P)),
        detail: '2nd disk read: selects the single-indirect block.',
      },
      {
        kind: 'single',
        title: 'Single-indirect block',
        slotText: entry(rem2 % P),
        detail: "3rd disk read: yields the data block's disk address.",
      },
      data(4),
    ],
  }
}
