/**
 * Toy filesystem for the create-and-write walkthrough (section kernel-interface).
 *
 * Every count the page quotes is defined here. The layout is a toy: 8 inodes
 * and 16 data blocks of 16 bytes, not an ext4 disk. Inode numbers start at 1,
 * and bit 0 of the bitmap is inode 1, matching the ext2 rule the prose cites.
 * "Buffered" mode keeps every update in the memory column until the flush,
 * which is the book's account. "Eager" mode writes each step's metadata to
 * the disk column immediately, so a power cut can leave the two columns
 * disagreeing. Neither mode is a trace of ext4's journal.
 */

import { at } from '../kit/lookup.ts'
export const TOY_BLOCK_BYTES = 16
export const INODE_COUNT = 8
export const BLOCK_COUNT = 16
export const DIRECT_SLOTS = 4
export const NEW_INODE = 3
export const DIR_INODE = 1
export const NEW_NAME = 'myprog'
export const WRITE_CHUNKS = [16, 16, 8] as const
export const FILE_BYTES = WRITE_CHUNKS.reduce((sum, n) => sum + n, 0)
export const BLOCKS_NEEDED = Math.ceil(FILE_BYTES / TOY_BLOCK_BYTES)
export const ALLOCATED_BYTES = BLOCKS_NEEDED * TOY_BLOCK_BYTES
export const WASTE_BYTES = ALLOCATED_BYTES - FILE_BYTES
export const LAST_BLOCK_USED = FILE_BYTES - (BLOCKS_NEEDED - 1) * TOY_BLOCK_BYTES
export const LAST_BLOCK_WASTE = TOY_BLOCK_BYTES - LAST_BLOCK_USED

/** One decimal place, matching the page. 8/48 = 16.666… → 16.7. */
export const WASTE_PERCENT = (Math.round((WASTE_BYTES / ALLOCATED_BYTES) * 1000) / 10).toFixed(1)

export const DATA_BLOCKS = [2, 3, 4] as const

export type CommitMode = 'buffered' | 'eager'

export interface Dirent {
  ino: number
  name: string
}

export interface NewInode {
  ino: number
  /** "—" until the fill step. */
  mode: string
  size: number
  links: number
  /** Length DIRECT_SLOTS. null means the slot is empty. */
  pointers: (number | null)[]
}

export interface Snap {
  /** Index 0 is inode 1. */
  inodeUsed: boolean[]
  dirents: Dirent[]
  /** Index is the block number. */
  blockUsed: boolean[]
  newInode: NewInode | null
  /** Bytes sitting in the kernel buffer. Always 0 on a disk snapshot. */
  bufferBytes: number
  /** True once the file bytes have been stored in the data blocks. */
  dataWritten: boolean
}

export interface StepView {
  id: string
  title: string
  memory: Snap
  disk: Snap
  /** Caption while the power is on. */
  action: string
  /** What survives if the power dies at this step. */
  crash: string
}

const INITIAL_DIRENTS: Dirent[] = [
  { ino: 1, name: '.' },
  { ino: 8, name: '..' },
  { ino: 2, name: 'notes.txt' },
  { ino: 4, name: 'draft.c' },
]

function emptyPointers(): (number | null)[] {
  return Array.from({ length: DIRECT_SLOTS }, () => null)
}

export function initialSnap(): Snap {
  return {
    inodeUsed: [true, true, false, true, false, false, false, true],
    dirents: INITIAL_DIRENTS.map((d) => ({ ...d })),
    blockUsed: [
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ],
    newInode: null,
    bufferBytes: 0,
    dataWritten: false,
  }
}

/** Memory column. `step` is 0 … STEP_COUNT-1. */
export function memoryAt(step: number): Snap {
  const s = initialSnap()
  if (step >= 3) {
    s.inodeUsed[NEW_INODE - 1] = true
    s.newInode = {
      ino: NEW_INODE,
      mode: step >= 4 ? '0755' : '—',
      size: step >= 6 ? FILE_BYTES : 0,
      links: step >= 5 ? 1 : 0,
      pointers: emptyPointers(),
    }
  }
  if (step >= 5) s.dirents = [...s.dirents, { ino: NEW_INODE, name: NEW_NAME }]
  if (step >= 6) s.bufferBytes = FILE_BYTES
  if (step >= 7 && s.newInode) {
    const inode = s.newInode
    DATA_BLOCKS.forEach((block, i) => {
      s.blockUsed[block] = true
      inode.pointers[i] = block
    })
  }
  if (step >= 8) s.dataWritten = true
  return s
}

/** Disk column. The kernel buffer itself is never on disk. */
export function diskAt(step: number, mode: CommitMode): Snap {
  if (mode === 'buffered') {
    if (step < 8) return initialSnap()
    const flushed = memoryAt(8)
    flushed.bufferBytes = 0
    return flushed
  }
  if (step <= 2) return initialSnap()
  if (step >= 8) {
    const flushed = memoryAt(8)
    flushed.bufferBytes = 0
    return flushed
  }
  const d = memoryAt(step)
  d.bufferBytes = 0
  d.dataWritten = false
  return d
}

const TITLES = [
  'Before any call',
  'Check the name',
  'Check permission',
  'Claim a free inode',
  'Fill the inode',
  'Add the directory entry',
  'Buffer the writes',
  'Allocate data blocks',
  'Flush to disk',
] as const

const ACTIONS = [
  `Nothing has run yet. The directory holds ${INITIAL_DIRENTS.length} names. Inode ${NEW_INODE} is the first free inode, and data blocks ${DATA_BLOCKS.join(', ')} are the first three free blocks.`,
  `The name ${NEW_NAME} is not one of the ${INITIAL_DIRENTS.length} directory entries. The check passes, and nothing is allocated.`,
  "The directory's owner may write it and may search it. The book requires both. The check passes, and nothing is allocated.",
  `The bitmap is scanned from inode 1. Inodes 1 and 2 are taken, so inode ${NEW_INODE} is claimed. The bit flips in kernel memory.`,
  `Inode ${NEW_INODE} is filled in memory: the owner is the creating process, the mode is 0755, the size is 0, and every direct pointer is empty. No directory entry names it yet, so its link count is 0.`,
  `The directory gains the pair (${NEW_INODE}, ${NEW_NAME}). The name is stored in the directory, not in the inode. The inode's link count becomes 1.`,
  `Three write() calls copy ${WRITE_CHUNKS.join(', then ')} bytes into the kernel buffer: ${FILE_BYTES} bytes. The in-memory size becomes ${FILE_BYTES}. No data block is allocated.`,
  `The first three free data blocks are ${DATA_BLOCKS.join(', ')} (block 5 already holds draft.c). Their bits are set and the block numbers are stored in the ${DIRECT_SLOTS} direct slots, of which ${BLOCKS_NEEDED} are used. The ${FILE_BYTES} bytes are still only in the kernel buffer. ${BLOCKS_NEEDED} × ${TOY_BLOCK_BYTES} = ${ALLOCATED_BYTES} bytes are reserved; ${WASTE_BYTES} bytes of the last block stay empty, half of that block and ${WASTE_PERCENT}% of the ${ALLOCATED_BYTES}.`,
  `The flush copies the bitmaps, the inode, the directory entry and the ${FILE_BYTES} bytes to disk. Block ${DATA_BLOCKS[0]} holds ${TOY_BLOCK_BYTES} bytes, block ${DATA_BLOCKS[1]} holds ${TOY_BLOCK_BYTES}, and block ${DATA_BLOCKS[2]} holds ${LAST_BLOCK_USED} and leaves ${LAST_BLOCK_WASTE} unused.`,
] as const

function diskSentence(step: number, mode: CommitMode): string {
  if (mode === 'buffered' && step < 8) return ' The on-disk column stays as it was until the flush.'
  if (step >= 8) return ' Memory and disk now agree.'
  if (step <= 2) return ' A check writes nothing, so the disk column stays as it was.'
  return " Immediate mode has already copied this step's metadata into the disk column. The file's bytes are still not there."
}

function crashText(step: number, mode: CommitMode): string {
  if (mode === 'buffered') {
    if (step >= 8) {
      return `Power cut after the flush. The disk has ${NEW_NAME}, inode ${NEW_INODE}, and blocks ${DATA_BLOCKS.join(', ')} holding ${FILE_BYTES} bytes. The file survives.`
    }
    if (step >= 6) {
      return `Power cut. The kernel buffer's ${FILE_BYTES} bytes and the in-memory inode disappear with memory. The disk never moved: ${NEW_NAME} does not exist, and inode ${NEW_INODE} is still free. write() may already have returned success.`
    }
    return `Power cut. Kernel memory is gone, and this step never reached the disk. The directory still has ${INITIAL_DIRENTS.length} names and no ${NEW_NAME}. Inode ${NEW_INODE} is free.`
  }
  if (step <= 2) {
    return `Power cut. The checks wrote nothing. The directory still has ${INITIAL_DIRENTS.length} names and no ${NEW_NAME}.`
  }
  if (step === 3) {
    return `Power cut. The disk bitmap marks inode ${NEW_INODE} used, but the inode is blank and no directory entry names it. One of the ${INODE_COUNT} inodes is spent and unreachable. The name ${NEW_NAME} cannot be opened.`
  }
  if (step === 4) {
    return `Power cut. Inode ${NEW_INODE} is on disk with mode 0755 and size 0, and the directory has no ${NEW_NAME}. The inode is an orphan: allocated, and not listed anywhere.`
  }
  if (step === 5) {
    return `Power cut. The directory lists ${NEW_NAME} → inode ${NEW_INODE}, size 0, with no data blocks. Opening the name succeeds and the read returns no bytes. This particular cut is a consistent empty file.`
  }
  if (step === 6) {
    return `Power cut. The directory lists ${NEW_NAME} and the on-disk inode says size ${FILE_BYTES}, but no data-block bit was set and every pointer is empty. The size and the block map disagree. The ${FILE_BYTES} bytes were only in the kernel buffer.`
  }
  if (step === 7) {
    return `Power cut. Inode ${NEW_INODE} points at blocks ${DATA_BLOCKS.join(', ')} and the bitmap says they are used, but those blocks were never written. A read would return whatever old bytes they still hold, not the executable. The metadata agrees with itself and not with the bytes.`
  }
  return `Power cut after the bytes were written. The disk has ${NEW_NAME}, inode ${NEW_INODE}, and ${FILE_BYTES} bytes in blocks ${DATA_BLOCKS.join(', ')}. The file survives.`
}

export const STEP_COUNT = TITLES.length

export function viewAt(step: number, mode: CommitMode): StepView {
  const s = Math.max(0, Math.min(STEP_COUNT - 1, step))
  return {
    id: at(['ready', 'name', 'perm', 'claim', 'fill', 'dirent', 'buffer', 'alloc', 'flush'], s),
    title: at(TITLES, s),
    memory: memoryAt(s),
    disk: diskAt(s, mode),
    action: ACTIONS[s] + diskSentence(s, mode),
    crash: crashText(s, mode),
  }
}

export interface SnapDelta {
  inodes: boolean[]
  blocks: boolean[]
  direntNames: string[]
  /** The new inode's mode, size, link count or pointers changed, or the inode appeared. */
  modeHot: boolean
  sizeHot: boolean
  linksHot: boolean
  pointersHot: boolean
  /** Kernel-buffer byte count changed. Always false on a disk snapshot. */
  bufferHot: boolean
}

function samePointers(a: (number | null)[], b: (number | null)[]): boolean {
  return a.length === b.length && a.every((p, i) => p === b[i])
}

/** Bitmap bits, directory names, inode fields and the buffer that differ between two snapshots. */
export function snapDelta(prev: Snap, cur: Snap): SnapDelta {
  const appeared = prev.newInode === null && cur.newInode !== null
  const prevInode = prev.newInode
  const curInode = cur.newInode
  return {
    inodes: cur.inodeUsed.map((used, i) => used !== prev.inodeUsed[i]),
    blocks: cur.blockUsed.map((used, i) => used !== prev.blockUsed[i]),
    direntNames: cur.dirents
      .filter((d) => !prev.dirents.some((p) => p.ino === d.ino && p.name === d.name))
      .map((d) => d.name),
    modeHot:
      appeared || (prevInode !== null && curInode !== null && prevInode.mode !== curInode.mode),
    sizeHot:
      appeared || (prevInode !== null && curInode !== null && prevInode.size !== curInode.size),
    linksHot:
      appeared || (prevInode !== null && curInode !== null && prevInode.links !== curInode.links),
    pointersHot:
      appeared ||
      (prevInode !== null &&
        curInode !== null &&
        !samePointers(prevInode.pointers, curInode.pointers)),
    bufferHot: prev.bufferBytes !== cur.bufferBytes,
  }
}

/** What changed in kernel memory on this step, compared with the previous step. */
export function memoryDelta(step: number): SnapDelta {
  const prev = step <= 0 ? initialSnap() : memoryAt(step - 1)
  return snapDelta(prev, memoryAt(step))
}

export function summary(step: number, mode: CommitMode, cut: boolean): string {
  const v = viewAt(step, mode)
  const modeLabel =
    mode === 'buffered' ? 'flush only at the end' : 'each metadata step written to disk immediately'
  const memInodes = v.memory.inodeUsed.filter(Boolean).length
  const diskNames = v.disk.dirents.map((d) => d.name).join(', ')
  return (
    `Toy create-and-write walkthrough, step ${step + 1} of ${STEP_COUNT}, ${v.title}, ${modeLabel}. ` +
    `Kernel memory has ${memInodes} of ${INODE_COUNT} inodes marked used and ${v.memory.bufferBytes} bytes in the kernel buffer. ` +
    `The disk directory lists ${diskNames}. ` +
    (cut ? `Power cut: ${v.crash}` : v.action)
  )
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`kfsModel: ${msg}`)
}

assert(FILE_BYTES === 40, 'file bytes')
assert(BLOCKS_NEEDED === 3, 'block count')
assert(ALLOCATED_BYTES === 48, 'allocated')
assert(WASTE_BYTES === 8, 'waste')
assert(LAST_BLOCK_USED === 8 && LAST_BLOCK_WASTE === 8, 'last block')
assert(WASTE_PERCENT === '16.7', 'waste percent')
assert(STEP_COUNT === 9, 'steps')

{
  const start = initialSnap()
  assert(start.inodeUsed.filter(Boolean).length === 4, 'initial inodes')
  assert(start.blockUsed.filter(Boolean).length === 3, 'initial blocks')
  assert(start.inodeUsed.indexOf(false) + 1 === NEW_INODE, 'first free inode')
  const free: number[] = []
  start.blockUsed.forEach((used, i) => {
    if (!used && free.length < 3) free.push(i)
  })
  assert(free.join() === DATA_BLOCKS.join(), 'first free blocks')

  const claimed = memoryAt(3)
  assert(claimed.newInode?.mode === '—' && claimed.newInode.links === 0, 'claim')
  assert(claimed.dirents.length === 4, 'no name yet')
  const filled = memoryAt(4)
  assert(filled.newInode?.mode === '0755' && filled.newInode.size === 0, 'fill')
  const named = memoryAt(5)
  assert(
    named.dirents.some((d) => d.name === NEW_NAME && d.ino === NEW_INODE),
    'dirent',
  )
  assert(named.newInode?.links === 1, 'link')
  const buffered = memoryAt(6)
  assert(buffered.bufferBytes === 40 && buffered.newInode?.size === 40, 'buffer')
  assert(buffered.newInode?.pointers.every((p) => p === null) === true, 'no pointers yet')
  assert(buffered.blockUsed[2] === false, 'block 2 still free')
  const allocated = memoryAt(7)
  assert(allocated.newInode?.pointers.join() === '2,3,4,', 'pointers')
  assert(allocated.dataWritten === false, 'bytes not written')
  const flushed = memoryAt(8)
  assert(flushed.dataWritten === true, 'flushed memory')

  const diskEarly = diskAt(7, 'buffered')
  assert(diskEarly.newInode === null && diskEarly.dirents.length === 4, 'buffered disk waits')
  const diskLate = diskAt(8, 'buffered')
  assert(
    diskLate.dataWritten && diskLate.bufferBytes === 0 && diskLate.dirents.length === 5,
    'buffered flush',
  )

  const eagerClaim = diskAt(3, 'eager')
  assert(
    eagerClaim.inodeUsed[2] === true &&
      eagerClaim.newInode?.mode === '—' &&
      eagerClaim.dirents.length === 4,
    'eager claim',
  )
  const eagerName = diskAt(5, 'eager')
  assert(
    eagerName.newInode?.size === 0 && eagerName.dirents.some((d) => d.name === NEW_NAME),
    'eager name',
  )
  const eagerSize = diskAt(6, 'eager')
  assert(
    eagerSize.newInode?.size === 40 &&
      eagerSize.blockUsed[2] === false &&
      eagerSize.bufferBytes === 0,
    'eager torn size',
  )
  const eagerBlocks = diskAt(7, 'eager')
  assert(
    eagerBlocks.newInode?.pointers.join() === '2,3,4,' && eagerBlocks.dataWritten === false,
    'eager stale',
  )
  assert(diskAt(2, 'eager').newInode === null, 'eager checks')

  const step4 = memoryDelta(4)
  assert(
    step4.modeHot && !step4.sizeHot && !step4.linksHot && !step4.pointersHot && !step4.bufferHot,
    'step 4 mode',
  )
  assert(step4.inodes.every((b) => !b) && step4.blocks.every((b) => !b), 'step 4 no bits')
  const step6 = memoryDelta(6)
  assert(
    step6.sizeHot && step6.bufferHot && !step6.modeHot && !step6.pointersHot,
    'step 6 size and buffer',
  )
  assert(
    step6.blocks.every((b) => !b),
    'step 6 no blocks',
  )
  const eagerDisk4 = snapDelta(diskAt(3, 'eager'), diskAt(4, 'eager'))
  assert(eagerDisk4.modeHot && !eagerDisk4.bufferHot, 'eager disk mode')
  const eagerDisk6 = snapDelta(diskAt(5, 'eager'), diskAt(6, 'eager'))
  assert(
    eagerDisk6.sizeHot && !eagerDisk6.bufferHot && eagerDisk6.blocks.every((b) => !b),
    'eager disk size',
  )
  const quietDisk = snapDelta(diskAt(3, 'buffered'), diskAt(6, 'buffered'))
  assert(
    !quietDisk.modeHot &&
      !quietDisk.sizeHot &&
      !quietDisk.bufferHot &&
      quietDisk.inodes.every((b) => !b),
    'buffered disk waits',
  )
}
