/**
 * Five-step annotated walkthrough of the `lstat()` example program design
 * from `stat(2)` (EXAMPLES) and the book (pp. 274–276).
 *
 * Each step holds a short excerpt (at most 12 lines), key annotations, and the
 * real output lines produced for `/etc/os-release` (symlink) vs `/etc/hosts`
 * (regular file).
 */

export interface WalkthroughStep {
  id: string
  shortTitle: string
  title: string
  sourceLabel: string
  excerpt: string
  annotations: { what: string; why: string }[]
  outputRegular: string
  outputSymlink: string
  pitfall?: string
}

export const WALKTHROUGH_STEPS: WalkthroughStep[] = [
  {
    id: 'call',
    shortTitle: '1. Call lstat()',
    title: 'Fetch metadata without following a final symlink',
    sourceLabel: 'book pp. 274–275',
    excerpt: `struct stat sb;

if (argc != 2) {
    fprintf(stderr, "Usage: %s <pathname>\\n", argv[0]);
    exit(EXIT_FAILURE);
}
if (lstat(argv[1], &sb) == -1) {
    perror("lstat");
    exit(EXIT_FAILURE);
}`,
    annotations: [
      {
        what: 'struct stat sb;',
        why: 'Allocates the buffer on the stack; the kernel fills it when `lstat()` succeeds.',
      },
      {
        what: 'lstat(argv[1], &sb) == -1',
        why: 'Inspects the link itself when `argv[1]` is a symlink (matching `stat` without `-L`), and always checks `-1` before touching `sb`.',
      },
      {
        what: 'perror("lstat")',
        why: 'Translates `errno` (such as `ENOENT` or `EACCES`) into a human-readable message.',
      },
    ],
    outputRegular: "(succeeds: sb now holds /etc/hosts's inode)",
    outputSymlink: "(succeeds: sb holds /etc/os-release's own symlink inode, not its target)",
  },
  {
    id: 'dev',
    shortTitle: '2. Split st_dev',
    title: 'Decompose the device ID with major() and minor()',
    sourceLabel: 'book p. 275',
    excerpt: `#include <sys/sysmacros.h>  /* major(), minor() */
#include <stdint.h>         /* uintmax_t */

printf("ID of containing device:  [%jx,%jx]\\n",
       (uintmax_t) major(sb.st_dev),
       (uintmax_t) minor(sb.st_dev));`,
    annotations: [
      {
        what: '#include <sys/sysmacros.h>',
        why: 'Since glibc 2.28, `<sys/types.h>` no longer exposes `major()` and `minor()`; `<sys/sysmacros.h>` is required.',
      },
      {
        what: '(uintmax_t) + %jx',
        why: 'The `j` length modifier tells `printf()` the argument has type `intmax_t` or `uintmax_t`, printing major and minor in hex.',
      },
    ],
    outputRegular: 'ID of containing device:  [0,28]   (decimal 0,40)',
    outputSymlink: 'ID of containing device:  [0,28]   (decimal 0,40)',
  },
  {
    id: 'type',
    shortTitle: '3. Mask file type',
    title: 'Switch on (sb.st_mode & S_IFMT) across all seven types',
    sourceLabel: 'book p. 275',
    excerpt: `switch (sb.st_mode & S_IFMT) {
case S_IFBLK:  printf("block device\\n");     break;
case S_IFCHR:  printf("character device\\n"); break;
case S_IFDIR:  printf("directory\\n");        break;
case S_IFIFO:  printf("FIFO/pipe\\n");        break;
case S_IFLNK:  printf("symlink\\n");          break;
case S_IFREG:  printf("regular file\\n");     break;
case S_IFSOCK: printf("socket\\n");           break;
default:       printf("unknown?\\n");         break;
}`,
    annotations: [
      {
        what: 'sb.st_mode & S_IFMT',
        why: 'Zeroes the low 12 mode bits so only the top 4 file-type bits reach the `switch`.',
      },
      {
        what: 'case S_IFSOCK:',
        why: "All seven POSIX file types appear here — including `S_IFSOCK` (`0140000`), which the book's earlier mask list on p. 271 omitted.",
      },
      {
        what: 'Why switch here instead of S_IS*()?',
        why: 'A single `if` test is cleaner with `S_ISDIR(m)`, while a 7-way dispatch is compact as a `switch` on `S_IFMT`.',
      },
    ],
    outputRegular: 'File type:                regular file',
    outputSymlink: 'File type:                symlink',
  },
  {
    id: 'casts',
    shortTitle: '4. Print fields safely',
    title: 'Cast system data types to uintmax_t / intmax_t',
    sourceLabel: 'stat(2) EXAMPLES (cf. book pp. 275–276)',
    excerpt: `/* Current stat(2) EXAMPLES (adds casts omitted on book p. 275) */
printf("I-node number:            %ju\\n", (uintmax_t) sb.st_ino);
printf("Mode:                     %jo (octal)\\n", (uintmax_t) sb.st_mode);
printf("Link count:               %ju\\n", (uintmax_t) sb.st_nlink);
printf("Ownership:                UID=%ju   GID=%ju\\n",
       (uintmax_t) sb.st_uid, (uintmax_t) sb.st_gid);
printf("Preferred I/O block size: %jd bytes\\n", (intmax_t) sb.st_blksize);
printf("File size:                %jd bytes\\n", (intmax_t) sb.st_size);
printf("Blocks allocated:         %jd\\n", (intmax_t) sb.st_blocks);`,
    annotations: [
      {
        what: 'Explicit (uintmax_t) / (intmax_t) casts',
        why: 'System data types (`ino_t`, `off_t`, `uid_t`, …) have no fixed width or dedicated `printf` specifier across platforms; widening to `intmax_t`/`uintmax_t` with `%jd`/`%ju`/`%jo` is always portable.',
      },
      {
        what: 'Mode printed in octal',
        why: 'This example leaves `st_mode` as raw octal (`100644` or `120777`) rather than building an `ls -l` string like `-rw-r--r--`.',
      },
    ],
    outputRegular: `I-node number:            2173
Mode:                     100644 (octal)
Link count:               1
Ownership:                UID=0   GID=0
Preferred I/O block size: 4096 bytes
File size:                384 bytes
Blocks allocated:         8`,
    outputSymlink: `I-node number:            348474
Mode:                     120777 (octal)
Link count:               1
Ownership:                UID=0   GID=0
Preferred I/O block size: 4096 bytes
File size:                21 bytes
Blocks allocated:         8`,
    pitfall:
      "The excerpt above is the updated `stat(2)` `EXAMPLES` code. The book's listing on p. 275 drops the `(uintmax_t)` cast on `sb.st_ino` (and uses `%o` for `sb.st_mode`), and p. 276 claims dropping the casts only requires `%l` — which fails wherever a type is `unsigned int` (like `uid_t`) or 64-bit `long long` on a 32-bit platform.",
  },
  {
    id: 'times',
    shortTitle: '5. Timestamps & gap',
    title: "Format the three struct stat timestamps — and spot what's missing",
    sourceLabel: 'book pp. 275–278',
    excerpt: `/* Uses backward-compatibility macros (whole seconds only):
   sb.st_ctime expands to sb.st_ctim.tv_sec, etc. */
printf("Last status change:       %s", ctime(&sb.st_ctime));
printf("Last file access:         %s", ctime(&sb.st_atime));
printf("Last file modification:   %s", ctime(&sb.st_mtime));`,
    annotations: [
      {
        what: 'sb.st_ctime, sb.st_atime, sb.st_mtime',
        why: 'Legacy macros that read only `.tv_sec`, discarding the nanosecond `.tv_nsec` part.',
      },
      {
        what: 'ctime() vs localtime_r() + strftime()',
        why: '`ctime()` produces a fixed English format with a trailing `\\n` (not locale-aware like `strftime()`), returns a shared static buffer (not thread-safe), and is marked obsolescent in POSIX.1-2008 and C23.',
      },
      {
        what: 'Missing: Birth time!',
        why: '`struct stat` has no creation-time member at all. Printing `Birth:` from C requires `statx()` — the next section.',
      },
    ],
    outputRegular: `Last status change:       Sun Nov 15 00:08:46 2026
Last file access:         Tue Nov 24 18:43:34 2026
Last file modification:   Thu Jul 16 17:00:00 2026`,
    outputSymlink: `Last status change:       Sun Nov 15 00:34:03 2026
Last file access:         Tue Nov 24 18:45:27 2026
Last file modification:   Thu Oct 22 17:00:00 2026`,
  },
]
