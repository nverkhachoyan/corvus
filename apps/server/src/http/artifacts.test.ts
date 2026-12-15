import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  AddMissedCardsResponse,
  ArtifactDto,
  ArtifactSummaryDto,
  AttemptDto,
  MissedCardsDto,
} from '@corvus/shared/artifacts'
import type { ApiError } from '@corvus/shared/common'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { saveGenerated } from '../artifacts/save.ts'
import { addSource, loadSource } from '../registry.ts'
import { createTestApp, fakeChatProvider } from './app.fixtures.ts'

describe('HTTP artifacts routes', () => {
  it('lists, shows, scores and deletes artifacts', async () => {
    const folderDir = await tempDir('corvus-test-artifacts-')
    await writeFile(join(folderDir, 'fs.md'), '# Inodes\n\nNames live in directories.\n')
    const { db, app } = createTestApp({ providers: [fakeChatProvider()] })
    await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: folderDir })
    const saved = await saveGenerated(
      db,
      (id) => loadSource(db, id),
      {
        kind: 'quiz',
        title: 'Inodes',
        scope: { query: 'inodes' },
        payload: {
          questions: [
            {
              prompt: 'Where do names live?',
              choices: ['Inode', 'Directory'],
              answer: 1,
              explanation: 'Directories.',
              citations: ['notes:fs.md#L3'],
            },
          ],
        },
      },
      { notebookId: 'default', threadId: null, model: 'haiku' },
    )
    if (!saved.ok) throw new Error(saved.errors.join('\n'))

    const list = (await (
      await app.request('/api/notebooks/default/artifacts')
    ).json()) as ArtifactSummaryDto[]
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: saved.id, kind: 'quiz', itemCount: 1, files: 1 })

    const detailRes = await app.request(`/api/artifacts/${saved.id}`)
    const detail = (await detailRes.json()) as ArtifactDto
    expect(detail.kind).toBe('quiz')
    expect(detail.provenance[0]?.path).toBe('fs.md')

    const post = (answers: unknown) =>
      app.request(`/api/artifacts/${saved.id}/attempts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers }),
      })
    const attemptRes = await post([1])
    expect(attemptRes.status).toBe(201)
    expect(((await attemptRes.json()) as AttemptDto).score).toBe(1)
    expect((await post([0, 1])).status).toBe(400)
    expect((await post(['x'])).status).toBe(400)
    const rated = await app.request(`/api/artifacts/${saved.id}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers: [0], confidence: ['sure'] }),
    })
    expect(((await rated.json()) as AttemptDto).confidence).toEqual(['sure'])
    const badLevel = await app.request(`/api/artifacts/${saved.id}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers: [0], confidence: ['certain'] }),
    })
    expect(badLevel.status).toBe(400)
    const postBody = (body: unknown) =>
      app.request(`/api/artifacts/${saved.id}/attempts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    const written = await postBody({ answers: [0], typed: ['tmpfs'] })
    expect(((await written.json()) as AttemptDto).typed).toEqual(['tmpfs'])
    expect((await postBody({ answers: [0], typed: [3] })).status).toBe(400)
    expect((await postBody({ answers: [0], typed: ['a', 'b'] })).status).toBe(400)

    const after = (await (await app.request(`/api/artifacts/${saved.id}`)).json()) as ArtifactDto
    expect(after.attempts.map((a) => a.confidence ?? null)).toEqual([null, ['sure'], null])
    expect(after.attempts[0]?.typed).toEqual(['tmpfs'])

    expect((await app.request('/api/artifacts/nope')).status).toBe(404)
    expect((await app.request(`/api/artifacts/${saved.id}`, { method: 'DELETE' })).status).toBe(200)
    const gone = await app.request(`/api/artifacts/${saved.id}`)
    expect(gone.status).toBe(404)
    expect(((await gone.json()) as ApiError).error).toMatch(/not found/)
    db.close()
  })

  it('turns missed quiz questions into flashcards', async () => {
    const folderDir = await tempDir('corvus-test-missed-')
    await writeFile(join(folderDir, 'fs.md'), '# Inodes\n\nNames live in directories.\n')
    const { db, app } = createTestApp({ providers: [fakeChatProvider()] })
    await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: folderDir })
    const saved = await saveGenerated(
      db,
      (id) => loadSource(db, id),
      {
        kind: 'quiz',
        title: 'Inodes',
        scope: { query: 'inodes' },
        payload: {
          questions: [
            {
              prompt: 'Where do names live?',
              choices: ['Inode', 'Directory'],
              answer: 1,
              explanation: 'Directories.',
              citations: ['notes:fs.md#L3'],
            },
          ],
        },
      },
      { notebookId: 'default', threadId: null, model: 'haiku' },
    )
    if (!saved.ok) throw new Error(saved.errors.join('\n'))
    const url = `/api/artifacts/${saved.id}/missed-cards`
    const post = (body: unknown) =>
      app.request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

    expect((await (await app.request(url)).json()) as MissedCardsDto).toEqual({
      deck: null,
      questions: [],
    })
    const added = await post({ questions: [0] })
    expect(added.status).toBe(201)
    const body = (await added.json()) as AddMissedCardsResponse
    expect(body).toMatchObject({ added: 1, questions: [0], deck: { title: 'Missed: Inodes' } })
    const again = await post({ questions: [0] })
    expect(again.status).toBe(200)
    expect(((await again.json()) as AddMissedCardsResponse).added).toBe(0)
    expect((await (await app.request(url)).json()) as MissedCardsDto).toEqual({
      deck: body.deck,
      questions: [0],
    })

    const deck = (await (
      await app.request(`/api/artifacts/${body.deck?.id ?? ''}`)
    ).json()) as ArtifactDto
    expect(deck).toMatchObject({ kind: 'flashcards', dueCount: 1 })

    expect((await post({ questions: [1] })).status).toBe(400)
    expect((await post({ questions: [] })).status).toBe(400)
    expect((await post({ questions: ['x'] })).status).toBe(400)
    expect((await app.request(`/api/artifacts/${body.deck?.id ?? ''}/missed-cards`)).status).toBe(
      400,
    )
    expect((await app.request('/api/artifacts/nope/missed-cards')).status).toBe(404)
    db.close()
  })

  it('reports live provenance staleness on artifacts list and detail', async () => {
    const dir = await tempDir('corvus-test-stale-')
    const filePath = join(dir, 'notes.md')
    await writeFile(filePath, '# Chapter 6\n\nInodes and extents.\n')
    const { db, app } = createTestApp({ providers: [fakeChatProvider()] })
    await addSource(db, { notebookId: 'default', id: 'study', kind: 'folder', rootPath: dir })

    const saved = await saveGenerated(
      db,
      (id) => loadSource(db, id),
      {
        kind: 'quiz',
        title: 'Extents quiz',
        scope: { refs: ['study:notes.md'] },
        payload: {
          questions: [
            {
              prompt: 'What is an extent?',
              choices: ['A contiguous run of blocks', 'A symlink'],
              answer: 0,
              explanation: 'Extents map contiguous runs.',
              citations: ['study:notes.md#L1-3'],
            },
          ],
        },
      },
      { notebookId: 'default', threadId: null, model: 'fake' },
    )
    if (!saved.ok) throw new Error(saved.errors.join('\n'))

    const freshList = (await (
      await app.request('/api/notebooks/default/artifacts')
    ).json()) as ArtifactSummaryDto[]
    expect(freshList[0]?.staleFiles).toBe(0)
    const freshDetail = (await (
      await app.request(`/api/artifacts/${saved.id}`)
    ).json()) as ArtifactDto
    expect(freshDetail.staleFiles).toBe(0)
    expect(freshDetail.provenance[0]?.stale).toBe(false)
    expect(freshDetail.provenance[0]?.missing).toBe(false)

    await writeFile(filePath, '# Chapter 6\n\nInodes, indirect blocks, and extents.\n')
    const staleList = (await (
      await app.request('/api/notebooks/default/artifacts')
    ).json()) as ArtifactSummaryDto[]
    expect(staleList[0]?.staleFiles).toBe(1)
    const staleDetail = (await (
      await app.request(`/api/artifacts/${saved.id}`)
    ).json()) as ArtifactDto
    expect(staleDetail.staleFiles).toBe(1)
    expect(staleDetail.provenance[0]?.stale).toBe(true)
    expect(staleDetail.provenance[0]?.missing).toBe(false)
    expect(staleDetail.provenance[0]?.currentVersion).not.toBe(staleDetail.provenance[0]?.version)

    const attemptRes = await app.request(`/api/artifacts/${saved.id}/attempts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ answers: [0] }),
    })
    expect(attemptRes.status).toBe(201)

    const regenerated = await saveGenerated(
      db,
      (id) => loadSource(db, id),
      {
        kind: 'quiz',
        title: 'Stale test (updated)',
        scope: { refs: ['study:notes.md'] },
        payload: {
          questions: [
            {
              prompt: 'What does ch6 cover now?',
              choices: ['Extents', 'Sockets'],
              answer: 0,
              explanation: 'Line 3 mentions extents.',
              citations: ['study:notes.md#L3'],
            },
          ],
        },
        replaces: saved.id,
      },
      { notebookId: 'default', threadId: null, model: 'test' },
    )
    if (!regenerated.ok) throw new Error(regenerated.errors.join('\n'))
    expect(regenerated.replaced).toBe(true)

    const refreshedList = (await (
      await app.request('/api/notebooks/default/artifacts')
    ).json()) as ArtifactSummaryDto[]
    expect(refreshedList).toHaveLength(1)
    expect(refreshedList[0]?.staleFiles).toBe(0)
    expect(refreshedList[0]?.attemptCount).toBe(1)
    expect(refreshedList[0]?.revision).toBe(2)

    const refreshedDetail = (await (
      await app.request(`/api/artifacts/${saved.id}`)
    ).json()) as ArtifactDto
    expect(refreshedDetail.staleFiles).toBe(0)
    expect(refreshedDetail.provenance[0]?.stale).toBe(false)
    expect(refreshedDetail.provenance[0]?.version).toBe(
      refreshedDetail.provenance[0]?.currentVersion,
    )
    expect(refreshedDetail.attempts).toHaveLength(1)
    expect(refreshedDetail.attempts[0]?.revision).toBe(1)

    await rm(filePath)
    const missingDetail = (await (
      await app.request(`/api/artifacts/${saved.id}`)
    ).json()) as ArtifactDto
    expect(missingDetail.staleFiles).toBe(1)
    expect(missingDetail.provenance[0]?.stale).toBe(true)
    expect(missingDetail.provenance[0]?.missing).toBe(true)
    expect(missingDetail.provenance[0]?.currentVersion).toBeNull()
    db.close()
  })
})
