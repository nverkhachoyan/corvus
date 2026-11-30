/**
 * The explorers a guide can place (ADR-0012): interactive pieces that run in the Reader. This is
 * plain data, so the server can check a guide's `explorer` blocks and guide generation can see
 * what exists; the web app maps each name to its component.
 *
 *   ::explorer[Optional title]{name=disk-geometry focus=timing highlight=block}
 */

/** A parameter a guide may set: one of a fixed set of values. */
export type ExplorerParam = {
  values: readonly string[]
  default: string
  description: string
}

export type ExplorerSpec = {
  title: string
  /** What the learner does with it and what it shows, for a guide writer choosing one. */
  summary: string
  topics: readonly string[]
  params: Readonly<Record<string, ExplorerParam>>
}

const NO_PARAMS: Readonly<Record<string, ExplorerParam>> = {}

export const EXPLORERS = {
  'disk-geometry': {
    title: 'Disk geometry',
    summary:
      'A 3D hard disk to turn and point at: platters, surfaces, heads, tracks, cylinders, sectors and blocks, then a read timed as seek, rotational delay and transfer for a chosen RPM and block.',
    topics: ['hard disk', 'disk geometry', 'seek time', 'rotational delay'],
    params: {
      focus: {
        values: ['all', 'geometry', 'timing'],
        default: 'all',
        description:
          'geometry: the parts and their names; timing: the drive controls and timing readouts; all: both.',
      },
      highlight: {
        values: ['none', 'surface', 'track', 'cylinder', 'sector', 'block'],
        default: 'track',
        description: 'The unit highlighted when it opens.',
      },
    },
  },
  'surface-map': {
    title: 'Surface map',
    summary:
      'One platter surface drawn flat as tracks and sectors. Point at a piece to name it and switch the highlight between sector, block, cluster and track.',
    topics: ['hard disk', 'sectors', 'blocks', 'clusters'],
    params: NO_PARAMS,
  },
  'seq-vs-random': {
    title: 'Sequential vs random reads',
    summary:
      'The time to read N 4 KiB blocks from a real drive, contiguous against scattered, split into seek, rotation and transfer, for a choice of drive and RPM.',
    topics: ['hard disk', 'locality', 'sequential I/O', 'random I/O'],
    params: NO_PARAMS,
  },
  'io-layers': {
    title: 'I/O layers',
    summary:
      'A read(), write() or lseek() stepped down from a process through the system call, filesystem code, block layer, driver, controller and hardware and back, on an HDD, NVMe SSD or USB stick, with or without the buffer cache.',
    topics: ['system calls', 'device drivers', 'block layer', 'buffer cache'],
    params: NO_PARAMS,
  },
  'partition-planner': {
    title: 'Partition planner',
    summary:
      'A disk as 40 slices to partition: add, remove and resize partitions, give each a use, damage the disk, switch between a one-record table and GPT, and compare the average seek inside a partition with the whole disk.',
    topics: ['partitions', 'partition table', 'GPT', 'seek time'],
    params: NO_PARAMS,
  },
  'fs-group-layout': {
    title: 'Block group layout',
    summary:
      'An ext2/3/4 partition as a boot block and ten block groups. Inspect each part of a group, compare superblock backups in every group with sparse_super, and simulate damage to the primary superblock.',
    topics: ['filesystem layout', 'ext2', 'superblock', 'block groups', 'bitmaps'],
    params: NO_PARAMS,
  },
  'inode-pointers': {
    title: 'Inode block pointers',
    summary:
      "An inode's 15 block pointers: pick a block size, an address size, a file and a block, and follow direct, single, double and triple indirect pointers, counting the reads; compare ext4 extents in the same 60 bytes.",
    topics: ['inodes', 'indirect blocks', 'extents', 'ext2', 'ext4'],
    params: {
      blockSize: {
        values: ['1024', '2048', '4096'],
        default: '1024',
        description: 'The block size it starts at, in bytes (the book uses 4096).',
      },
      pointerSize: {
        values: ['4', '8'],
        default: '4',
        description: 'The size of a block address it starts at, in bytes (the book uses 4).',
      },
    },
  },
  'fs-locality': {
    title: 'Filesystem locality',
    summary:
      "Reading six files of one directory on a toy disk, with a single inode table against block groups: the arm's path, seek and rotation totals, with cached inodes and an SSD to compare.",
    topics: ['filesystem performance', 'locality', 'block groups', 'seek time'],
    params: NO_PARAMS,
  },
  'block-size-tradeoff': {
    title: 'Block size trade-off',
    summary:
      'Filesystem block size against workloads from tiny files to large media: internal fragmentation in the last block against the number of blocks to allocate and track.',
    topics: ['filesystem performance', 'block size', 'internal fragmentation'],
    params: {
      blockSize: {
        values: ['1024', '2048', '4096', '8192'],
        default: '4096',
        description: 'The block size it starts at, in bytes.',
      },
      workload: {
        values: ['tiny', 'small', 'medium', 'large'],
        default: 'small',
        description:
          'The files it starts with: tiny configs (~1.5 KiB), small sources (~14 KiB), medium documents (~98 KiB) or large media (~10 MiB).',
      },
    },
  },
  'kernel-create': {
    title: 'Creating a file in the kernel',
    summary:
      'Creating and writing a file on a toy ext-style filesystem, step by step, with kernel memory beside the disk. Buffered writes reach the disk at the flush; eager writes and a power cut show a torn filesystem.',
    topics: ['kernel', 'inodes', 'directories', 'buffer cache', 'crash consistency'],
    params: NO_PARAMS,
  },
  'vfs-dispatch': {
    title: 'VFS dispatch',
    summary:
      'The same open() and read() walked onto ext4, vfat, proc and tmpfs: dentry, superblock, inode and the struct file whose f_op picks the function and where the bytes come from.',
    topics: ['VFS', 'kernel', 'file operations', 'filesystem types'],
    params: NO_PARAMS,
  },
  'stat-fields': {
    title: 'stat output',
    summary:
      'Real stat(1) output for a regular file, a symbolic link (followed or not) and a character device. Tap any value to see its struct stat member, type, raw value and where it comes from.',
    topics: ['stat', 'struct stat', 'inodes', 'symbolic links'],
    params: NO_PARAMS,
  },
  'mode-decoder': {
    title: 'st_mode decoder',
    summary:
      'The 16 bits of st_mode (file type, setuid, setgid, sticky and rwx) tied to full octal, chmod octal, the ls -l string and the <sys/stat.h> macros. Flip bits or start from real files.',
    topics: ['st_mode', 'permissions', 'file types', 'stat'],
    params: NO_PARAMS,
  },
  'mode-walkthrough': {
    title: 'lstat example walkthrough',
    summary:
      'The stat(2) example program stepped through with short excerpts beside its real output for a regular file and a symbolic link.',
    topics: ['lstat', 'stat', 'st_mode', 'symbolic links'],
    params: NO_PARAMS,
  },
  'statx-mask': {
    title: 'statx request mask',
    summary:
      'The mask a program asks statx() for against the stx_mask it gets back, for three measured files, bit by bit.',
    topics: ['statx', 'stx_mask', 'birth time'],
    params: NO_PARAMS,
  },
  'spl-stat-walk': {
    title: 'spl_stat walkthrough',
    summary:
      'The control flow of a stat program built on statx(): main picks the mask and -L, statx fills the buffer, and a line is printed only when stx_mask says the field was filled.',
    topics: ['statx', 'stx_mask', 'symbolic links'],
    params: NO_PARAMS,
  },
  'statfs-hybrid': {
    title: 'statvfs and statfs',
    summary:
      'Which stat -f line comes from statvfs and which from statfs, on real mounts, and what df computes from the block counts.',
    topics: ['statvfs', 'statfs', 'df', 'filesystem usage'],
    params: NO_PARAMS,
  },
} as const satisfies Record<string, ExplorerSpec>

export type ExplorerName = keyof typeof EXPLORERS

export function isExplorerName(name: string): name is ExplorerName {
  return Object.hasOwn(EXPLORERS, name)
}

/**
 * Problems with an explorer mount against the catalog: the explorer's name and its preset, the
 * starting values of its parameters. Empty when the catalog has the explorer and the preset sets
 * only parameters it has, to values they allow.
 */
export function checkExplorerPreset(
  name: string | undefined,
  preset: Readonly<Record<string, string>>,
): string[] {
  if (!name) return ['an explorer needs a name, e.g. disk-geometry']
  if (!isExplorerName(name)) return [`no explorer is named ${name}`]
  const params: Readonly<Record<string, ExplorerParam>> = EXPLORERS[name].params
  const errors: string[] = []
  for (const [key, value] of Object.entries(preset)) {
    const param = params[key]
    if (!param) errors.push(`${name} has no parameter ${key}`)
    else if (!param.values.includes(value)) {
      errors.push(`${name}: ${key} must be one of ${param.values.join(', ')}`)
    }
  }
  return errors
}

/** Every parameter of an explorer, from a block's attributes or the default. */
export function explorerParams(
  name: ExplorerName,
  attributes: Readonly<Record<string, string | null | undefined>>,
): Record<string, string> {
  const params: Readonly<Record<string, ExplorerParam>> = EXPLORERS[name].params
  const out: Record<string, string> = {}
  for (const [key, param] of Object.entries(params)) {
    const value = attributes[key]
    out[key] = value && param.values.includes(value) ? value : param.default
  }
  return out
}
