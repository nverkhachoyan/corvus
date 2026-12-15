import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { git, tempDir } from '@corvus/testing/server'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createThread } from '../chat/threads.ts'
import { indexSource } from '../index/indexer.ts'
import { addSource, setSourceReadOnly } from '../registry.ts'
import { undoSourceEdit } from '../source-edits.ts'
import { openMemoryDb } from '../store/db.ts'
import { studyLogWorkspace } from '../study-log.fixtures.ts'
import { listStudyLog } from '../study-log.ts'
import { corvusTools, createToolContext, formatChanges } from './tools.ts'

function getTool(name: string) {
  const tool = corvusTools.find((t) => t.name === name)
  if (!tool) {
    throw new Error(`Missing tool: ${name}`)
  }
  return tool
}

async function setupWorkspace() {
  const db = openMemoryDb()

  const folderDir = await tempDir('corvus-tools-folder-')
  await mkdir(join(folderDir, 'notes'), { recursive: true })
  await writeFile(
    join(folderDir, 'notes', 'signals.md'),
    '# Signal Handling\n\nUse sigaction instead of signal for portable POSIX handlers.\n',
  )
  await writeFile(join(folderDir, 'readme.md'), '# Study Notes\n\nGeneral study notes.\n')
  await writeFile(join(folderDir, 'binary.dat'), Buffer.from([0x00, 0x01, 0x02, 0x03]))

  const gitDir = await tempDir('corvus-tools-git-')
  await git(gitDir, 'init')
  await mkdir(join(gitDir, 'book'), { recursive: true })
  await mkdir(join(gitDir, 'exercises', 'ch05'), { recursive: true })
  await mkdir(join(gitDir, 'progress'), { recursive: true })

  await writeFile(
    join(gitDir, 'book', 'ch05.md'),
    '# Chapter 5: File I/O\n\nThe st_ino field identifies an inode within a filesystem.\n',
  )
  await writeFile(
    join(gitDir, 'exercises', 'ch05', 'stat_demo.c'),
    '#include <sys/stat.h>\n\nint check_inode(struct stat *sb) {\n  return (int)sb->st_ino;\n}\n',
  )
  await writeFile(
    join(gitDir, 'progress', 'checkpoint.md'),
    '# Week 3\n\nFinished stat_demo exercise.\n',
  )

  await git(gitDir, 'add', '-A')
  await git(
    gitDir,
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    'commit',
    '-m',
    'initial study repo',
  )
  const firstSha = (await git(gitDir, 'rev-parse', 'HEAD')).trim()

  await writeFile(join(gitDir, 'exercises', 'ch05', 'extra.c'), 'int helper(void) { return 42; }\n')
  await git(gitDir, 'add', '-A')
  await git(gitDir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'add extra helper')

  await writeFile(join(gitDir, 'exercises', 'ch05', 'wip.c'), 'int wip(void) { return 0; }\n')

  const folderSource = await addSource(db, {
    notebookId: 'default',
    id: 'notes',
    kind: 'folder',
    rootPath: folderDir,
  })
  const gitSource = await addSource(db, {
    notebookId: 'default',
    id: 'sysprog',
    kind: 'git',
    rootPath: gitDir,
    config: {
      roles: [
        { glob: 'book/**', role: 'reference' },
        { glob: 'progress/**', role: 'progress' },
      ],
    },
  })

  await indexSource(db, folderSource)
  await indexSource(db, gitSource)

  return { db, ctx: createToolContext(db, 'default'), folderDir, gitDir, firstSha }
}

describe('agent tools', () => {
  it('caches loaded sources per id in createToolContext', async () => {
    const { db, ctx } = await setupWorkspace()
    try {
      const a = await ctx.loadSource('notes')
      const b = await ctx.loadSource('notes')
      expect(a).toBe(b)
    } finally {
      db.close()
    }
  })

  it('sources tool lists registered sources, kinds, role globs, and role meanings without absolute paths', async () => {
    const { db, ctx, folderDir, gitDir } = await setupWorkspace()
    try {
      const out = await getTool('sources').run(ctx, {})
      expect(out).toContain('reference = the book and other original texts')
      expect(out).not.toContain('guide')
      expect(out).toContain("work = the learner's code and notes")
      expect(out).toContain('progress = workbenches/checkpoints')
      expect(out).toContain('sysprog (git, editable)')
      expect(out).toContain('book/**=reference, progress/**=progress')
      expect(out).toContain('notes (folder, editable)')
      expect(out).not.toContain(folderDir)
      expect(out).not.toContain(gitDir)
    } finally {
      db.close()
    }
  })

  it('search tool returns formatted hits, respects filters, and advises rephrasing on no hits', async () => {
    const { db, ctx } = await setupWorkspace()
    try {
      const searchTool = getTool('search')

      const allHits = await searchTool.run(ctx, { query: 'st_ino' })
      expect(allHits).toContain('sysprog:book/ch05.md#L1-3  [reference]  Chapter 5: File I/O')
      expect(allHits).toContain(
        'sysprog:exercises/ch05/stat_demo.c#L3-5  [work]  int check_inode(struct stat *sb)',
      )
      expect(allHits).toContain('«st_ino»')

      const refOnly = await searchTool.run(ctx, { query: 'st_ino', roles: ['reference'] })
      expect(refOnly).toContain('sysprog:book/ch05.md')
      expect(refOnly).not.toContain('stat_demo.c')

      const notesOnly = await searchTool.run(ctx, { query: 'sigaction', sources: ['notes'] })
      expect(notesOnly).toContain('notes:notes/signals.md#L1-3  [work]  Signal Handling')

      const noHits = await searchTool.run(ctx, { query: 'completelynonexistenttokenxyz' })
      expect(noHits).toContain('No results')
      expect(noHits.toLowerCase()).toContain('try')
    } finally {
      db.close()
    }
  })

  it('read tool reads whole files, line ranges, caps at 300 lines and 24 KB with next-range notes, and returns error text', async () => {
    const { db, ctx, folderDir } = await setupWorkspace()
    try {
      const readTool = getTool('read')

      // Whole file
      const whole = await readTool.run(ctx, { ref: 'sysprog:exercises/ch05/stat_demo.c' })
      expect(whole).toContain('sysprog:exercises/ch05/stat_demo.c#L1-5')
      expect(whole).toContain('1 │ #include <sys/stat.h>')
      expect(whole).toContain('4 │   return (int)sb->st_ino;')

      // Specific line range
      const ranged = await readTool.run(ctx, { ref: 'sysprog:exercises/ch05/stat_demo.c#L3-4' })
      expect(ranged).toContain('sysprog:exercises/ch05/stat_demo.c#L3-4')
      expect(ranged).toContain('3 │ int check_inode(struct stat *sb) {')
      expect(ranged).not.toContain('1 │')

      // 300-line cap
      const manyLines = Array.from({ length: 350 }, (_, i) => `line ${i + 1}`).join('\n')
      await writeFile(join(folderDir, 'long.txt'), `${manyLines}\n`)
      const cappedLines = await readTool.run(ctx, { ref: 'notes:long.txt' })
      expect(cappedLines).toContain('notes:long.txt#L1-300')
      expect(cappedLines).toContain('300 │ line 300')
      expect(cappedLines).not.toContain('301 │')
      expect(cappedLines).toContain('request notes:long.txt#L301-350 to continue')

      // Follow the suggested next range
      const cont = await readTool.run(ctx, { ref: 'notes:long.txt#L301-350' })
      expect(cont).toContain('301 │ line 301')
      expect(cont).toContain('350 │ line 350')
      expect(cont).not.toContain('truncated')

      // 24 KB cap (100 lines x 400 bytes = ~40 KB, under 300 lines)
      const wideLines = Array.from(
        { length: 100 },
        (_, i) => `row-${String(i + 1).padStart(3, '0')}: ${'x'.repeat(390)}`,
      ).join('\n')
      await writeFile(join(folderDir, 'wide.txt'), `${wideLines}\n`)
      const cappedBytes = await readTool.run(ctx, { ref: 'notes:wide.txt' })
      expect(cappedBytes).toContain('truncated at 24 KB')
      expect(cappedBytes).toMatch(/request notes:wide\.txt#L\d+-\d+ to continue/)

      // Error cases return one-line explanations without throwing
      const traversal = await readTool.run(ctx, { ref: 'notes:../secret.txt' })
      expect(traversal).toContain('Cannot read')
      expect(traversal).toContain('..')
      expect(traversal).not.toContain('\n')

      const unknownSource = await readTool.run(ctx, { ref: 'nope:file.txt' })
      expect(unknownSource).toContain('Unknown source: nope')
      expect(unknownSource).not.toContain('\n')

      const binary = await readTool.run(ctx, { ref: 'notes:binary.dat' })
      expect(binary).toContain('binary')
      expect(binary).not.toContain('\n')

      const missing = await readTool.run(ctx, { ref: 'notes:does-not-exist.md' })
      expect(missing).toContain('file not found')
      expect(missing).not.toContain(folderDir)
      expect(missing).not.toContain('\n')

      const smallLimitDir = await tempDir('corvus-tools-small-')
      await writeFile(join(smallLimitDir, 'huge.txt'), 'a'.repeat(200))
      await addSource(db, {
        notebookId: 'default',
        id: 'tiny',
        kind: 'folder',
        rootPath: smallLimitDir,
        config: { maxFileBytes: 64 },
      })
      const tooBig = await readTool.run(ctx, { ref: 'tiny:huge.txt' })
      expect(tooBig).toContain('maxFileBytes')
      expect(tooBig).not.toContain('\n')
    } finally {
      db.close()
    }
  })

  it('list tool lists root and subdirectories with dirs trailing / and file sizes, and caps at 200 entries', async () => {
    const { db, ctx, folderDir } = await setupWorkspace()
    try {
      const listTool = getTool('list')

      const rootOut = await listTool.run(ctx, { ref: 'sysprog:' })
      expect(rootOut).toContain('sysprog:')
      expect(rootOut).toContain('  book/')
      expect(rootOut).toContain('  exercises/')
      expect(rootOut).toContain('  progress/')
      expect(rootOut).not.toContain('stat_demo.c')

      const subdirOut = await listTool.run(ctx, { ref: 'sysprog:exercises/ch05' })
      expect(subdirOut).toContain('sysprog:exercises/ch05/')
      expect(subdirOut).toMatch(/stat_demo\.c\s+\(\d+ B\)/)
      expect(subdirOut).toMatch(/extra\.c\s+\(\d+ B\)/)

      // 200-entry cap
      const bigDir = join(folderDir, 'many')
      await mkdir(bigDir, { recursive: true })
      await Promise.all(
        Array.from({ length: 210 }, (_, i) =>
          writeFile(join(bigDir, `f-${String(i).padStart(3, '0')}.txt`), 'ok\n'),
        ),
      )
      const cappedList = await listTool.run(ctx, { ref: 'notes:many' })
      expect(cappedList).toContain('10 more entries not shown')
    } finally {
      db.close()
    }
  })

  it('recent_changes tool reports git history and uncommitted files, and excludes/explains folder sources', async () => {
    const { db, ctx, firstSha } = await setupWorkspace()
    try {
      const changesTool = getTool('recent_changes')

      // Default: all git sources only (folder source omitted)
      const allGit = await changesTool.run(ctx, {})
      expect(allGit).toContain('[sysprog]')
      expect(allGit).toContain('HEAD: ')
      expect(allGit).toContain('add extra helper')
      expect(allGit).toContain('initial study repo')
      expect(allGit).toContain('+1 -0 exercises/ch05/extra.c')
      expect(allGit).toContain('uncommitted:')
      expect(allGit).toContain('?? exercises/ch05/wip.c')
      expect(allGit).not.toContain('[notes]')

      // With since + limit
      const sinceFirst = await changesTool.run(ctx, {
        source: 'sysprog',
        since: firstSha,
        limit: 1,
      })
      expect(sinceFirst).toContain('add extra helper')
      expect(sinceFirst).not.toContain('initial study repo')

      // Truncated note when limit < total commits
      const limited = await changesTool.run(ctx, { source: 'sysprog', limit: 1 })
      expect(limited).toContain('(older commits not shown)')

      // Folder source explicitly requested
      const folderResp = await changesTool.run(ctx, { source: 'notes' })
      expect(folderResp).toContain('folder source')

      // formatChanges exported helper
      expect(
        formatChanges({
          head: null,
          commits: [],
          uncommitted: [],
          truncated: false,
        }),
      ).toBe('HEAD: none\nuncommitted: none')
    } finally {
      db.close()
    }
  })

  it('recent_changes reports when no git sources are registered', async () => {
    const db = openMemoryDb()
    const folderDir = await tempDir('corvus-tools-folder-only-')
    await writeFile(join(folderDir, 'a.md'), '# Only Folder\n')
    try {
      await addSource(db, {
        notebookId: 'default',
        id: 'onlyfolder',
        kind: 'folder',
        rootPath: folderDir,
      })
      const out = await getTool('recent_changes').run(createToolContext(db, 'default'), {})
      expect(out).toContain('No git sources registered')
    } finally {
      db.close()
    }
  })
})

describe('study log tools', () => {
  async function studyLogTools() {
    const { db } = await studyLogWorkspace()
    db.prepare(
      "INSERT INTO threads (id, created_at, notebook_id) VALUES ('t1', 't0', 'default')",
    ).run()
    const ctx = createToolContext(db, 'default', { threadId: 't1', model: null })
    const log = (entries: unknown[]) => getTool('log_study').run(ctx, { entries })
    const list = (args: Record<string, unknown> = {}) => getTool('list_study_log').run(ctx, args)
    return { db, log, list }
  }

  it('creates, updates in place, resolves and reopens with thread provenance', async () => {
    const { db, log, list } = await studyLogTools()
    const created = await log([
      {
        kind: 'misconception',
        title: 'Thinks read() always fills the buffer',
        body: 'Short reads are normal on pipes.',
        refs: ['bk:ch05/01-io.md#L2-4'],
      },
    ])
    const id = /^created ([0-9a-f]{8}) misconception: Thinks read/.exec(created)?.[1] ?? ''
    expect(id).not.toBe('')
    expect(created).toContain("don't repeat them in prose")

    expect(await log([{ id, status: 'resolved', note: 'Watched a pipe return 3 bytes' }])).toMatch(
      new RegExp(`^resolved ${id} misconception: Thinks read`),
    )
    const listed = await list({ status: 'resolved' })
    expect(listed).toContain(`[${id}] misconception · resolved · bk ch05`)
    expect(listed).toContain('Short reads are normal on pipes.')
    expect(listed).toContain('resolved 20')
    expect(listed).toContain('Watched a pipe return 3 bytes')

    expect(await log([{ id, status: 'open' }])).toMatch(new RegExp(`^reopened ${id}`))
    expect(listStudyLog(db, 'default')).toHaveLength(1)
    expect(listStudyLog(db, 'default')[0]?.history.map((h) => h.threadId)).toEqual([
      't1',
      't1',
      't1',
    ])
  })

  it("dates a resolution on the learner's clock, not UTC", async () => {
    const { db, log } = await studyLogTools()
    const created = await log([
      {
        kind: 'misconception',
        title: 'Thinks read() always fills the buffer',
        refs: ['bk:ch05/01-io.md#L2-4'],
      },
    ])
    const id = created.split(' ')[1] ?? ''
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-15T04:00:00Z'))
      await log([{ id, status: 'resolved', note: 'Watched a pipe return 3 bytes' }])
    } finally {
      vi.useRealTimers()
    }
    const list = (timeZone: string) =>
      getTool('list_study_log').run(
        createToolContext(db, 'default', { threadId: null, model: null, timeZone }),
        {},
      )

    expect(await list('America/Los_Angeles')).toContain('resolved 2026-12-14: Watched a pipe')
    expect(await list('Asia/Tokyo')).toContain('resolved 2026-12-15: Watched a pipe')
  })

  it('refuses duplicates with the matching id and writes nothing from a bad batch', async () => {
    const { db, log } = await studyLogTools()
    const first = await log([
      { kind: 'exercise', title: 'Ex 5.2: tee', exercise: '5.2', status: 'in_progress' },
    ])
    const id = first.split(' ')[1] ?? ''
    await expect(
      log([
        { kind: 'decision', title: 'Use POSIX read/write in Ch. 5', refs: [] },
        { kind: 'exercise', title: 'Exercise 5.2', exercise: 'ex 5.2', status: 'done' },
      ]),
    ).rejects.toThrow(new RegExp(`Not logged: nothing was saved[\\s\\S]*existing entry ${id}`))
    await expect(
      log([{ kind: 'insight', title: 'Something unsourced', refs: [] }]),
    ).rejects.toThrow(/needs at least one ref/)
    expect(listStudyLog(db, 'default')).toHaveLength(1)
  })
})

describe('edit tools', () => {
  it('edit_file replaces text in an editable source and reports the edit id and changed lines', async () => {
    const { db, ctx, gitDir } = await setupWorkspace()
    try {
      const out = await getTool('edit_file').run(ctx, {
        ref: 'sysprog:exercises/ch05/stat_demo.c',
        old: '  return (int)sb->st_ino;',
        new: '  return sb->st_ino != 0;',
      })
      expect(out).toMatch(
        /^edit e[0-9a-f]{12}: edited sysprog:exercises\/ch05\/stat_demo\.c#L4 \(\+1 −1\)/,
      )
      expect(await readFile(join(gitDir, 'exercises/ch05/stat_demo.c'), 'utf8')).toContain(
        'st_ino != 0',
      )
      const sources = await getTool('sources').run(ctx, {})
      expect(sources).toContain('- sysprog (git, editable)')
    } finally {
      db.close()
    }
  })

  it('write_file creates files, and refuses ranges, books and read-only sources', async () => {
    const { db, ctx, folderDir } = await setupWorkspace()
    try {
      const out = await getTool('write_file').run(ctx, {
        ref: 'notes:plans/week4.md',
        content: '# Week 4\n',
      })
      expect(out).toMatch(/^edit e[0-9a-f]{12}: created notes:plans\/week4\.md#L1 \(\+1 −0\)/)
      expect(await readFile(join(folderDir, 'plans/week4.md'), 'utf8')).toBe('# Week 4\n')

      await expect(
        getTool('write_file').run(ctx, { ref: 'notes:readme.md#L1-2', content: 'x' }),
      ).rejects.toThrow(/without #L/)
      await expect(
        getTool('write_file').run(ctx, { ref: 'notes:readme.md', content: 'x' }),
      ).rejects.toThrow(/already exists/)

      setSourceReadOnly(db, 'notes', true)
      const fresh = createToolContext(db, 'default')
      await expect(
        getTool('write_file').run(fresh, { ref: 'notes:x.md', content: 'x' }),
      ).rejects.toThrow(/turned off/)
      expect(await getTool('sources').run(fresh, {})).toContain('read-only: editing turned off')
    } finally {
      db.close()
    }
  })
})

describe('write_file overwrite', () => {
  const overwrite = (ctx: ReturnType<typeof createToolContext>, content: string) =>
    getTool('write_file').run(ctx, { ref: 'notes:readme.md', content, overwrite: true })

  it('needs a read of the file in this chat first', async () => {
    const { db, ctx, folderDir } = await setupWorkspace()
    try {
      await expect(overwrite(ctx, '# Guessed\n')).rejects.toThrow(/Read notes:readme\.md before/)
      expect(await readFile(join(folderDir, 'readme.md'), 'utf8')).toBe(
        '# Study Notes\n\nGeneral study notes.\n',
      )

      await getTool('read').run(ctx, { ref: 'notes:readme.md#L1-1' })
      expect(await overwrite(ctx, '# Rewritten\n')).toMatch(/rewrote notes:readme\.md/)
      expect(await overwrite(ctx, '# Rewritten again\n')).toMatch(/rewrote notes:readme\.md/)
      expect(await readFile(join(folderDir, 'readme.md'), 'utf8')).toBe('# Rewritten again\n')
    } finally {
      db.close()
    }
  })

  it("refuses when the learner saved, undid an edit or ran git since the agent's read", async () => {
    const { db, ctx, folderDir, gitDir } = await setupWorkspace()
    try {
      const readme = join(folderDir, 'readme.md')
      await getTool('read').run(ctx, { ref: 'notes:readme.md' })
      await writeFile(readme, '# Study Notes\n\nThe learner added this.\n')
      await expect(overwrite(ctx, '# Stale\n')).rejects.toThrow(/changed since you last read it/)
      expect(await readFile(readme, 'utf8')).toContain('The learner added this.')

      await getTool('read').run(ctx, { ref: 'notes:readme.md' })
      const edited = await getTool('edit_file').run(ctx, {
        ref: 'notes:readme.md',
        old: 'The learner added this.',
        new: 'Edited by the agent.',
      })
      const editId = edited.match(/^edit (e[0-9a-f]{12})/)?.[1] ?? ''
      await undoSourceEdit(db, editId, ctx.loadSource)
      await expect(overwrite(ctx, '# Stale\n')).rejects.toThrow(/changed since you last read it/)
      expect(await readFile(readme, 'utf8')).toContain('The learner added this.')

      const ref = 'sysprog:exercises/ch05/stat_demo.c'
      await getTool('read').run(ctx, { ref })
      await getTool('edit_file').run(ctx, { ref, old: 'sb->st_ino;', new: 'sb->st_ino + 1;' })
      await getTool('git').run(ctx, {
        source: 'sysprog',
        command: 'restore',
        args: ['exercises/ch05/stat_demo.c'],
      })
      await expect(
        getTool('write_file').run(ctx, { ref, content: 'int x;\n', overwrite: true }),
      ).rejects.toThrow(/changed since you last read it/)
      expect(await readFile(join(gitDir, 'exercises/ch05/stat_demo.c'), 'utf8')).toContain(
        'return (int)sb->st_ino;',
      )
    } finally {
      db.close()
    }
  })

  it("keeps a chat's reads across turns, apart from other chats", async () => {
    const { db, folderDir } = await setupWorkspace()
    try {
      const chat = createThread(db, { notebookId: 'default' })
      const other = createThread(db, { notebookId: 'default' })
      const turn = () => createToolContext(db, 'default', { threadId: chat.id, model: null })

      await getTool('read').run(turn(), { ref: 'notes:readme.md' })
      const elsewhere = createToolContext(db, 'default', { threadId: other.id, model: null })
      await expect(overwrite(elsewhere, '# Other chat\n')).rejects.toThrow(/before overwriting/)
      expect(await overwrite(turn(), '# Next turn\n')).toMatch(/rewrote notes:readme\.md/)
      expect(await overwrite(turn(), '# Turn after\n')).toMatch(/rewrote notes:readme\.md/)
      expect(await readFile(join(folderDir, 'readme.md'), 'utf8')).toBe('# Turn after\n')
    } finally {
      db.close()
    }
  })
})

describe('git tool', () => {
  it('runs read and write git commands on an editable git source, and rejects non-git and read-only writes', async () => {
    const { db, ctx, gitDir } = await setupWorkspace()
    try {
      await git(gitDir, 'config', 'user.name', 'Test User')
      await git(gitDir, 'config', 'user.email', 'test@example.com')

      const status = await getTool('git').run(ctx, {
        source: 'sysprog',
        command: 'status',
        args: ['--short'],
      })
      expect(status).toContain('?? exercises/ch05/wip.c')

      await getTool('git').run(ctx, {
        source: 'sysprog',
        command: 'add',
        args: ['exercises/ch05/wip.c'],
      })
      const commitOut = await getTool('git').run(ctx, {
        source: 'sysprog',
        command: 'commit',
        args: ['-m', 'add wip'],
      })
      expect(commitOut).toContain('add wip')

      const showOut = await getTool('git').run(ctx, {
        source: 'sysprog',
        command: 'show',
        args: ['--stat', 'HEAD'],
      })
      expect(showOut).toContain('exercises/ch05/wip.c')

      // Folder and unknown sources are rejected.
      await expect(getTool('git').run(ctx, { source: 'notes', command: 'status' })).rejects.toThrow(
        /not a git repository/i,
      )
      await expect(
        getTool('git').run(ctx, { source: 'missing', command: 'status' }),
      ).rejects.toThrow(/Unknown source: missing/)

      // Disallowed commands are rejected.
      await expect(getTool('git').run(ctx, { source: 'sysprog', command: 'push' })).rejects.toThrow(
        /not allowed/i,
      )

      // Read-only git source allows reads but blocks writes.
      setSourceReadOnly(db, 'sysprog', true)
      const roCtx = createToolContext(db, 'default')
      expect(
        await getTool('git').run(roCtx, {
          source: 'sysprog',
          command: 'log',
          args: ['-n', '1', '--oneline'],
        }),
      ).toContain('add wip')
      await expect(
        getTool('git').run(roCtx, {
          source: 'sysprog',
          command: 'branch',
          args: ['blocked-branch'],
        }),
      ).rejects.toThrow(/read-only/i)
    } finally {
      db.close()
    }
  })

  it('truncates long git output with a narrowing hint', async () => {
    const { db, ctx, gitDir } = await setupWorkspace()
    try {
      const big = Array.from({ length: 500 }, (_, i) => `line ${i + 1}`).join('\n')
      await writeFile(join(gitDir, 'exercises', 'ch05', 'stat_demo.c'), `${big}\n`)

      const out = await getTool('git').run(ctx, {
        source: 'sysprog',
        command: 'diff',
        args: ['exercises/ch05/stat_demo.c'],
      })
      expect(out).toContain('output truncated at 400 lines')
      expect(out).toContain('--stat')
    } finally {
      db.close()
    }
  })

  it('emits draft-07 JSON schemas with object/boolean items (compatible with Gemini API)', () => {
    const assertValidItems = (node: unknown, path: string): void => {
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          assertValidItems(node[i], `${path}[${i}]`)
        }
        return
      }
      if (typeof node !== 'object' || node === null) return
      for (const [key, value] of Object.entries(node)) {
        if (key === 'items') {
          const valid =
            typeof value === 'boolean' ||
            (typeof value === 'object' && value !== null && !Array.isArray(value))
          expect(valid, `${path}.items must be a boolean or an object`).toBe(true)
        }
        expect(key, `${path} should not emit tuple additionalItems`).not.toBe('additionalItems')
        assertValidItems(value, `${path}.${key}`)
      }
    }

    for (const tool of corvusTools) {
      const schema = z.toJSONSchema(z.object(tool.input), { target: 'draft-7' })
      assertValidItems(schema, tool.name)
    }
  })
})
