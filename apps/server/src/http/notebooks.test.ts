import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { NotebookDto, StatusDto } from '@corvus/shared/notebooks'
import type { ProviderDto } from '@corvus/shared/providers'
import type { SearchHitDto } from '@corvus/shared/sources'
import { commitAll, git, tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { indexSource } from '../index/indexer.ts'
import { addSource } from '../registry.ts'
import type { Watcher } from '../watch/watcher.ts'
import { createTestApp, fakeChatProvider } from './app.fixtures.ts'

describe('HTTP notebooks, status, and providers routes', () => {
  it('returns status shape with files/chunks counts, git branch/head, watching flag', async () => {
    const watchers = new Map<string, Watcher>()
    const fakeWatcher: Watcher = { close: async () => {}, idle: async () => {} }
    watchers.set('git-src', fakeWatcher)

    const provider = fakeChatProvider()
    const { db, app } = createTestApp({ providers: [provider], watchers })

    const gitDir = await tempDir('corvus-test-git-')
    await git(gitDir, 'init')
    await git(gitDir, 'checkout', '-b', 'feature-status')
    await writeFile(join(gitDir, 'hello.c'), 'int main() { return 0; }\n')
    const headSha = await commitAll(gitDir, 'initial commit')

    const folderDir = await tempDir('corvus-test-folder-')
    await writeFile(join(folderDir, 'notes.md'), '# Notes\nSome content\n')

    const gitSource = await addSource(db, {
      notebookId: 'default',
      id: 'git-src',
      kind: 'git',
      rootPath: gitDir,
    })
    const folderSource = await addSource(db, {
      notebookId: 'default',
      id: 'folder-src',
      kind: 'folder',
      rootPath: folderDir,
    })

    await indexSource(db, gitSource)
    await indexSource(db, folderSource)

    const res = await app.request('/api/notebooks/default/status')
    expect(res.status).toBe(200)
    const status = (await res.json()) as StatusDto

    expect(status.providers).toHaveLength(1)
    expect(status.providers[0]).toEqual({
      id: 'fake-provider',
      label: 'Fake Provider',
      available: true,
      detail: 'ready',
      models: [
        {
          id: 'default',
          label: 'Default',
          note: 'Default model',
          efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
          fastMode: true,
        },
        {
          id: 'sonnet',
          label: 'Sonnet',
          efforts: ['low', 'medium', 'high'],
        },
      ],
    })

    expect(status.sources).toHaveLength(2)

    const gitDto = status.sources.find((s) => s.id === 'git-src')
    expect(gitDto).toBeDefined()
    expect(gitDto?.kind).toBe('git')
    expect(gitDto?.files).toBe(1)
    expect(gitDto?.chunks).toBeGreaterThan(0)
    expect(gitDto?.watching).toBe(true)
    expect(gitDto?.git).toEqual({
      branch: 'feature-status',
      head: headSha,
      uncommitted: 0,
      changes: [],
    })

    const folderDto = status.sources.find((s) => s.id === 'folder-src')
    expect(folderDto).toBeDefined()
    expect(folderDto?.kind).toBe('folder')
    expect(folderDto?.files).toBe(1)
    expect(folderDto?.chunks).toBeGreaterThan(0)
    expect(folderDto?.watching).toBe(false)
    expect(folderDto?.git).toBeNull()

    await writeFile(join(gitDir, 'hello.c'), 'int main() { return 1; }\n')
    await mkdir(join(gitDir, 'ch6'))
    await writeFile(join(gitDir, 'ch6', 'new.c'), 'int x;\n')
    const dirty = (await (await app.request('/api/notebooks/default/status')).json()) as StatusDto
    const dirtyGit = dirty.sources.find((s) => s.id === 'git-src')?.git
    expect(dirtyGit?.uncommitted).toBe(2)
    expect(dirtyGit?.changes).toHaveLength(2)
    expect(dirtyGit?.changes).toContainEqual({ path: 'ch6/', status: '??' })
    expect(dirtyGit?.changes).toContainEqual({ path: 'hello.c', status: ' M' })

    db.close()
  })

  it('supports providers endpoint with caching and includes fastModeUnavailable', async () => {
    const provider = fakeChatProvider()
    provider.fastModeBlockedReason = 'Fast mode needs a first-party Anthropic account'
    const { db, app } = createTestApp({ providers: [provider] })

    const res = await app.request('/api/providers')
    expect(res.status).toBe(200)
    const list = (await res.json()) as ProviderDto[]
    expect(list).toEqual([
      {
        id: 'fake-provider',
        label: 'Fake Provider',
        available: true,
        detail: 'ready',
        fastModeUnavailable: 'Fast mode needs a first-party Anthropic account',
        models: [
          {
            id: 'default',
            label: 'Default',
            note: 'Default model',
            efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
            fastMode: true,
          },
          { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'medium', 'high'] },
        ],
      },
    ])
    db.close()
  })

  it('lists, creates, renames and deletes notebooks, and scopes nested lists to one', async () => {
    const folderDir = await tempDir('corvus-test-nb-')
    await writeFile(join(folderDir, 'a.md'), '# A\nAbout inodes.\n')
    const { db, app } = createTestApp({ providers: [fakeChatProvider()] })
    const json = (body: unknown) => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

    const created = await app.request('/api/notebooks', json({ name: 'Operating systems' }))
    expect(created.status).toBe(201)
    expect(await created.json()).toMatchObject({ id: 'operating-systems', sources: 0, chats: 0 })
    expect((await app.request('/api/notebooks', json({ name: ' ' }))).status).toBe(400)

    const nb = '/api/notebooks/operating-systems'
    expect(
      (await app.request(`${nb}/sources`, json({ id: 'os-notes', path: folderDir }))).status,
    ).toBe(201)
    const dup = await app.request(
      '/api/notebooks/default/sources',
      json({ id: 'os-notes', path: folderDir }),
    )
    expect(dup.status).toBe(400)
    expect(await dup.json()).toEqual({
      error: 'Source id os-notes is already used in notebook operating-systems',
    })
    expect((await app.request(`${nb}/threads`, json({}))).status).toBe(201)

    const list = (await (await app.request('/api/notebooks')).json()) as NotebookDto[]
    expect(list.map((n) => [n.id, n.sources, n.chats])).toEqual([
      ['operating-systems', 1, 1],
      ['default', 0, 0],
    ])

    const defaultStatus = (await (
      await app.request('/api/notebooks/default/status')
    ).json()) as StatusDto
    expect(defaultStatus.sources).toEqual([])
    const hits = (await (await app.request(`${nb}/search?q=inodes`)).json()) as SearchHitDto[]
    expect(hits.map((h) => h.sourceId)).toEqual(['os-notes'])
    expect(await (await app.request('/api/notebooks/default/search?q=inodes')).json()).toEqual([])
    expect(await (await app.request('/api/notebooks/default/threads')).json()).toEqual([])

    expect((await app.request('/api/notebooks/nope/threads')).status).toBe(404)
    expect((await app.request('/api/notebooks/nope/status')).status).toBe(404)

    const renamed = await app.request(nb, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'OS' }),
    })
    expect(await renamed.json()).toMatchObject({ id: 'operating-systems', name: 'OS' })

    expect((await app.request(nb, { method: 'DELETE' })).status).toBe(200)
    expect((await app.request(nb, { method: 'DELETE' })).status).toBe(404)
    const after = (await (await app.request('/api/notebooks')).json()) as NotebookDto[]
    expect(after.map((n) => n.id)).toEqual(['default'])
    expect(existsSync(join(folderDir, 'a.md'))).toBe(true)

    db.close()
  })
})
