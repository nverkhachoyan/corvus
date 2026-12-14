import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { createThread } from './chat/threads.ts'
import { addSource, loadSource, setSourceReadOnly } from './registry.ts'
import {
  applySourceEdit,
  diffStats,
  listThreadEdits,
  SourceEditError,
  undoSourceEdit,
} from './source-edits.ts'
import { openMemoryDb } from './store/db.ts'

async function setup() {
  const db = openMemoryDb()
  const repo = await tempDir('corvus-source-edits-')
  await git(repo, 'init')
  await writeFile(join(repo, 'main.c'), 'int a = 1;\nint b = 2;\nint c = 3;\n')
  await writeFile(join(repo, 'dup.c'), 'x();\nx();\n')
  await commitAll(repo, 'initial')
  await addSource(db, { notebookId: 'default', id: 'sys', kind: 'git', rootPath: repo })
  const source = () => loadSource(db, 'sys')
  return { db, repo, source }
}

describe('diffStats', () => {
  it('counts lines between the common prefix and suffix', () => {
    expect(diffStats('a\nb\nc\n', 'a\nB\nB2\nc\n')).toEqual({
      added: 2,
      removed: 1,
      range: { start: 2, end: 3 },
    })
    expect(diffStats(null, 'a\nb\n')).toEqual({ added: 2, removed: 0, range: { start: 1, end: 2 } })
    expect(diffStats('a\nb\n', 'a\n')).toEqual({ added: 0, removed: 1, range: null })
  })
})

describe('applySourceEdit', () => {
  it('replaces exact text once and records the edit', async () => {
    const { db, repo, source } = await setup()
    const applied = await applySourceEdit(db, {
      source: await source(),
      path: 'main.c',
      change: { kind: 'replace', old: 'int b = 2;', new: 'int b = 20;\nint bb = 21;' },
      threadId: null,
    })
    expect(await readFile(join(repo, 'main.c'), 'utf8')).toBe(
      'int a = 1;\nint b = 20;\nint bb = 21;\nint c = 3;\n',
    )
    expect(applied.action).toBe('edited')
    expect(applied.range).toEqual({ start: 2, end: 3 })
    expect(applied.edit).toMatchObject({
      added: 2,
      removed: 1,
      before: 'int a = 1;\nint b = 2;\nint c = 3;\n',
    })
  })

  it('refuses missing, ambiguous and no-op replacements', async () => {
    const { db, source } = await setup()
    const s = await source()
    const replace = (path: string, old: string, n: string, all?: boolean) =>
      applySourceEdit(db, {
        source: s,
        path,
        change: { kind: 'replace', old, new: n, all },
        threadId: null,
      })
    await expect(replace('main.c', 'int z;', 'y')).rejects.toThrow(/not found/)
    await expect(replace('dup.c', 'x();', 'y();')).rejects.toThrow(/matches 2 places/)
    await expect(replace('main.c', 'int a', 'int a')).rejects.toThrow(/same/)
    await expect(replace('nope.c', 'a', 'b')).rejects.toThrow(/write_file/)
    const all = await replace('dup.c', 'x();', 'y();', true)
    expect(all.replacements).toBe(2)
  })

  it('keeps CRLF line endings when old is written with LF', async () => {
    const { db, repo, source } = await setup()
    await writeFile(join(repo, 'win.txt'), 'one\r\ntwo\r\n')
    await applySourceEdit(db, {
      source: await source(),
      path: 'win.txt',
      change: { kind: 'replace', old: 'one\ntwo', new: 'one\n2' },
      threadId: null,
    })
    expect(await readFile(join(repo, 'win.txt'), 'utf8')).toBe('one\r\n2\r\n')
  })

  it('refuses to edit or overwrite a Windows-1252 file instead of corrupting it', async () => {
    const { db, repo, source } = await setup()
    const original = Buffer.from('/* \xa9 2009 Ren\xe9 */\nint a = 1;\n', 'latin1')
    await writeFile(join(repo, 'old.c'), original)
    const s = await source()
    await expect(
      applySourceEdit(db, {
        source: s,
        path: 'old.c',
        change: { kind: 'replace', old: 'int a = 1;', new: 'int a = 2;' },
        threadId: null,
      }),
    ).rejects.toThrow(/isn't UTF-8/)
    await expect(
      applySourceEdit(db, {
        source: s,
        path: 'old.c',
        change: { kind: 'write', text: 'int a = 2;\n', overwrite: true },
        threadId: null,
      }),
    ).rejects.toThrow(/isn't UTF-8/)
    expect(await readFile(join(repo, 'old.c'))).toEqual(original)
    expect(db.prepare('SELECT COUNT(*) AS n FROM source_edits').get()).toEqual({ n: 0 })
  })

  it('creates files, and overwrites only when asked', async () => {
    const { db, repo, source } = await setup()
    const s = await source()
    const write = (path: string, text: string, overwrite?: boolean) =>
      applySourceEdit(db, {
        source: s,
        path,
        change: { kind: 'write', text, overwrite },
        threadId: null,
      })
    const created = await write('notes/new.md', '# New\n')
    expect(created.action).toBe('created')
    expect(created.edit.before).toBeNull()
    expect(await readFile(join(repo, 'notes/new.md'), 'utf8')).toBe('# New\n')
    await expect(write('main.c', 'x')).rejects.toThrow(/already exists/)
    expect((await write('main.c', 'int only;\n', true)).action).toBe('rewrote')
  })

  it('applies parallel edits to the same file one after another', async () => {
    const { db, repo, source } = await setup()
    const s = await source()
    const replace = (old: string, n: string) =>
      applySourceEdit(db, {
        source: s,
        path: 'main.c',
        change: { kind: 'replace', old, new: n },
        threadId: null,
      })
    const [first, second] = await Promise.all([
      replace('int a = 1;', 'int a = 10;'),
      replace('int c = 3;', 'int c = 30;'),
    ])
    expect(await readFile(join(repo, 'main.c'), 'utf8')).toBe(
      'int a = 10;\nint b = 2;\nint c = 30;\n',
    )
    expect(second.edit.before).toBe(first.edit.after)
    await undoSourceEdit(db, second.edit.id, source)
    await undoSourceEdit(db, first.edit.id, source)
    expect(await readFile(join(repo, 'main.c'), 'utf8')).toBe(
      'int a = 1;\nint b = 2;\nint c = 3;\n',
    )
  })

  it('writes nothing when the file is saved elsewhere between read and write', async () => {
    const { db, repo, source } = await setup()
    const s = await source()
    const racing = {
      ...s,
      async read(path: string) {
        const text = await s.read(path)
        await writeFile(join(repo, path), 'saved by the learner\n')
        return text
      },
    }
    const refused = await applySourceEdit(db, {
      source: racing,
      path: 'main.c',
      change: { kind: 'replace', old: 'int a = 1;', new: 'int a = 10;' },
      threadId: null,
    }).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(SourceEditError)
    expect(refused).toMatchObject({ status: 409, message: expect.stringMatching(/Read it again/) })
    expect(await readFile(join(repo, 'main.c'), 'utf8')).toBe('saved by the learner\n')
    expect(db.prepare('SELECT count(*) AS n FROM source_edits').get()).toEqual({ n: 0 })
  })

  it('refuses read-only sources', async () => {
    const { db, source } = await setup()
    setSourceReadOnly(db, 'sys', true)
    await expect(
      applySourceEdit(db, {
        source: await source(),
        path: 'main.c',
        change: { kind: 'write', text: 'x', overwrite: true },
        threadId: null,
      }),
    ).rejects.toThrow(/turned off/)
  })
})

describe('undoSourceEdit', () => {
  it('restores the text, or deletes a created file', async () => {
    const { db, repo, source } = await setup()
    const s = await source()
    const edited = await applySourceEdit(db, {
      source: s,
      path: 'main.c',
      change: { kind: 'replace', old: 'int a = 1;', new: 'int a = 10;' },
      threadId: null,
    })
    const created = await applySourceEdit(db, {
      source: s,
      path: 'deep/dir/new.c',
      change: { kind: 'write', text: 'int n;\n' },
      threadId: null,
    })
    await undoSourceEdit(db, edited.edit.id, source)
    await undoSourceEdit(db, created.edit.id, source)
    expect(await readFile(join(repo, 'main.c'), 'utf8')).toBe(
      'int a = 1;\nint b = 2;\nint c = 3;\n',
    )
    await expect(stat(join(repo, 'deep'))).rejects.toThrow()
    await expect(undoSourceEdit(db, edited.edit.id, source)).rejects.toThrow(/already undone/)
  })

  it('refuses when the file changed since, until the later edit is undone', async () => {
    const { db, source } = await setup()
    const s = await source()
    const replace = (old: string, n: string) =>
      applySourceEdit(db, {
        source: s,
        path: 'main.c',
        change: { kind: 'replace', old, new: n },
        threadId: null,
      })
    const first = await replace('int a = 1;', 'int a = 10;')
    const second = await replace('int c = 3;', 'int c = 30;')
    const refused = await undoSourceEdit(db, first.edit.id, source).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(SourceEditError)
    expect(refused instanceof SourceEditError && refused.status).toBe(409)
    await undoSourceEdit(db, second.edit.id, source)
    await undoSourceEdit(db, first.edit.id, source)
  })

  it('never overwrites a save made right after the edit or right before the undo', async () => {
    const { db, repo, source } = await setup()
    const s = await source()
    const learner = 'saved by the learner\n'
    const saveAfterWrite = {
      ...s,
      async writeFile(path: string, text: string, expected: string | null) {
        const version = await s.writeFile?.(path, text, expected)
        await writeFile(join(repo, path), learner)
        return version ?? ''
      },
    }
    const edit = await applySourceEdit(db, {
      source: saveAfterWrite,
      path: 'main.c',
      change: { kind: 'replace', old: 'int a = 1;', new: 'int a = 10;' },
      threadId: null,
    })
    await expect(undoSourceEdit(db, edit.edit.id, source)).rejects.toThrow(/changed since/)
    expect(await readFile(join(repo, 'main.c'), 'utf8')).toBe(learner)

    await writeFile(join(repo, 'main.c'), edit.edit.after)
    const saveBeforeUndo = async () => {
      const fresh = await source()
      return {
        ...fresh,
        async version(path: string) {
          const version = await fresh.version(path)
          await writeFile(join(repo, path), learner)
          return version
        },
      }
    }
    await expect(undoSourceEdit(db, edit.edit.id, saveBeforeUndo)).rejects.toThrow(/changed since/)
    expect(await readFile(join(repo, 'main.c'), 'utf8')).toBe(learner)
  })

  it('undoes an edit once when undo is pressed twice at the same time', async () => {
    const { db, repo, source } = await setup()
    const edit = await applySourceEdit(db, {
      source: await source(),
      path: 'main.c',
      change: { kind: 'replace', old: 'int a = 1;', new: 'int a = 10;' },
      threadId: null,
    })
    const results = await Promise.allSettled([
      undoSourceEdit(db, edit.edit.id, source),
      undoSourceEdit(db, edit.edit.id, source),
    ])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await readFile(join(repo, 'main.c'), 'utf8')).toBe(
      'int a = 1;\nint b = 2;\nint c = 3;\n',
    )
  })

  it('lists a thread’s edits', async () => {
    const { db, source } = await setup()
    const thread = createThread(db, { notebookId: 'default' })
    await applySourceEdit(db, {
      source: await source(),
      path: 'a.md',
      change: { kind: 'write', text: 'a\n' },
      threadId: thread.id,
    })
    expect(listThreadEdits(db, thread.id).map((e) => e.path)).toEqual(['a.md'])
  })
})
