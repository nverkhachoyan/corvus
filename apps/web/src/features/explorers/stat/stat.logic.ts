/**
 * Data model for StatExplorer: real `stat` outputs run read-only on Linux,
 * with every output token mapped to its `struct stat` field (or marked as
 * coming from outside `struct stat`), system data type, raw value, origin,
 * and explanation.
 */

import { at } from '../kit/lookup.ts'
export type StatSampleId = 'hosts' | 'os-release-link' | 'os-release-target' | 'dev-null'

export type FieldOrigin = 'inode' | 'vfs-fs' | 'statx-only' | 'outside-stat'

export interface StatFieldInfo {
  id: string
  /** Short label shown on the output token button. */
  label: string
  /** Displayed value in the `stat` command output. */
  display: string
  /** Whether this token changed when toggling lstat() vs stat() on the symlink. */
  differsOnFollow?: boolean
  /** Exact C member name in `struct stat`, or null if not in `struct stat`. */
  structField: string | null
  /** POSIX / Linux system data type, or null if not in `struct stat`. */
  cType: string | null
  /** Header defining the type / helper macros. */
  header: string
  /** What `struct stat` actually holds in C (raw integer/struct representation). */
  rawValue: string
  /** Where the value originates. */
  origin: FieldOrigin
  /** Short human label for where the value lives. */
  originLabel: string
  /** Clear explanation of what the field means. */
  meaning: string
  /** Common pitfall or extra note for C programmers. */
  note: string
}

export interface StatSample {
  id: StatSampleId
  tabLabel: string
  command: string
  syscallLabel: string
  summary: string
  fields: Record<string, StatFieldInfo>
  /** Ordered line layout referencing field IDs so the output reads like real `stat`. */
  lines: { prefix: string; tokens: { fieldId: string; prefix?: string }[] }[]
}

export const ORIGIN_LABELS: Record<FieldOrigin, string> = {
  inode: "Stored in the file's inode",
  'vfs-fs': 'From the filesystem / VFS layer',
  'statx-only': 'Not in struct stat (needs statx)',
  'outside-stat': 'Not in struct stat (command adds it)',
}

const HOSTS_FIELDS = {
  file: {
    id: 'file',
    label: 'File',
    display: '/etc/hosts',
    structField: null,
    cType: null,
    header: '—',
    rawValue: '(passed in as argv[1])',
    origin: 'outside-stat',
    originLabel: 'Directory entry / command argument — not stored in the inode',
    meaning:
      'The pathname you gave `stat`. An inode does not store its own filename; filenames live in directory entries that map names to inode numbers.',
    note: 'Because a single inode can have several hard links, `struct stat` has no filename field.',
  },
  size: {
    id: 'size',
    label: 'Size',
    display: '384',
    structField: 'st_size',
    cType: 'off_t',
    header: '<sys/stat.h>',
    rawValue: '384 bytes',
    origin: 'inode',
    originLabel: 'Inode metadata',
    meaning:
      'Logical size of the regular file in bytes — how many bytes you get if you read it from start to end.',
    note: 'A file with sparse holes can have a larger `st_size` than `st_blocks * 512`; kernel pseudofiles under `/proc` often report 0 even when they produce text.',
  },
  blocks: {
    id: 'blocks',
    label: 'Blocks',
    display: '8',
    structField: 'st_blocks',
    cType: 'blkcnt_t',
    header: '<sys/stat.h>',
    rawValue: '8  (8 × 512 B = 4,096 B allocated)',
    origin: 'inode',
    originLabel: 'Inode metadata',
    meaning:
      'Storage actually allocated to this file on disk, measured in 512-byte units — NOT in `IO Block` units.',
    note: 'Here 384 bytes occupy one 4 KiB filesystem block, which equals eight 512-byte units. Multiplying 8 × 4096 would be 8× too large.',
  },
  blksize: {
    id: 'blksize',
    label: 'IO Block',
    display: '4096',
    structField: 'st_blksize',
    cType: 'blksize_t',
    header: '<sys/stat.h>',
    rawValue: '4096 bytes',
    origin: 'vfs-fs',
    originLabel: 'Filesystem I/O hint (not a fixed on-disk inode field)',
    meaning:
      'The preferred buffer size for efficient filesystem I/O. Writing in smaller chunks can force a read-modify-write of a whole filesystem block.',
    note: "This is the filesystem's I/O block hint, independent of the disk's 512-byte physical sector size and independent of `st_blocks`'s 512-byte unit.",
  },
  ftype: {
    id: 'ftype',
    label: 'File type',
    display: 'regular file',
    structField: 'st_mode (bits 15–12)',
    cType: 'mode_t',
    header: '<sys/stat.h>',
    rawValue: 'st_mode & S_IFMT == S_IFREG (0100000)',
    origin: 'inode',
    originLabel: 'Top 4 bits of inode mode',
    meaning:
      'One of the seven POSIX file types, unpacked from the top four bits of `st_mode` using `S_ISREG(sb.st_mode)`.',
    note: 'The same `st_mode` field also holds the permission and special bits shown on the Access line below.',
  },
  device: {
    id: 'device',
    label: 'Device',
    display: '0,40',
    structField: 'st_dev',
    cType: 'dev_t',
    header: '<sys/stat.h>, <sys/sysmacros.h>',
    rawValue: 'major(st_dev) = 0, minor(st_dev) = 40',
    origin: 'vfs-fs',
    originLabel: 'Mounted filesystem ID in the VFS',
    meaning:
      'Identifies the device/filesystem that hosts this inode. Major 0 is an anonymous kernel device (used by btrfs subvolumes and virtual filesystems); on this machine, ext4 on an NVMe partition shows block extended major 259,2.',
    note: 'Use `major(sb.st_dev)` and `minor(sb.st_dev)` from `<sys/sysmacros.h>` to split `dev_t`. Older coreutils printed `st_dev` as hex/dec (`10302h/66306d`).',
  },
  inode: {
    id: 'inode',
    label: 'Inode',
    display: '2173',
    structField: 'st_ino',
    cType: 'ino_t',
    header: '<sys/stat.h>',
    rawValue: '2173',
    origin: 'inode',
    originLabel: 'Inode table index / serial number',
    meaning: "The file's inode number inside its filesystem.",
    note: 'Inode numbers are only guaranteed unique within one filesystem: two different mounted filesystems can each have an inode 2173.',
  },
  links: {
    id: 'links',
    label: 'Links',
    display: '1',
    structField: 'st_nlink',
    cType: 'nlink_t',
    header: '<sys/stat.h>',
    rawValue: '1',
    origin: 'inode',
    originLabel: 'Inode metadata',
    meaning: 'Number of directory entries (hard links) pointing to this inode.',
    note: 'When `st_nlink` drops to 0 and no process holds the file open, the kernel frees the inode and its data blocks.',
  },
  mode: {
    id: 'mode',
    label: 'Access (mode)',
    display: '(0644/-rw-r--r--)',
    structField: 'st_mode (bits 11–0)',
    cType: 'mode_t',
    header: '<sys/stat.h>',
    rawValue: '0100644 octal (0x81a4); low 12 bits = 0644',
    origin: 'inode',
    originLabel: 'Low 12 bits of inode mode',
    meaning:
      'Special bits (0) plus owner `rw-`, group `r--`, others `r--`, paired with the leading `-` from `S_IFREG`.',
    note: 'Section 6.9 (The File Mode) unpacks all 16 bits of `st_mode` bit by bit.',
  },
  uid: {
    id: 'uid',
    label: 'Uid',
    display: '(    0/    root)',
    structField: 'st_uid',
    cType: 'uid_t',
    header: '<sys/stat.h>',
    rawValue: '0  (name "root" looked up outside struct stat)',
    origin: 'inode',
    originLabel: 'Inode holds numeric UID; `stat` looks up the name',
    meaning:
      "Numeric user ID of the file's owner. New files get the creating process's effective UID.",
    note: 'The inode stores only the integer `0`; the `stat` command calls the user database (e.g. `/etc/passwd`) to display `root`.',
  },
  gid: {
    id: 'gid',
    label: 'Gid',
    display: '(    0/    root)',
    structField: 'st_gid',
    cType: 'gid_t',
    header: '<sys/stat.h>',
    rawValue: '0  (name "root" looked up outside struct stat)',
    origin: 'inode',
    originLabel: 'Inode holds numeric GID; `stat` looks up the name',
    meaning: "Numeric group ID of the file's group owner.",
    note: 'Like `st_uid`, only the number lives in the inode; the group name is resolved separately.',
  },
  atime: {
    id: 'atime',
    label: 'Access (time)',
    display: '2026-11-24 18:43:34.740873547 -0800',
    structField: 'st_atim',
    cType: 'struct timespec',
    header: '<sys/stat.h>, <time.h>',
    rawValue: '{ tv_sec = 1795574614, tv_nsec = 740873547 }',
    origin: 'inode',
    originLabel: 'Inode timestamp (seconds + nanoseconds since Epoch)',
    meaning: "Last time the file's data was read or executed (`atime`).",
    note: 'Linux mounts filesystems with `relatime` by default since 2.6.30, so reading a file only updates `atime` if it is older than `mtime`/`ctime` or more than a day old.',
  },
  mtime: {
    id: 'mtime',
    label: 'Modify',
    display: '2026-07-16 17:00:00.000000000 -0700',
    structField: 'st_mtim',
    cType: 'struct timespec',
    header: '<sys/stat.h>, <time.h>',
    rawValue: '{ tv_sec = 1784246400, tv_nsec = 0 }',
    origin: 'inode',
    originLabel: 'Inode timestamp (seconds + nanoseconds since Epoch)',
    meaning:
      "Last time the file's contents changed (`mtime`). For a directory, adding or removing entries updates its `mtime`.",
    note: 'Changing permissions (`chmod`) or ownership (`chown`) does NOT change `mtime`.',
  },
  ctime: {
    id: 'ctime',
    label: 'Change',
    display: '2026-11-15 00:08:46.784278243 -0800',
    structField: 'st_ctim',
    cType: 'struct timespec',
    header: '<sys/stat.h>, <time.h>',
    rawValue: '{ tv_sec = 1794730126, tv_nsec = 784278243 }',
    origin: 'inode',
    originLabel: 'Inode timestamp (seconds + nanoseconds since Epoch)',
    meaning:
      "Last time the inode's status (metadata or contents) changed (`ctime`) — updated by writes, `chmod`, `chown`, `link`, etc.",
    note: 'Common trap: `ctime` is NOT creation time! Notice here `Change` is 4 months newer than `Modify` because the file was installed/relabelled on 2026-11-15 while keeping its packaged `Modify` date (and differs from `Birth` by only ~18 microseconds, since both occurred at install).',
  },
  birth: {
    id: 'birth',
    label: 'Birth',
    display: '2026-11-15 00:08:46.784260321 -0800',
    structField: null,
    cType: null,
    header: '<sys/stat.h> (via statx, §6.10)',
    rawValue: '(absent from struct stat; statx returns stx_btime)',
    origin: 'statx-only',
    originLabel: 'Modern filesystem inode (ext4/btrfs/XFS), fetched via statx()',
    meaning:
      'When the file was created (`btime`). Newer filesystems record it in the inode, but the classic `struct stat` has no field for it. Here it differs from `Change` only in nanoseconds (~18 µs) because both happened at install.',
    note: 'Classic `struct stat` has no birth-time member; in C, `statx()` returns it in `stx_btime` (covered in Section 6.10).',
  },
} satisfies Record<string, StatFieldInfo>

const SYMLINK_LINK_FIELDS = {
  ...HOSTS_FIELDS,
  file: {
    ...HOSTS_FIELDS.file,
    display: '/etc/os-release -> ../usr/lib/os-release',
    differsOnFollow: true,
    meaning:
      'Without `-L`, `stat` reports on the symlink itself and calls `readlink()` to show the target path after `->`.',
    note: '`lstat()` does not return the target string either; a program calls `readlink()` separately to get `../usr/lib/os-release`.',
  },
  size: {
    ...HOSTS_FIELDS.size,
    display: '21',
    differsOnFollow: true,
    rawValue: '21 bytes (length of "../usr/lib/os-release", no NUL)',
    meaning:
      'For a symbolic link, `st_size` is the byte length of the target pathname string stored inside the link, without a terminating null byte.',
    note: 'Count the characters in `../usr/lib/os-release`: 21 bytes exactly.',
  },
  blocks: {
    ...HOSTS_FIELDS.blocks,
    display: '8',
    rawValue: '8  (8 × 512 B = 4,096 B on this btrfs volume)',
    meaning: '512-byte units allocated for the symlink on this btrfs filesystem.',
    note: "On filesystems such as ext4, a symlink target short enough to fit inside the inode itself is stored inline and reports `Blocks: 0`, as in the book's example on p. 277; here on btrfs it reports `Blocks: 8`.",
  },
  ftype: {
    ...HOSTS_FIELDS.ftype,
    display: 'symbolic link',
    differsOnFollow: true,
    rawValue: 'st_mode & S_IFMT == S_IFLNK (0120000)',
    meaning: '`lstat()` stops at the link itself, so `S_ISLNK(sb.st_mode)` is true.',
    note: "If you had called `stat()` instead of `lstat()`, `S_ISLNK()` would never see this link — it would see the target's `S_IFREG`.",
  },
  inode: {
    ...HOSTS_FIELDS.inode,
    display: '348474',
    differsOnFollow: true,
    rawValue: '348474',
    meaning:
      "The symbolic link's own inode number — distinct from the target file's inode (`348470`).",
    note: 'Because a symlink is its own file with its own inode, it can point across filesystems or even to a target that does not exist (a dangling link).',
  },
  mode: {
    ...HOSTS_FIELDS.mode,
    display: '(0777/lrwxrwxrwx)',
    differsOnFollow: true,
    rawValue: '0120777 octal (0xa1ff); low 12 bits = 0777',
    meaning: 'Leading `l` for symlink, followed by `rwxrwxrwx`.',
    note: "On Linux, an ordinary symbolic link's permissions are always `0777`, cannot be changed, and are ignored during access checks (only the target's permissions matter).",
  },
  atime: {
    ...HOSTS_FIELDS.atime,
    display: '2026-11-24 18:45:27.942681098 -0800',
    differsOnFollow: true,
    rawValue: '{ tv_sec = 1795574727, tv_nsec = 942681098 }',
    meaning: 'Last access time of the symlink inode itself.',
  },
  mtime: {
    ...HOSTS_FIELDS.mtime,
    display: '2026-10-22 17:00:00.000000000 -0700',
    rawValue: '{ tv_sec = 1792713600, tv_nsec = 0 }',
    meaning: 'Modification time recorded on the symlink inode.',
  },
  ctime: {
    ...HOSTS_FIELDS.ctime,
    display: '2026-11-15 00:34:03.157106878 -0800',
    differsOnFollow: true,
    rawValue: '{ tv_sec = 1794731643, tv_nsec = 157106878 }',
    meaning: 'Status change time of the symlink inode.',
  },
  birth: {
    ...HOSTS_FIELDS.birth,
    display: '2026-11-15 00:34:03.155006378 -0800',
    differsOnFollow: true,
    rawValue: '(absent from struct stat; statx returns stx_btime)',
    meaning: 'Creation time of the symlink inode (via `statx()`).',
  },
} satisfies Record<string, StatFieldInfo>

const SYMLINK_TARGET_FIELDS = {
  ...HOSTS_FIELDS,
  file: {
    ...HOSTS_FIELDS.file,
    display: '/etc/os-release',
    differsOnFollow: true,
    meaning:
      'With `-L`, `stat` still prints the pathname you passed, but every metadata field below comes from the target (`../usr/lib/os-release`).',
    note: 'This matches the `stat()` system call, which dereferences symbolic links automatically.',
  },
  size: {
    ...HOSTS_FIELDS.size,
    display: '713',
    differsOnFollow: true,
    rawValue: '713 bytes',
    meaning:
      'The byte size of the target regular file `/usr/lib/os-release`, not the 21-byte link string.',
  },
  ftype: {
    ...HOSTS_FIELDS.ftype,
    display: 'regular file',
    differsOnFollow: true,
    rawValue: 'st_mode & S_IFMT == S_IFREG (0100000)',
    meaning: 'Following the symlink lands on a regular file, so `S_ISREG(sb.st_mode)` is true.',
    note: 'If the link were dangling (pointing to a missing target), `stat()` would fail with `ENOENT`, whereas `lstat()` would still succeed.',
  },
  inode: {
    ...HOSTS_FIELDS.inode,
    display: '348470',
    differsOnFollow: true,
    rawValue: '348470',
    meaning: "The target file's inode number — different from the symlink's own inode (`348474`).",
  },
  mode: {
    ...HOSTS_FIELDS.mode,
    display: '(0644/-rw-r--r--)',
    differsOnFollow: true,
    rawValue: '0100644 octal (0x81a4); low 12 bits = 0644',
    meaning: 'The real permissions (`0644`) enforced when a process opens `/etc/os-release`.',
  },
  atime: {
    ...HOSTS_FIELDS.atime,
    display: '2026-11-24 19:14:43.433041727 -0800',
    differsOnFollow: true,
    rawValue: '{ tv_sec = 1795576483, tv_nsec = 433041727 }',
    meaning: 'Last access time of the target file `/usr/lib/os-release`.',
  },
  mtime: {
    ...HOSTS_FIELDS.mtime,
    display: '2026-10-22 17:00:00.000000000 -0700',
    rawValue: '{ tv_sec = 1792713600, tv_nsec = 0 }',
    meaning: 'Last content modification time of `/usr/lib/os-release`.',
  },
  ctime: {
    ...HOSTS_FIELDS.ctime,
    display: '2026-11-15 00:34:03.152006379 -0800',
    differsOnFollow: true,
    rawValue: '{ tv_sec = 1794731643, tv_nsec = 152006379 }',
    meaning: "Status change time of the target file's inode.",
  },
  birth: {
    ...HOSTS_FIELDS.birth,
    display: '2026-11-15 00:34:03.151006379 -0800',
    differsOnFollow: true,
    rawValue: '(absent from struct stat; statx returns stx_btime)',
    meaning: 'Creation time of the target file (via `statx()`).',
  },
} satisfies Record<string, StatFieldInfo>

const DEV_NULL_FIELDS = {
  ...HOSTS_FIELDS,
  file: {
    ...HOSTS_FIELDS.file,
    display: '/dev/null',
    meaning: 'Path to the null character device special file.',
  },
  size: {
    ...HOSTS_FIELDS.size,
    display: '0',
    rawValue: '0 bytes',
    meaning: 'Device special files hold no data blocks on disk, so `st_size` is 0.',
    note: 'POSIX leaves `st_size` meaningful chiefly for regular files and symbolic links.',
  },
  blocks: {
    ...HOSTS_FIELDS.blocks,
    display: '0',
    rawValue: '0  (0 × 512 B = 0 B allocated)',
    meaning:
      'Zero storage blocks allocated: `/dev/null` is an inode that routes I/O to a kernel driver, not disk storage.',
  },
  ftype: {
    ...HOSTS_FIELDS.ftype,
    display: 'character special file',
    rawValue: 'st_mode & S_IFMT == S_IFCHR (0020000)',
    meaning:
      'A character device file (`S_ISCHR(sb.st_mode)` is true). That is why `stat` adds the `Device type:` field on line 3.',
    note: 'Character and block special files are the only file types where `st_rdev` carries a device ID.',
  },
  device: {
    ...HOSTS_FIELDS.device,
    display: '0,9',
    rawValue: 'major(st_dev) = 0, minor(st_dev) = 9',
    meaning:
      'The filesystem that *holds* the `/dev/null` inode (`devtmpfs`, an in-memory virtual filesystem, so major 0).',
    note: 'Do not confuse `st_dev` (where the inode lives) with `st_rdev` (the device that this special file represents).',
  },
  inode: {
    ...HOSTS_FIELDS.inode,
    display: '4',
    rawValue: '4',
    meaning: 'Inode number 4 inside the `devtmpfs` filesystem mounted on `/dev`.',
  },
  rdev: {
    id: 'rdev',
    label: 'Device type',
    display: '1,3',
    structField: 'st_rdev',
    cType: 'dev_t',
    header: '<sys/stat.h>, <sys/sysmacros.h>',
    rawValue: 'major(st_rdev) = 1, minor(st_rdev) = 3',
    origin: 'inode',
    originLabel: 'Inode metadata (meaningful only for char/block devices)',
    meaning:
      'The device *represented* by this inode: major 1 identifies the memory-device driver class; minor 3 selects `/dev/null`.',
    note: 'Regular files and directories do not print `Device type:` because `st_rdev` is meaningful only when `S_ISCHR` or `S_ISBLK` is true.',
  },
  mode: {
    ...HOSTS_FIELDS.mode,
    display: '(0666/crw-rw-rw-)',
    rawValue: '0020666 octal (0x21b6); low 12 bits = 0666',
    meaning:
      'Leading `c` for character device, plus read and write for everyone so any process can discard output to `/dev/null`.',
  },
  atime: {
    ...HOSTS_FIELDS.atime,
    display: '2026-11-24 12:41:48.758530952 -0800',
    rawValue: '{ tv_sec = 1795552908, tv_nsec = 758530952 }',
  },
  mtime: {
    ...HOSTS_FIELDS.mtime,
    display: '2026-11-24 12:41:48.758530952 -0800',
    rawValue: '{ tv_sec = 1795552908, tv_nsec = 758530952 }',
  },
  ctime: {
    ...HOSTS_FIELDS.ctime,
    display: '2026-11-24 12:41:48.758530952 -0800',
    rawValue: '{ tv_sec = 1795552908, tv_nsec = 758530952 }',
  },
  birth: {
    ...HOSTS_FIELDS.birth,
    display: '2026-11-24 12:41:44.285000000 -0800',
    rawValue: '(absent from struct stat; statx returns stx_btime)',
  },
} satisfies Record<string, StatFieldInfo>

const STANDARD_LINES: StatSample['lines'] = [
  { prefix: '  File: ', tokens: [{ fieldId: 'file' }] },
  {
    prefix: '  Size: ',
    tokens: [
      { fieldId: 'size' },
      { fieldId: 'blocks', prefix: '  Blocks: ' },
      { fieldId: 'blksize', prefix: '  IO Block: ' },
      { fieldId: 'ftype', prefix: '  ' },
    ],
  },
  {
    prefix: 'Device: ',
    tokens: [
      { fieldId: 'device' },
      { fieldId: 'inode', prefix: '  Inode: ' },
      { fieldId: 'links', prefix: '  Links: ' },
    ],
  },
  {
    prefix: 'Access: ',
    tokens: [
      { fieldId: 'mode' },
      { fieldId: 'uid', prefix: '  Uid: ' },
      { fieldId: 'gid', prefix: '  Gid: ' },
    ],
  },
  { prefix: 'Access: ', tokens: [{ fieldId: 'atime' }] },
  { prefix: 'Modify: ', tokens: [{ fieldId: 'mtime' }] },
  { prefix: 'Change: ', tokens: [{ fieldId: 'ctime' }] },
  { prefix: ' Birth: ', tokens: [{ fieldId: 'birth' }] },
]

const DEV_LINES: StatSample['lines'] = [
  at(STANDARD_LINES, 0),
  at(STANDARD_LINES, 1),
  {
    prefix: 'Device: ',
    tokens: [
      { fieldId: 'device' },
      { fieldId: 'inode', prefix: '  Inode: ' },
      { fieldId: 'links', prefix: '  Links: ' },
      { fieldId: 'rdev', prefix: '  Device type: ' },
    ],
  },
  ...STANDARD_LINES.slice(3),
]

export const STAT_SAMPLES: Record<StatSampleId, StatSample> = {
  hosts: {
    id: 'hosts',
    tabLabel: '/etc/hosts (regular)',
    command: '$ stat /etc/hosts',
    syscallLabel: 'stat() or lstat() — same result for a non-link',
    summary: 'Real output from a regular file on Linux (SELinux Context line omitted).',
    fields: HOSTS_FIELDS,
    lines: STANDARD_LINES,
  },
  'os-release-link': {
    id: 'os-release-link',
    tabLabel: '/etc/os-release (symlink)',
    command: '$ stat /etc/os-release',
    syscallLabel: 'lstat() — inspects the link itself (stat command default)',
    summary:
      "Real output for a symbolic link without -L: every highlighted field belongs to the link's own inode.",
    fields: SYMLINK_LINK_FIELDS,
    lines: STANDARD_LINES,
  },
  'os-release-target': {
    id: 'os-release-target',
    tabLabel: '/etc/os-release (symlink)',
    command: '$ stat -L /etc/os-release',
    syscallLabel: 'stat() — follows the link to ../usr/lib/os-release',
    summary:
      "Real output for the same symlink with -L: highlighted fields switched to the target file's inode.",
    fields: SYMLINK_TARGET_FIELDS,
    lines: STANDARD_LINES,
  },
  'dev-null': {
    id: 'dev-null',
    tabLabel: '/dev/null (char device)',
    command: '$ stat /dev/null',
    syscallLabel: 'stat() or lstat() — special file exposes st_rdev',
    summary:
      'Real output for a character device: notice both Device (st_dev) and Device type (st_rdev).',
    fields: DEV_NULL_FIELDS,
    lines: DEV_LINES,
  },
}
