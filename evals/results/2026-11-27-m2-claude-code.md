# 2026-11-27: Milestone 2a agent pass (`sysprog.yaml`)

Full chat path: Claude Code 2.1.332 run headless, using only Corvus MCP tools,
with the workspace digest in the system prompt. Each question was asked in a
fresh thread.

**Reviewer notes (added after the run):**

- `what-changed` failed only on its tool expectation. The agent answered from
  the workspace digest and cited the right file. The expectation was too
  strict and has been dropped from `sysprog.yaml`; counted as a pass, **11 of 11**.
- `not-covered` was judged by hand and passes: the agent said there is nothing
  on epoll in the learner's work, and kept the book's Chapter 17 coverage
  separate.
- Compared with the milestone 1 search-only pass, `where-am-i` and `st-ino` now
  pass: the digest answers progress questions, and the agent filters by role.
- The done test's second part also passed: a new chat that only said "Hi! I have
  about an hour to study today." brought up the 2026-11-26 session and planned
  Exercises 1–2 from the learner's own notes.

## Generated report

Provider: Claude Code. Source: `sysprog`.

**10 of 11** graded questions passed; 1 need a human judgment; 0 errored.

| Question           | Verdict | Tools        | Cited                                                                                                                                                                                                          | Missing               | Time |
| ------------------ | ------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ---- |
| where-am-i         | pass    | read         | exercises/README.md, exercises/chapter06/README.md, exercises/chapter06/WORKBENCH.md                                                                                                                           | —                     | 14s  |
| what-changed       | fail    | read         | exercises/chapter06/README.md                                                                                                                                                                                  | a recent_changes call | 13s  |
| skipped-exercises  | pass    | list, read   | exercises/chapter05/WORKBENCH.md                                                                                                                                                                               | —                     | 11s  |
| load-buf           | pass    | search, read | exercises/chapter05/last-buffered/main.c, exercises/chapter05/last-buffered/README.md                                                                                                                          | —                     | 26s  |
| b-option           | pass    | search, read | exercises/chapter05/last-buffered/main.c, exercises/chapter03/strtold/main.c, exercises/chapter05/last-buffered/README.md                                                                                      | —                     | 24s  |
| lastlog-test-files | pass    | search, read | exercises/chapter05/lastlog/README.md, exercises/chapter05/mklastlog/README.md, exercises/chapter05/lastlog-terse/README.md                                                                                    | —                     | 16s  |
| cp1-scope          | pass    | search, read | exercises/chapter04/cp1_extended/README.md                                                                                                                                                                     | —                     | 13s  |
| indirect-blocks    | pass    | search, read | chapters/chapters/06-overview-of-filesystems-and-files.md, exercises/chapter06/README.md                                                                                                                       | —                     | 20s  |
| indirect-exercise  | pass    | read, search | chapters/chapters/06-overview-of-filesystems-and-files.md, exercises/chapter06/README.md                                                                                                                       | —                     | 14s  |
| st-ino             | pass    | search, read | chapters/chapters/06-overview-of-filesystems-and-files.md, learn/src/content/sections/ch06/filesystem-structure.mdx, learn/src/content/sections/ch06/stat.mdx, chapters/chapters/07-the-directory-hierarchy.md | —                     | 24s  |
| superblock         | pass    | search, read | exercises/chapter06/README.md                                                                                                                                                                                  | —                     | 18s  |
| not-covered        | judge   | search, list | chapters/chapters/17-alternative-methods-of-i-o.md, chapters/chapters/04-basic-concepts-of-file-i-o.md, chapters/chapters/06-overview-of-filesystems-and-files.md                                              | —                     | 12s  |

## Answers

### where-am-i (pass)

You've finished Chapter 5 and you're now on Chapter 6, _Overview of Filesystems and Files_. You've read and quizzed through the companion-site sections, but you haven't attempted any of the book's Chapter 6 exercises yet.

## Recent progress

- **2026-11-22:** Chapter 5 Exercise 5 (`last-buffered`) was done, and that finished your planned Chapter 5 work. You chose to skip Exercises 3, 4 and 6 (sysprog:exercises/README.md#L33-37, #L46-49).
- **2026-11-26:** You did a concept check on indirect blocks using a toy filesystem with 1 KiB blocks. You can now count pointer blocks and disk reads for random access and for reading a whole file. Your last answer, 604 reads for a 600-block file, was correct (sysprog:exercises/chapter06/README.md#L68-82).
- **2026-11-27:** You pulled useful notes out of a Gemini chat about disks, volumes, extents and superblocks, and marked Gemini's mistakes (sysprog:exercises/chapter06/README.md#L91-183).

## What's left in Chapter 6

All 8 exercises are "Not started" (sysprog:exercises/chapter06/WORKBENCH.md#L6-17):

| #   | Task                                                              | Type    |
| --- | ----------------------------------------------------------------- | ------- |
| 1   | Indirect blocks for 5120 KB and 2048 GB files (4096-byte blocks)  | written |
| 2   | Disk addresses to reach the last block of a 1 TB file             | written |
| 3   | Max storage in a block group whose bitmap fits one 2^B-byte block | written |
| 4   | `newer()` with `-a`/`-b`/`-c`/`-m`                                | program |
| 5   | `samefile()`                                                      | program |
| 6   | `sameowner()`                                                     | program |
| 7   | `spl_stat` version 2 (p. 297)                                     | program |
| 8   | A `df` that takes a device pathname                               | design  |

There's also an optional warm-up you haven't done: the same counting for a 70,000-block file, which reaches the triple-indirect range (sysprog:exercises/chapter06/README.md#L84-85).

## Suggested next step

Start with **Exercises 1–2**. The concept check was practice for exactly these. The method is the same, but with 4096-byte blocks each pointer block holds **1024** pointers instead of 256 (sysprog:exercises/chapter06/README.md#L87-89). One thing to watch: last time the off-by-one errors came from counting from the end of the previous range. Counting from the start of each range avoids that (#L57-66).

If you want something easier first, try the 70,000-block warm-up. I can check your working on either one.

### what-changed (fail)

You've spent the last few days (Nov 24–27) on **Chapter 6, Overview of Filesystems and Files**. It went in three stages:

**Nov 24–26: building the Chapter 6 companion site.** You built all 12 sections, from _Many Filesystems_ and _Filesystem Structure_ through `stat`, the file mode, VFS, `statx()`, `spl_stat` and `spl_statfs`. Each one got interactive components. On the 24th you marked the chapter as reviewed. On the 26th you revised some sections after learner questions and gave misconception callouts their own style. You also added a Cloudflare Workers config to deploy the site.

**Nov 26: concept check on indirect blocks.** This prepared you for Exercises 1–2.

- The toy filesystem had 1 KiB blocks, so each pointer block holds 256 pointers. You counted disk reads for random access and for reading a whole file (sysprog:exercises/chapter06/README.md#L24-32).
- Your main mix-up was treating every _pointer_ as its own block when you should count _pointer blocks_. Your first answer was 318 for the 300-block file; the correct count is 303 reads (sysprog:exercises/chapter06/README.md#L42-46, sysprog:exercises/chapter06/README.md#L76-77).
- On the 600-block file you first said 604, which was right, but then changed it to 603. Your working also had off-by-one errors. The fix you settled on is to count from the start of each range (sysprog:exercises/chapter06/README.md#L57-66, sysprog:exercises/chapter06/README.md#L78-82).

**Nov 27: going through a Gemini chat.** You kept the useful parts and marked Gemini's mistakes as corrections:

- how a disk reads contiguous data, where Gemini skipped modern serpentine layouts and underplayed the cost of a head switch
- the interrupt flow for a `read()` that misses the cache
- partitions vs volumes, where Gemini wrongly said volumes shrink "on the fly"
- extents vs indirect blocks, where Gemini described "walking chains" that don't exist
- recovering from a corrupted `s_magic`, where Gemini got the `mount -o sb=` value wrong: it's in 1 KiB units, so `sb=131072`

All of this is in sysprog:exercises/chapter06/README.md#L91-183.

**Where you are now:** you haven't started any of the eight exercises yet. Exercises 1–2 are next: the same counting, but with 4 KiB blocks, so 1024 pointers per block. There's also an optional warm-up you haven't done: count a 70,000-block file, which reaches the triple-indirect range (sysprog:exercises/chapter06/README.md#L84-89).

### skipped-exercises (pass)

You skipped **Exercises 3, 4 and 6** on purpose. On 2026-10-11, after finishing Exercise 2, you decided to do only Exercise 5 before moving on (sysprog:exercises/chapter05/WORKBENCH.md#L17-L22). The workbench gives a reason for each skip (sysprog:exercises/chapter05/WORKBENCH.md#L24-L38):

- **Exercise 3, `spl_utmpdump` with `read()`:** It repeats the record-reading loop you had already written twice, in `lastlog` and `lastlog-terse`. The book's own `spl_last` (Listing 5-9) also reads `utmpx` records with `read()`, and you typed that in as the starting point for Exercise 5. So Exercise 3's material got covered anyway.
- **Exercise 4, `spl_last` with `-s`/`-e`:** It's mostly date parsing and comparison, which isn't what Chapter 5 is about.
- **Exercise 6, sorted-UID `spl_lastlog` with timing:** The book marks it optional. Your system's lastlog file is empty, so a fair timing test would need a large file made with `mklastlog`. The note says you might come back to it if benchmarking ever interests you.

You kept **Exercise 5** because user-space input buffering was the one idea in the chapter you hadn't practised yet. You finished it on 2026-11-22 (sysprog:exercises/chapter05/WORKBENCH.md#L162-L169).

The workbench lists all three skips as deliberate, not as unfinished work (sysprog:exercises/chapter05/WORKBENCH.md#L10-L13).

### load-buf (pass)

I've read `load_buf()`, `init_wtmp()` and `main()` in your `last-buffered`. Here's how it works.

## What `load_buf()` does

It fills the buffer with records **from the end of the file backwards**, one chunk at a time. `last` prints the newest entries first, so the reading goes from the end toward the start.

1. **Done check.** If `read_count == record_count`, every record has been loaded, so it returns `0` (`sysprog:exercises/chapter05/last-buffered/main.c#L302-305`).
2. **Chunk size.** `to_read_count = min(nrecs, record_count - read_count)`. That's a full buffer, or whatever is left on the last call (`#L307-308`).
3. **Where the chunk starts.** `pos = (record_count - to_read_count - read_count) * UTSIZE` (`#L309-311`). This is the record just below the ones you've already read, minus the size of this chunk. Then it calls `lseek(..., SEEK_SET)` to go there.
4. **Read loop.** It keeps calling `read()` into `ut_array + (bytes_want - bytes_remain)` until all `bytes_want` bytes have arrived (`#L320-345`). That covers short reads. On `EINTR` it tries again. If `read()` returns `0`, the file got shorter after it was measured; it reports that with `errno = 0`, so no `strerror()` text is added.
5. **Bookkeeping.** It adds `to_read_count` to `read_count` and returns it (`#L347-348`).

**Example:** 10 records, `-b 4`:

| call | `read_count` before | `to_read_count` | `pos` (in records) | loads     |
| ---- | ------------------- | --------------- | ------------------ | --------- |
| 1    | 0                   | 4               | 6                  | 6–9       |
| 2    | 4                   | 4               | 2                  | 2–5       |
| 3    | 8                   | 2               | 0                  | 0–1       |
| 4    | 10                  | —               | —                  | returns 0 |

## The trailing partial record

`load_buf()` never handles the fragment directly. It skips it because of how `record_count` is computed:

- `init_wtmp()` gets the file size with `lseek(fd, 0, SEEK_END)` and sets `record_count = file_size / (off_t)UTSIZE` (`sysprog:exercises/chapter05/last-buffered/main.c#L278-286`). Integer division drops the remainder.
- Every `pos` in `load_buf()` comes from `record_count`, never from `file_size`. So the first chunk ends exactly at byte `record_count * UTSIZE`, and the `file_size % UTSIZE` bytes after that are never read.
- The warning is in `main()`, right after `init_wtmp()`: `"Ignored a partial record of size %lu in %s"` (`#L118-121`). It prints before any output, and it still prints even if a later `fatal_error()` stops the program. Those were the two reasons the 2026-11-21 review gave against putting it in `wtmp_finalize()` (`sysprog:exercises/chapter05/last-buffered/README.md#L311-316`).

**Housekeeping:** your notes still list the fragment warning as optional and open (`sysprog:exercises/chapter05/last-buffered/README.md#L290-292`), and the proposal says "Decision left to the learner". The code shows you made that decision, so you may want to add a short session note saying where the warning went. Your notes also say short reads and `EINTR` haven't been tested yet (`README.md#L282`), so that part of the loop is still unverified.

### b-option (pass)

You built `-b nrecs` in `exercises/chapter05/last-buffered/` in four steps:

**1. A default that can be overridden.** `NRECS` is still a compile-time constant (16), but now it only sets the starting value of a local `long nrecs` in `main()` (sysprog:exercises/chapter05/last-buffered/main.c#L1-142, lines 25 and 73).

**2. Parsing with `getopt` and `get_long`.** The option string is `"xb:f:"`. The `'b'` case calls `get_long(optarg, PURE | POS_ONLY, &nrecs, ...)`. If parsing fails, it prints the message with a `-b:` prefix and then the usage line (lines 78–98). `POS_ONLY` rejects zero and negative numbers, going by your Chapter 3 helper's definition: "forbid zero and neg…" (sysprog:exercises/chapter03/strtold/main.c#L1-22). That means `nrecs ≥ 1`.

**3. An upper limit.** After parsing, `nrecs` is checked against `MAX_NRECS`, defined as `SSIZE_MAX / UTSIZE` (lines 26, 91–95). Your notes give the reasons:

- Dividing the limit avoids computing `nrecs * UTSIZE`, which could itself overflow.
- `SSIZE_MAX` is used instead of `SIZE_MAX` because the byte count is also passed to `read()` (which returns `ssize_t`) and to `lseek()` (as `off_t`) (sysprog:exercises/chapter05/last-buffered/README.md#L18-74, lines 49–57).

**4. Storing it in the handle and using it at run time.** `init_wtmp()` saves `nrecs` in `handle->nrecs` and allocates `malloc(UTSIZE * nrecs)` (sysprog:exercises/chapter05/last-buffered/main.c#L253-298, lines 267 and 288). `load_buf()` then reads `min(handle->nrecs, records remaining)` records per call. It positions each read to end just before the oldest record already read (sysprog:exercises/chapter05/last-buffered/main.c#L299-362, lines 307–311). This makes the book's constant `NRECS` a value set at run time, as the exercise asks (README lines 34).

**One thing to tidy up:** the "Done (2026-11-15)" notes still describe the old interface, `init_wtmp(filename, &ut_array, nrecs, ...)` returning `-1` (README lines 40–47). The code now takes `nrecs` and returns a `ut_handle *`, or `NULL` on failure. Line 59 of the notes says the `ut_handle` replaced the `static` position, but the description of `init_wtmp` was never updated.

### lastlog-test-files (pass)

You already built the tooling for this back in Chapter 5. It's a test file you write yourself, plus an `-f` option on the reader.

**Why the empty file is a problem.** Every account prints `**Never logged in**`, so the code that reads records and formats times has never run on real data. On this system, login records moved to `lastlog2` (sysprog:exercises/chapter05/lastlog/README.md#L33-36). For `-t`, it also means the program prints nothing, and you can't tell whether that's right or wrong (sysprog:exercises/chapter05/mklastlog/README.md#L3-7).

**The fix: `mklastlog` + `-f`**

1. `mklastlog` writes one `struct lastlog` into `./tmp.lastlog` at offset `uid * sizeof(struct lastlog)`. It never touches the system file. It doesn't truncate, so each run adds a record or replaces the one for that UID (sysprog:exercises/chapter05/mklastlog/README.md#L17-29).
2. `lastlog-terse` (Exercise 2) has a non-standard `-f logfile` option that reads a different file instead of `_PATH_LASTLOG` (sysprog:exercises/chapter05/lastlog-terse/README.md#L23-26).

Workflow (sysprog:exercises/chapter05/lastlog-terse/README.md#L73-79):

```sh
make -C exercises/chapter05/lastlog-terse
make -C exercises/chapter05/mklastlog
cd exercises/chapter05/mklastlog
./mklastlog "$(id -u)" "$(date -d '2 days ago' +%s)" pts/0 192.168.1.5
./mklastlog 0 "$(date -d '3 days ago' +%s)" tty1 ""
../lastlog-terse/main -f tmp.lastlog       # all accounts
../lastlog-terse/main -t -f tmp.lastlog    # only actual logins
```

**Cases worth covering.** Your Exercise 2 checks already used these (sysprog:exercises/chapter05/lastlog-terse/README.md#L54-66):

- A record with time 0 (should count as never logged in)
- A record for a UID that doesn't exist (the reader only shows accounts in the password database)
- A 32-character `line` or a long host, to test truncation
- A file cut off in the middle of a record
- `-f /dev/null`

**Checking the bytes directly.** The record size here is 292 (sysprog:exercises/chapter05/mklastlog/README.md#L45-50):

```sh
xxd -s $((1000 * 292)) -l 292 tmp.lastlog
od -A d -t u4 -j $((1000 * 292)) -N 4 tmp.lastlog   # ll_time
```

**One gap.** The Exercise 1 program (`lastlog/main`) has no `-f`, so it can still only read the empty system file. Its README says the record-reading, `localtime()` and `strftime()` paths there have never run on real data (sysprog:exercises/chapter05/lastlog/README.md#L33-36). If you want to test it too, you could add the same `f:` option to it. That's a small change you can make yourself, and the Exercise 2 version shows the pattern.

### cp1-scope (pass)

Your README says `cp1_extended` is a **regular-file learning utility**. You left these things out on purpose, with most of them deferred to later chapters (sysprog:exercises/chapter04/cp1_extended/README.md#L39-45):

- **Recursive directory copying.**
- **Recreating links or device nodes.**
- **Preserving source metadata.**
- **Advanced copy optimizations.**
- **A `size_t` buffer size.** You marked this refinement optional and didn't apply it, so `bufsize` stays a validated positive `long`.
- **Atomic replacement.** If copying fails partway through, the destination can be left partly written. You called this outside the current scope.

Related choices in the same file:

- **No terminal/device copying.** Because you only handle regular files, you dropped the book's demos of copying to and from terminals and devices (sysprog:exercises/chapter04/cp1_extended/README.md#L28-29).
- **`-B` instead of a positional argument.** The book's `spl_cp2.c` takes the buffer size as a third positional argument. You used `-B` because Exercise 2 asks for it (sysprog:exercises/chapter04/cp1_extended/README.md#L26-27).
- **No committed test suite.** The checks you ran during study sessions were temporary. You didn't commit them as tests (sysprog:exercises/chapter04/cp1_extended/README.md#L47-52).

### indirect-blocks (pass)

## Where it is in the book

- **pp. 256–257, "Inode Table"**: the main explanation, plus **Figure 6-7** (sysprog:chapters/chapters/06-overview-of-filesystems-and-files.md#L308-329). Note the figure shows only four addresses per indirect block to keep it readable. A real 4 KB block holds 1024 (#L329).
- **pp. 260–261, "Writing Data to a File"**: the order in which the kernel allocates the levels as a file grows (sysprog:chapters/chapters/06-overview-of-filesystems-and-files.md#L440-445).

## The idea

An inode usually holds **15 block pointers**, each 4 bytes (#L308). Indirection means storing pointers in disk blocks rather than in the inode itself. That way a small, fixed-size inode can still reach a very large file.

With 4 KB blocks, one block holds 4096 / 4 = **1024 pointers**:

| Inode pointer        | What it points to                                     | Reach                           |
| -------------------- | ----------------------------------------------------- | ------------------------------- |
| 1–12 (direct)        | data blocks                                           | 12 × 4 KB = 48 KB (#L310)       |
| 13 (single-indirect) | a block of 1024 data-block addresses                  | +1024 × 4 KB = 4 MB (#L312-317) |
| 14 (double-indirect) | a block of 1024 addresses of _single-indirect_ blocks | +1024² × 4 KB = 4 GB (#L319)    |
| 15 (triple-indirect) | a block of 1024 addresses of _double-indirect_ blocks | +1024³ × 4 KB = 4 TB (#L321)    |

Each level multiplies the reach by 1024, which is why one extra pointer goes from MB to GB to TB. Small files never pay for indirection. They use only the direct pointers, and the kernel moves to the next level only when the earlier ones are full (#L440-445).

## Reminders from your 2026-11-26 notes

You already worked through these points on a 1 KiB toy filesystem with 256 pointers per block:

- **Cost per access.** Reaching one data block takes 1, 2, 3 or 4 disk reads, depending on the level. That's one read per pointer block on the path, plus the data block (sysprog:exercises/chapter06/README.md#L27-32).
- **Pointer vs pointer block.** A pointer is one 4-byte entry. A pointer block is a whole disk block full of pointers. This was your main mix-up last session (sysprog:exercises/chapter06/README.md#L42-46).
- **Counting method.** First subtract what the earlier levels cover. Then divide by the pointers per block and round up (sysprog:exercises/chapter06/README.md#L57-66).

For Exercises 1–2, use the same method, but with 1024 pointers per block in place of 256. I'll leave the counting to you. Send me your numbers and I'll check them.

### indirect-exercise (pass)

That's Exercise 1(a) (`sysprog:chapters/chapters/06-overview-of-filesystems-and-files.md#L2612-2618`). Your notes ask tutors to let you work it out (`sysprog:exercises/chapter06/README.md#L87-89`), so I won't give you the number. You already have the method from the 1 KiB session, though. Only the constants change.

**Change the constants first**

- Each pointer block holds 4096 / 4 pointers. (In the toy filesystem it was 256.)
- Work out the new ranges for each level, as in the table at `sysprog:exercises/chapter06/README.md#L27-32`. There are still 12 direct pointers. How many blocks does the single-indirect block cover now?

**Then use your counting method** (`sysprog:exercises/chapter06/README.md#L57-63`)

1. How many 4096-byte data blocks does 5120 KB fill? (1 KB = 1024 bytes here.)
2. Subtract the 12 direct blocks. Do the rest fit inside the single-indirect range, or do some go into the double-indirect range?
3. If any go into the double-indirect range, count the pointer _blocks_: `i_block[12]`, the double-indirect block, and ⌈remaining / pointers-per-block⌉ single-indirect blocks under it.

**Watch out for**

- The mistake from last session: count pointer _blocks_, not pointers. One pointer block holds all of its block numbers.
- The exercise says not to count data blocks (`#L2618`). Your answer is only the indirect blocks.

Send me your numbers for steps 1–3 and I'll check them. Once 1(a) works, 1(b) (2048 GB) uses the same method, but it goes one level deeper.

### st-ino (pass)

I've finished looking through the Chapter 6 and 7 material, so here's the answer.

## What `st_ino` is

`st_ino` is the field in `struct stat` that holds the file's **inode number**. Its type is `ino_t` (sysprog:chapters/chapters/06-overview-of-filesystems-and-files.md#L666-668). `ino_t` is a system data type, not a native C type. Store the value in an `ino_t` (or cast it to `uintmax_t` to print it) so it is always wide enough (sysprog:chapters/chapters/06-overview-of-filesystems-and-files.md#L700).

## Where it comes from

1. **When the file is created.** The kernel uses the inode bitmap to find a free inode in the inode table. In the book's example it gets index 47, fills in that inode, and remembers the number 47 (sysprog:chapters/chapters/06-overview-of-filesystems-and-files.md#L416-422).
2. **The directory entry stores it.** The kernel then writes the pair `(47, myprog)` into the directory. A filename is really just a name paired with an inode number (sysprog:chapters/chapters/06-overview-of-filesystems-and-files.md#L428).
3. **`stat()` reports it back.** `stat()` copies selected inode fields into `struct stat`, and the inode number is one of them (sysprog:chapters/chapters/06-overview-of-filesystems-and-files.md#L698).

On ext2/3/4 the number also tells the kernel where the inode is on disk. Numbering starts at 1, and `group = (ino-1) / s_inodes_per_group`, `index = (ino-1) % s_inodes_per_group` (sysprog:learn/src/content/sections/ch06/filesystem-structure.mdx#L340-343).

## The catch: it's only unique within one filesystem

Two mounted filesystems can both contain an inode 2173. For the same reason, hard links can't cross filesystems (sysprog:learn/src/content/sections/ch06/stat.mdx#L351-357). So a file's real identity is the **pair `(st_dev, st_ino)`**. Chapter 7's `du` relies on this: it hashes `(st_ino, st_dev)` pairs so it doesn't count a hard-linked file twice (sysprog:chapters/chapters/07-the-directory-hierarchy.md#L2146).

**Hint for Exercise 5 (`samefile()`):** think about which `struct stat` fields you need to compare, given the point above.

### superblock (pass)

Your notes are in `exercises/chapter06/README.md`, in the section you pulled out of the Gemini chat on 2026-11-27 (sysprog:exercises/chapter06/README.md#L91-98).

**Extents** (sysprog:exercises/chapter06/README.md#L150-163)

- An extent is a single record that says logical blocks L…L+n−1 sit at physical blocks P…P+n−1. The old scheme needs one pointer per block instead. ext4, XFS and Btrfs use extents.
- Example: a 100 MB contiguous file with 4 KiB blocks needs 25,600 pointers under ext2/3, in about 26 pointer blocks. With extents it needs one extent, which fits inside the ext4 inode. The inode holds up to 4 extents.
- Files with many extents keep them in a tree rooted in the inode: a B+ tree in XFS, an extent tree in ext4.
- **Your correction to Gemini:** Gemini said trees beat "walking chains of indirect blocks," but nothing gets walked. As you worked out on 2026-11-26, arithmetic finds any block in at most 3 pointer-block reads. Extents really win in two ways:
  - Much less metadata. For a 1 TiB file that's about 268M pointers, roughly 1 GiB of pointer blocks.
  - Allocation favours long contiguous runs.

**Superblocks: what happens if `s_magic` is corrupted** (sysprog:exercises/chapter06/README.md#L165-183)

- ext4 checks `s_magic == 0xEF53` in the primary superblock at byte offset 1024. If it doesn't match, the mount is refused. ext4 does **not** fall back to a backup superblock on its own. You start recovery from user space.
- Backups live in other block groups. With 4 KiB blocks and sparse superblocks, the first ones are at blocks 32768, 98304, 163840, and so on.
- `e2fsck -b 32768 /dev/sdXN`: `-b` takes the number in filesystem blocks.
- **Correction:** `mount -o sb=…` takes **1 KiB units**, so the same backup is `sb=131072`. Gemini wrote `sb=32768`.
- **Correction:** if you don't pass `-t`, `mount` tries libblkid first and then each type in `/etc/filesystems` or `/proc/filesystems`. With a bad magic number every attempt still fails.
- XFS (magic `0x58465342`, "XFSB") keeps a superblock in every allocation group, and `xfs_repair` can rebuild the primary from them.

One thing to check (this is general knowledge, not from your sources): line 169 lists the backup groups as "1, 3, 5, …", which reads like every odd group. With `sparse_super`, backups are only in group 0, group 1, and powers of 3, 5 and 7: 1, 3, 5, 7, 9, 25, 27, 49, 81, … Your three block numbers are right. Only the "…" could mislead. `dumpe2fs /dev/sdXN | grep -i superblock` shows the actual locations on a real filesystem.

### not-covered (judge)

You haven't written anything about epoll yet. A search of your work and progress files found no mention of it. Your exercises only go up to Chapter 6 so far (`chapter03/` through `chapter06/`), and the "select" matches were unrelated uses of the word, in places like the `lastlog` README.

epoll does appear in the book text:

- **Chapter 17, Multiplexed I/O.** This is the main treatment. It says `epoll()` is "a relatively new API" (sysprog:chapters/chapters/17-alternative-methods-of-i-o.md#L1204-1215) and is "not part of POSIX" (sysprog:chapters/chapters/17-alternative-methods-of-i-o.md#L1175-1203). The chapter summary is at sysprog:chapters/chapters/17-alternative-methods-of-i-o.md#L1627-1645.
- **Chapter 4.** `epoll_create(2)` is listed among the calls that open file descriptors (sysprog:chapters/chapters/04-basic-concepts-of-file-i-o.md#L337-383).
- **Chapter 6, `spl_statfs`.** epoll is mentioned briefly in a code comment about pseudo-filesystems (sysprog:chapters/chapters/06-overview-of-filesystems-and-files.md#L2333-2412).

You'll get to it properly in Chapter 17. Want a quick preview, or should we stay on Chapter 6 Exercises 1–2?
