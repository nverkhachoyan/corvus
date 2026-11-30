/**
 * One open(), then read() on the descriptor, dispatched onto four
 * filesystems (section vfs).
 *
 * Block sizes and the proc block count are measurements from the machine
 * this section was written on (2026-11-24), not live values. Paths for ext4
 * and vfat are the book's examples; the mount column is where that type
 * actually sits on the writing machine, which is a different directory.
 * Function names are the kernel symbols read for this section.
 */

export type TargetId = 'ext4' | 'vfat' | 'proc' | 'tmpfs'

export interface VfsTarget {
  id: TargetId
  /** Path passed to open(). read() is given the descriptor, not this path. */
  path: string
  /** True when `path` is a book example, not a file on `mount`. */
  examplePath: boolean
  /** Where this type is mounted on the writing machine. */
  mount: string
  /** Type findmnt printed. */
  fstype: string
  /** What `stat -f -c %T` printed for that mount. */
  statType: string
  /** Fundamental block size, bytes, from `stat -f -c %S`. */
  blockBytes: number
  /** `stat -f` block count. Only proc's 0 is stable enough to show. */
  blocks: number | null
  needsDevice: boolean
  /** `file_operations` slot that is set. The other one is empty. */
  readSlot: 'read_iter'
  readFn: string
  /** Second hop, when there is one. */
  readNext: string
  bytesFrom: string
  steps: string[]
}

export const PAGE_BYTES = 4096

export const TARGETS: VfsTarget[] = [
  {
    id: 'ext4',
    path: '/home/snw/testing/myprog',
    examplePath: true,
    mount: '/boot',
    fstype: 'ext4',
    statType: 'ext2/ext3',
    blockBytes: 4096,
    blocks: null,
    needsDevice: true,
    readSlot: 'read_iter',
    readFn: 'ext4_file_read_iter',
    readNext:
      'ext4_dax_read_iter if DAX, ext4_dio_read_iter if direct, otherwise generic_file_read_iter, which returns filemap_read',
    bytesFrom: "the page cache, filled from this file's data blocks on the ext4 disk",
    steps: [
      "open() is given /home/snw/testing/myprog, the executable the previous section created in the book's example. The program names a path. It does not name ext4. read() is a later call, and it is given the file descriptor this open returns, not the path.",
      "The VFS looks for that path in the directory-entry cache. Dentries live in RAM and are never stored on disk. On a miss it calls the parent directory's lookup method, the one ext4 installed for this mount, and that method attaches the inode it finds.",
      "The superblock is the kernel's in-memory object for this mount, and it says the type is ext4. For a disk filesystem that object is filled from the on-disk superblock. On the writing machine an ext4 filesystem is mounted at /boot (1.9G). That is a different directory from the book's path. stat -f reported a fundamental block size of 4096 bytes there, and printed the type as ext2/ext3.",
      'The inode object is the in-memory copy of the on-disk inode: size, ownership, and the map of data blocks. Its file-operation table is ext4_file_operations. Creating this inode was the bitmap-and-directory work of the previous section.',
      'open() allocates a struct file, the kernel object behind the new file descriptor. Its f_op pointer is copied from the inode. That is the moment the function addresses get attached to this open file. The program can now pass that descriptor to read().',
      'read(fd) reaches vfs_read. Before any function pointer is called, vfs_read returns EBADF if the descriptor was not opened for reading (FMODE_READ is clear) and EFAULT if access_ok rejects the buffer. Then f_op->read is empty and f_op->read_iter is ext4_file_read_iter, so vfs_read calls that, through new_sync_read. The book calls the slot f_op->read; this file fills the other one.',
      "ext4_file_read_iter calls ext4_dax_read_iter when the file is DAX, and ext4_dio_read_iter when the read is direct. An ordinary buffered read calls generic_file_read_iter, which returns filemap_read. The bytes come from the page cache, and from the file's data blocks on disk when a page is not cached.",
    ],
  },
  {
    id: 'vfat',
    path: '/media/MyDrive/mywork',
    examplePath: true,
    mount: '/boot/efi',
    fstype: 'vfat',
    statType: 'msdos',
    blockBytes: 4096,
    blocks: null,
    needsDevice: true,
    readSlot: 'read_iter',
    readFn: 'generic_file_read_iter',
    readNext:
      "generic_file_read_iter's direct_IO for a direct read, or filemap_read for a buffered read; a missing page uses fat_read_folio and fat_get_block",
    bytesFrom: 'the page cache, filled from clusters the FAT chain points at',
    steps: [
      "open() is given /media/MyDrive/mywork, the book's file on a FAT flash drive. The system call is the same open() as on ext4. read() will be given the descriptor this open returns, not the path.",
      "Again the VFS searches the dentry cache. On a miss the parent directory's lookup is vfat's. A FAT directory is not a list of (inode number, name) pairs; the filesystem's own lookup presents it to the VFS as one.",
      "The superblock is the in-memory mount object, and it says vfat. For this disk filesystem it is filled from the on-disk superblock. On the writing machine vfat is mounted at /boot/efi (598.8M), a different directory from the book's path. stat -f reported block size 4096 and printed the type as msdos, because vfat uses the MS-DOS superblock magic.",
      'The VFS inode is built from the FAT directory entry, not from an ext inode table. Its file-operation table is fat_file_operations, and its address-space operations are fat_aops. There is no ext-style direct-pointer array.',
      'open() allocates a struct file and points f_op at fat_file_operations. The program still receives an ordinary file descriptor.',
      'read(fd) reaches vfs_read, which first requires FMODE_READ (otherwise EBADF) and a buffer access_ok accepts (otherwise EFAULT). Then f_op->read is empty and f_op->read_iter is generic_file_read_iter, the shared page-cache reader. vfat did not have to supply its own byte-copy loop.',
      "generic_file_read_iter's direct_IO branch is the direct path, and it calls the address space's direct_IO. A buffered read returns filemap_read. When a page is not already cached, fat_read_folio runs and fat_get_block maps the file position through the file allocation table. The bytes come from those clusters on the flash drive, via the page cache.",
    ],
  },
  {
    id: 'proc',
    path: '/proc/meminfo',
    examplePath: false,
    mount: '/proc',
    fstype: 'proc',
    statType: 'proc',
    blockBytes: 4096,
    blocks: 0,
    needsDevice: false,
    readSlot: 'read_iter',
    readFn: 'proc_reg_read_iter',
    readNext: 'seq_read_iter, with meminfo_proc_show formatting the text',
    bytesFrom: 'text produced from kernel counters at the moment of the read',
    steps: [
      'open() is given /proc/meminfo. The path looks like any other file. Nothing in the call says this is not a disk. read() is a later call on the descriptor open returns.',
      "The dentry cache still does the lookup. proc is registered as a filesystem, so it has dentries and inodes like the others. A miss calls proc's lookup, which finds a kernel entry rather than a directory block.",
      'The superblock is the in-memory mount object, and it says proc. proc synthesizes it; there is no on-disk superblock to copy. It does not sit on a block device: /proc/filesystems marks proc nodev, and findmnt shows it at /proc with size 0. stat -f reported block size 4096 and 0 blocks.',
      'The inode is synthesized. meminfo was registered with proc_create_single and the show function meminfo_proc_show. There is no inode bitmap and no data-block bitmap, because there is no disk layout to allocate from.',
      "open() allocates a struct file. Because the proc operation provides proc_read_iter, the inode's file operations are proc_iter_file_ops, whose read_iter is proc_reg_read_iter.",
      'read(fd) reaches vfs_read, which first requires FMODE_READ (otherwise EBADF) and a buffer access_ok accepts (otherwise EFAULT). Then f_op->read is empty and vfs_read calls f_op->read_iter. proc_reg_read_iter calls seq_read_iter. The show function registered for this file is meminfo_proc_show.',
      'The bytes are not stored anywhere as a file. meminfo_proc_show formats kernel memory counters into text while the read runs. Two reads a second apart can differ even though nobody wrote the file.',
    ],
  },
  {
    id: 'tmpfs',
    path: '/run/note',
    examplePath: false,
    mount: '/run',
    fstype: 'tmpfs',
    statType: 'tmpfs',
    blockBytes: 4096,
    blocks: null,
    needsDevice: false,
    readSlot: 'read_iter',
    readFn: 'shmem_file_read_iter',
    readNext: "pages in the file's in-memory address space",
    bytesFrom: 'RAM. tmpfs has no disk block group; a reboot drops the file',
    steps: [
      'open() is given /run/note, a toy name on the tmpfs mounted at /run. The call is still the ordinary open(). read() uses the descriptor that open returns.',
      "Lookup goes through the dentry cache and, on a miss, tmpfs's directory lookup. The directory itself lives in memory.",
      'The superblock is the in-memory mount object, and it says tmpfs. tmpfs synthesizes it; there is no on-disk superblock to copy. /proc/filesystems marks it nodev. On the writing machine /run is a tmpfs of 10.9G, and stat -f reported block size 4096, the same number getconf PAGE_SIZE printed. Those blocks are an accounting unit in RAM, not a band of disk sectors.',
      "A regular tmpfs inode uses shmem_file_operations. With tmpfs configured, that table's read_iter is shmem_file_read_iter and its fsync is noop_fsync. Nothing here consults an inode bitmap on a disk.",
      "open() allocates a struct file and points f_op at shmem_file_operations. The file descriptor is indistinguishable, to the program, from the ext4 file's.",
      'read(fd) reaches vfs_read, which first requires FMODE_READ (otherwise EBADF) and a buffer access_ok accepts (otherwise EFAULT). Then it calls shmem_file_read_iter because f_op->read is empty and f_op->read_iter is set. fsync on this file is a no-op: there is no disk to push the bytes to.',
      "shmem_file_read_iter copies out of pages that live in RAM. There is no data-block bitmap and no flush onto a platter. The previous section's power cut would throw the file away, because the only copy was memory.",
    ],
  },
]

export const STEP_TITLES = [
  'open(path)',
  'Dentry',
  'Superblock',
  'Inode',
  'struct file',
  'read(fd) → vfs_read',
  'The bytes',
] as const

export const STEP_COUNT = STEP_TITLES.length

export function targetById(id: TargetId): VfsTarget {
  const t = TARGETS.find((x) => x.id === id)
  if (!t) throw new Error(`vfsModel: unknown target ${id}`)
  return t
}

export function summary(id: TargetId, step: number): string {
  const t = targetById(id)
  const s = Math.max(0, Math.min(STEP_COUNT - 1, step))
  return (
    `VFS dispatch for ${t.fstype}, step ${s + 1} of ${STEP_COUNT}, ${STEP_TITLES[s]}. ` +
    `open() is given ${t.path}. read() on the descriptor calls ${t.readFn} through f_op->${t.readSlot}; the f_op->read slot is empty. ` +
    t.steps[s]
  )
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`vfsModel: ${msg}`)
}

assert(STEP_COUNT === 7, 'step count')
for (const t of TARGETS) {
  assert(t.steps.length === STEP_COUNT, `${t.id} steps`)
  assert(t.blockBytes === PAGE_BYTES, `${t.id} block`)
  assert(t.readSlot === 'read_iter', `${t.id} slot`)
}
assert(targetById('proc').blocks === 0, 'proc blocks')
assert(
  TARGETS.map((t) => t.readFn).join() ===
    'ext4_file_read_iter,generic_file_read_iter,proc_reg_read_iter,shmem_file_read_iter',
  'fns',
)
