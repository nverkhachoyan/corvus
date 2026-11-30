/**
 * Pure model for decoding and encoding the 16-bit POSIX / Linux `st_mode`
 * field: 4-bit file type (S_IFMT = 0170000), 3-bit special flags
 * (S_ISUID/S_ISGID/S_ISVTX = 07000), and 9-bit owner/group/other rwx
 * permissions (0777).
 *
 * Constants match <sys/stat.h> / inode(7) / sys_stat.h(0p).
 */

import { at } from '../kit/lookup.ts'
export interface FileTypeDef {
  id: string
  label: string
  shortLabel: string
  ifMacro: string
  isMacro: string
  /** Value in bits 15..12 shifted in place (octal S_IF* constant). */
  value: number
  /** Leading character in `ls -l` output. */
  lsChar: string
  /** Octal string of the S_IF* constant. */
  octalConst: string
}

export const FILE_TYPES: FileTypeDef[] = [
  {
    id: 'reg',
    label: 'Regular file',
    shortLabel: 'Regular',
    ifMacro: 'S_IFREG',
    isMacro: 'S_ISREG(m)',
    value: 0o100000,
    lsChar: '-',
    octalConst: '0100000',
  },
  {
    id: 'dir',
    label: 'Directory',
    shortLabel: 'Directory',
    ifMacro: 'S_IFDIR',
    isMacro: 'S_ISDIR(m)',
    value: 0o040000,
    lsChar: 'd',
    octalConst: '0040000',
  },
  {
    id: 'lnk',
    label: 'Symbolic link',
    shortLabel: 'Symlink',
    ifMacro: 'S_IFLNK',
    isMacro: 'S_ISLNK(m)',
    value: 0o120000,
    lsChar: 'l',
    octalConst: '0120000',
  },
  {
    id: 'chr',
    label: 'Character device',
    shortLabel: 'Char dev',
    ifMacro: 'S_IFCHR',
    isMacro: 'S_ISCHR(m)',
    value: 0o020000,
    lsChar: 'c',
    octalConst: '0020000',
  },
  {
    id: 'blk',
    label: 'Block device',
    shortLabel: 'Block dev',
    ifMacro: 'S_IFBLK',
    isMacro: 'S_ISBLK(m)',
    value: 0o060000,
    lsChar: 'b',
    octalConst: '0060000',
  },
  {
    id: 'fifo',
    label: 'FIFO (named pipe)',
    shortLabel: 'FIFO',
    ifMacro: 'S_IFIFO',
    isMacro: 'S_ISFIFO(m)',
    value: 0o010000,
    lsChar: 'p',
    octalConst: '0010000',
  },
  {
    id: 'sock',
    label: 'Socket',
    shortLabel: 'Socket',
    ifMacro: 'S_IFSOCK',
    isMacro: 'S_ISSOCK(m)',
    value: 0o140000,
    lsChar: 's',
    octalConst: '0140000',
  },
]

export type BitGroup = 'type' | 'special' | 'owner' | 'group' | 'other'

export interface ModeBitDef {
  /** Bit index from 15 (MSB) down to 0 (LSB). */
  bit: number
  mask: number
  group: BitGroup
  short: string
  macro: string
  desc: string
}

export const MODE_BITS: ModeBitDef[] = [
  {
    bit: 15,
    mask: 1 << 15,
    group: 'type',
    short: 'T3',
    macro: 'S_IFMT',
    desc: 'File type bit 3 (octal digit 6: 0100000)',
  },
  {
    bit: 14,
    mask: 1 << 14,
    group: 'type',
    short: 'T2',
    macro: 'S_IFMT',
    desc: 'File type bit 2 (0040000)',
  },
  {
    bit: 13,
    mask: 1 << 13,
    group: 'type',
    short: 'T1',
    macro: 'S_IFMT',
    desc: 'File type bit 1 (0020000)',
  },
  {
    bit: 12,
    mask: 1 << 12,
    group: 'type',
    short: 'T0',
    macro: 'S_IFMT',
    desc: 'File type bit 0 (0010000)',
  },
  {
    bit: 11,
    mask: 0o4000,
    group: 'special',
    short: 'suid',
    macro: 'S_ISUID',
    desc: 'Set-user-ID on execution (04000)',
  },
  {
    bit: 10,
    mask: 0o2000,
    group: 'special',
    short: 'sgid',
    macro: 'S_ISGID',
    desc: 'Set-group-ID on exec / directory group inheritance (02000)',
  },
  {
    bit: 9,
    mask: 0o1000,
    group: 'special',
    short: 'vtx',
    macro: 'S_ISVTX',
    desc: 'Sticky bit / restricted deletion flag on directories (01000)',
  },
  {
    bit: 8,
    mask: 0o0400,
    group: 'owner',
    short: 'r',
    macro: 'S_IRUSR',
    desc: 'Owner read (00400)',
  },
  {
    bit: 7,
    mask: 0o0200,
    group: 'owner',
    short: 'w',
    macro: 'S_IWUSR',
    desc: 'Owner write (00200)',
  },
  {
    bit: 6,
    mask: 0o0100,
    group: 'owner',
    short: 'x',
    macro: 'S_IXUSR',
    desc: 'Owner execute / directory search (00100)',
  },
  {
    bit: 5,
    mask: 0o0040,
    group: 'group',
    short: 'r',
    macro: 'S_IRGRP',
    desc: 'Group read (00040)',
  },
  {
    bit: 4,
    mask: 0o0020,
    group: 'group',
    short: 'w',
    macro: 'S_IWGRP',
    desc: 'Group write (00020)',
  },
  {
    bit: 3,
    mask: 0o0010,
    group: 'group',
    short: 'x',
    macro: 'S_IXGRP',
    desc: 'Group execute / directory search (00010)',
  },
  {
    bit: 2,
    mask: 0o0004,
    group: 'other',
    short: 'r',
    macro: 'S_IROTH',
    desc: 'Others read (00004)',
  },
  {
    bit: 1,
    mask: 0o0002,
    group: 'other',
    short: 'w',
    macro: 'S_IWOTH',
    desc: 'Others write (00002)',
  },
  {
    bit: 0,
    mask: 0o0001,
    group: 'other',
    short: 'x',
    macro: 'S_IXOTH',
    desc: 'Others execute / directory search (00001)',
  },
]

export interface ModePreset {
  id: string
  label: string
  sublabel: string
  typeId: string
  /** Low 12 mode bits (0000..07777). */
  permBits: number
}

export const MODE_PRESETS: ModePreset[] = [
  { id: 'tmp', label: '/tmp', sublabel: 'sticky dir', typeId: 'dir', permBits: 0o1777 },
  { id: 'hosts', label: '/etc/hosts', sublabel: 'regular', typeId: 'reg', permBits: 0o0644 },
  { id: 'passwd', label: '/usr/bin/passwd', sublabel: 'setuid', typeId: 'reg', permBits: 0o4755 },
  {
    id: 'write-book',
    label: '/usr/bin/write (book)',
    sublabel: 'setgid',
    typeId: 'reg',
    permBits: 0o2755,
  },
  {
    id: 'team-dir',
    label: 'Shared team dir',
    sublabel: 'setgid dir',
    typeId: 'dir',
    permBits: 0o2775,
  },
  { id: 'symlink', label: '/etc/os-release', sublabel: 'symlink', typeId: 'lnk', permBits: 0o0777 },
  { id: 'dev-null', label: '/dev/null', sublabel: 'char dev', typeId: 'chr', permBits: 0o0666 },
]

export interface DecodedMode {
  fullMode: number
  typeDef: FileTypeDef
  permBits: number
  /** Six-digit octal string with leading 0, e.g. "041777" or "0100644". */
  fullOctal: string
  /** Exact 6 octal digits (bits 15 | 14..12 | 11..9 | 8..6 | 5..3 | 2..0). */
  octalDigits: [number, number, number, number, number, number]
  /** Four-digit chmod octal string, e.g. "1777". */
  chmodOctal: string
  /** Hex string, e.g. "0x43ff". */
  hex: string
  /** 10-character ls -l string split into typed characters for colouring. */
  lsChars: { ch: string; group: BitGroup; specialFlag?: boolean }[]
  lsString: string
  /** List of active C permission/special masks. */
  activeMasks: string[]
  /** Plain-English kernel effect notes for the active special bits + type. */
  notes: string[]
}

export function getFileType(typeId: string): FileTypeDef {
  return FILE_TYPES.find((t) => t.id === typeId) ?? at(FILE_TYPES, 0)
}

export function decodeMode(typeId: string, permBitsRaw: number): DecodedMode {
  const typeDef = getFileType(typeId)
  const permBits = permBitsRaw & 0o7777
  const fullMode = typeDef.value | permBits

  const d5 = (fullMode >>> 15) & 0x1
  const d4 = (fullMode >>> 12) & 0x7
  const d3 = (fullMode >>> 9) & 0x7
  const d2 = (fullMode >>> 6) & 0x7
  const d1 = (fullMode >>> 3) & 0x7
  const d0 = fullMode & 0x7

  const fullOctal = `0${fullMode.toString(8).padStart(6, '0')}`
  const chmodOctal = permBits.toString(8).padStart(4, '0')
  const hex = `0x${fullMode.toString(16).padStart(4, '0')}`

  const suid = Boolean(permBits & 0o4000)
  const sgid = Boolean(permBits & 0o2000)
  const vtx = Boolean(permBits & 0o1000)

  const uR = Boolean(permBits & 0o0400)
  const uW = Boolean(permBits & 0o0200)
  const uX = Boolean(permBits & 0o0100)
  const gR = Boolean(permBits & 0o0040)
  const gW = Boolean(permBits & 0o0020)
  const gX = Boolean(permBits & 0o0010)
  const oR = Boolean(permBits & 0o0004)
  const oW = Boolean(permBits & 0o0002)
  const oX = Boolean(permBits & 0o0001)

  const uExecCh = suid ? (uX ? 's' : 'S') : uX ? 'x' : '-'
  const gExecCh = sgid ? (gX ? 's' : 'S') : gX ? 'x' : '-'
  const oExecCh = vtx ? (oX ? 't' : 'T') : oX ? 'x' : '-'

  const lsChars: DecodedMode['lsChars'] = [
    { ch: typeDef.lsChar, group: 'type' },
    { ch: uR ? 'r' : '-', group: 'owner' },
    { ch: uW ? 'w' : '-', group: 'owner' },
    { ch: uExecCh, group: 'owner', specialFlag: suid },
    { ch: gR ? 'r' : '-', group: 'group' },
    { ch: gW ? 'w' : '-', group: 'group' },
    { ch: gExecCh, group: 'group', specialFlag: sgid },
    { ch: oR ? 'r' : '-', group: 'other' },
    { ch: oW ? 'w' : '-', group: 'other' },
    { ch: oExecCh, group: 'other', specialFlag: vtx },
  ]

  const activeMasks: string[] = []
  if (suid) activeMasks.push('S_ISUID')
  if (sgid) activeMasks.push('S_ISGID')
  if (vtx) activeMasks.push('S_ISVTX')

  if ((permBits & 0o700) === 0o700) activeMasks.push('S_IRWXU')
  else {
    if (uR) activeMasks.push('S_IRUSR')
    if (uW) activeMasks.push('S_IWUSR')
    if (uX) activeMasks.push('S_IXUSR')
  }
  if ((permBits & 0o070) === 0o070) activeMasks.push('S_IRWXG')
  else {
    if (gR) activeMasks.push('S_IRGRP')
    if (gW) activeMasks.push('S_IWGRP')
    if (gX) activeMasks.push('S_IXGRP')
  }
  if ((permBits & 0o007) === 0o007) activeMasks.push('S_IRWXO')
  else {
    if (oR) activeMasks.push('S_IROTH')
    if (oW) activeMasks.push('S_IWOTH')
    if (oX) activeMasks.push('S_IXOTH')
  }

  const notes: string[] = []
  if (typeDef.id === 'lnk') {
    notes.push(
      "On Linux, symbolic link permission bits are always 0777, cannot be changed, and are ignored during access checks (the target file's permissions apply instead).",
    )
  }
  if (suid) {
    if (typeDef.id === 'reg') {
      if (uX) {
        notes.push(
          "S_ISUID on a regular file: when executed, sets the process's effective UID to the file's owner (unless restricted by nosuid, ptrace, or no_new_privs).",
        )
      } else {
        const anyExec = gX || oX
        notes.push(
          anyExec
            ? 'Uppercase S: S_ISUID is set without owner execute (S_IXUSR). Execute permission is checked separately for whoever runs the file, so a class with x still triggers setuid on execve().'
            : 'Uppercase S: S_ISUID is set without owner execute (S_IXUSR). Here no class (owner, group or others) has execute permission, so nobody can run the file.',
        )
      }
    } else if (typeDef.id === 'dir') {
      notes.push('S_ISUID is ignored on directories in Linux.')
    } else {
      notes.push('S_ISUID has no execution effect on this non-regular file type.')
    }
  }
  if (sgid) {
    if (typeDef.id === 'dir') {
      notes.push(
        gX
          ? "S_ISGID on a directory: new files created here inherit this directory's group ID, and new subdirectories also inherit the S_ISGID bit."
          : 'Uppercase S on a directory: S_ISGID is set without group search (S_IXGRP), so group members cannot traverse into the directory.',
      )
    } else if (typeDef.id === 'reg') {
      notes.push(
        gX
          ? "S_ISGID on an executable file: running it sets the process's effective GID to the file's group (unless restricted by nosuid, ptrace, or no_new_privs)."
          : 'Uppercase S on a regular file (S_ISGID without S_IXGRP): inode(7) documents this combination as indicating mandatory file/record locking, which Linux removed in version 5.15.',
      )
    }
  }
  if (vtx) {
    if (typeDef.id === 'dir') {
      notes.push(
        oX
          ? "S_ISVTX on a directory (restricted deletion): entries inside can only be deleted or renamed by the entry's owner, the directory's owner, or a privileged process."
          : 'Uppercase T on a directory: sticky bit is set, but others lack search permission (S_IXOTH), so others cannot traverse into the directory.',
      )
    } else {
      notes.push(
        'S_ISVTX on a non-directory: historically asked Unix to keep the text image on swap; Linux ignores the sticky bit on regular files.',
      )
    }
  }
  if (notes.length === 0) {
    notes.push(
      typeDef.id === 'dir'
        ? 'Directory with standard rwx permissions: read lists names, write creates/deletes entries, execute (search) lets processes traverse through the directory.'
        : 'Standard permissions with no special bits set.',
    )
  }

  return {
    fullMode,
    typeDef,
    permBits,
    fullOctal,
    octalDigits: [d5, d4, d3, d2, d1, d0],
    chmodOctal,
    hex,
    lsChars,
    lsString: lsChars.map((c) => c.ch).join(''),
    activeMasks,
    notes,
  }
}

/** Parse a 1–4 digit octal string (e.g. "755" or "1777"). Returns null if invalid. */
export function parseChmodOctal(raw: string): number | null {
  const cleaned = raw.trim()
  if (!/^[0-7]{1,4}$/.test(cleaned)) return null
  return parseInt(cleaned, 8)
}
