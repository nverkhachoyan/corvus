import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ChatProvider,
  CompleteInput,
  CompleteResult,
  Detection,
} from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'
import type { ProviderDto } from '@corvus/shared/providers'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { buildBook } from './books.ts'
import {
  cleanOverview,
  createOverviewService,
  getStoredOverview,
  overviewBasis,
  overviewInput,
} from './notebook-overview.ts'
import { addSource, deleteSource } from './registry.ts'
import { writeBook } from './sources/index.ts'
import { openMemoryDb } from './store/index.ts'

class FakeWriter implements ChatProvider {
  readonly label = 'Fake'
  calls: CompleteInput[] = []
  reply = 'You are studying **files** and **inodes**.'
  fail = false
  readonly id: string
  constructor(id = 'fake') {
    this.id = id
  }
  async listModels() {
    return [{ id: 'default', label: 'Default' }]
  }
  async detect(): Promise<Detection> {
    return { available: true, detail: 'ready' }
  }
  async *turn(): AsyncIterable<ChatEvent> {
    yield { type: 'done', status: 'completed' }
  }
  async complete(input: CompleteInput): Promise<CompleteResult> {
    this.calls.push(input)
    if (this.fail) throw new Error('model down')
    return { text: this.reply, model: 'fake-model', costUsd: null }
  }
}

function detected(...providers: ChatProvider[]): () => Promise<ProviderDto[]> {
  return async () =>
    providers.map((p) => ({
      id: p.id,
      label: p.label,
      available: true,
      detail: 'ready',
      models: [{ id: 'default', label: 'Default' }],
      ...(p.complete ? { images: true } : {}),
    }))
}

async function repo(): Promise<string> {
  const dir = await tempDir('corvus-overview-git-')
  await git(dir, 'init')
  await writeFile(join(dir, 'README.md'), '# sysprog\nExercises from a systems book.\n')
  await writeFile(join(dir, 'ls.c'), 'int main(void) { return 0; }\n')
  await commitAll(dir, 'Add ls exercise')
  return dir
}

async function book(dataDir: string, id: string): Promise<string> {
  const text = '# Chapter 6: Files\n\nIntro.\n\n## Disks\n\nPlatters.\n\n## Inodes\n\nTables.\n'
  const built = buildBook({
    chapter: '06',
    transcription: { chapterFile: '06-files.md', text, bytes: Buffer.from(text), figures: [] },
    title: 'The Book',
    author: 'An Author',
    origin: { kind: 'transcription', folder: null },
  })
  return writeBook(join(dataDir, 'books'), id, built.files)
}

describe('notebook overview', () => {
  it('builds its input from a book outline and a repo README, tree and commits', async () => {
    const db = openMemoryDb()
    const data = await tempDir('corvus-overview-')
    await addSource(db, {
      notebookId: 'default',
      id: 'sysprog',
      kind: 'git',
      rootPath: await repo(),
    })
    await addSource(db, {
      notebookId: 'default',
      id: 'the-book',
      kind: 'book',
      rootPath: await book(data, 'the-book'),
    })
    const input = await overviewInput(db, 'default')
    expect(input).toContain('Book: The Book, by An Author')
    expect(input).toContain('Disks; Inodes')
    expect(input).toContain('Exercises from a systems book.')
    expect(input).toContain('Top level: README.md, ls.c')
    expect(input).toContain('- Add ls exercise')
  })

  it('keeps the basis across commits but changes it when a source is added', async () => {
    const db = openMemoryDb()
    const dir = await repo()
    await addSource(db, { notebookId: 'default', id: 'sysprog', kind: 'git', rootPath: dir })
    const before = await overviewBasis(db, 'default')
    await writeFile(join(dir, 'cat.c'), 'int main(void) { return 1; }\n')
    await commitAll(dir, 'Add cat')
    expect(await overviewBasis(db, 'default')).toBe(before)
    const folder = await tempDir('corvus-overview-folder-')
    await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: folder })
    expect(await overviewBasis(db, 'default')).not.toBe(before)
  })

  it('writes once in the background, reuses the cache, and rewrites when stale', async () => {
    const db = openMemoryDb()
    const writer = new FakeWriter()
    const service = createOverviewService({ db, providers: [writer], detected: detected(writer) })

    expect(await service.get('default')).toMatchObject({ text: null, writing: false })
    expect(writer.calls).toHaveLength(0)

    await addSource(db, {
      notebookId: 'default',
      id: 'sysprog',
      kind: 'git',
      rootPath: await repo(),
    })
    const first = await service.get('default')
    expect(first).toMatchObject({ text: null, writing: true, available: true })
    // A second open while writing doesn't start another.
    await service.get('default')
    await service.settled('default')
    expect(writer.calls).toHaveLength(1)
    expect(writer.calls[0]?.text).toContain('sysprog')

    const cached = await service.get('default')
    expect(cached).toMatchObject({ text: writer.reply, writing: false, stale: false })
    expect(writer.calls).toHaveLength(1)
    expect(getStoredOverview(db, 'default')).toMatchObject({
      provider: 'fake',
      model: 'fake-model',
    })

    const folder = await tempDir('corvus-overview-folder-')
    await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: folder })
    writer.reply = 'Now with **notes**.'
    const stale = await service.get('default')
    expect(stale).toMatchObject({ text: 'You are studying **files** and **inodes**.', stale: true })
    expect(stale.writing).toBe(true)
    await service.settled('default')
    expect((await service.get('default')).text).toBe('Now with **notes**.')

    await service.refresh('default')
    await service.settled('default')
    expect(writer.calls).toHaveLength(3)
  })

  it('waits before retrying a failed write unless asked to refresh', async () => {
    const db = openMemoryDb()
    const writer = new FakeWriter()
    writer.fail = true
    const service = createOverviewService({ db, providers: [writer], detected: detected(writer) })
    await addSource(db, {
      notebookId: 'default',
      id: 'sysprog',
      kind: 'git',
      rootPath: await repo(),
    })
    await service.get('default')
    await service.settled('default')
    expect(await service.get('default')).toMatchObject({ text: null, writing: false })
    expect(writer.calls).toHaveLength(1)
    writer.fail = false
    await service.refresh('default')
    await service.settled('default')
    expect((await service.get('default')).text).toBe(writer.reply)
  })

  it('is unavailable without a provider that has complete()', async () => {
    const db = openMemoryDb()
    const service = createOverviewService({ db, providers: [], detected: detected() })
    await addSource(db, {
      notebookId: 'default',
      id: 'sysprog',
      kind: 'git',
      rootPath: await repo(),
    })
    expect(await service.get('default')).toEqual({
      text: null,
      writing: false,
      stale: false,
      available: false,
      createdAt: null,
    })
  })

  it('prefers the notebook default provider when it can complete', async () => {
    const db = openMemoryDb()
    const a = new FakeWriter('a')
    const b = new FakeWriter('b')
    db.prepare('UPDATE notebooks SET default_model_json = ? WHERE id = ?').run(
      JSON.stringify({ provider: 'b', model: 'default', effort: 'default', fastMode: false }),
      'default',
    )
    const service = createOverviewService({ db, providers: [a, b], detected: detected(a, b) })
    const dir = await repo()
    const record = await addSource(db, {
      notebookId: 'default',
      id: 'sysprog',
      kind: 'git',
      rootPath: dir,
    })
    await service.get('default')
    await service.settled('default')
    expect(a.calls).toHaveLength(0)
    expect(b.calls).toHaveLength(1)
    await deleteSource(db, record.id, { uploadsDir: '', booksDir: '' })
    expect((await service.get('default')).text).toBeNull()
  })

  it('cleans a reply into plain overview text', () => {
    expect(cleanOverview('```\n# Overview\n\nLine one.\nLine two.\n```')).toBe(
      'Line one. Line two.',
    )
    expect(cleanOverview('"Quoted."')).toBe('Quoted.')
    expect(cleanOverview('Read *The Book* on `statx()` and **inodes**, in snake_case_names.')).toBe(
      'Read The Book on statx() and **inodes**, in snake_case_names.',
    )
    expect(cleanOverview(`${'A sentence here. '.repeat(100)}`).length).toBeLessThanOrEqual(1200)
  })
})
