import type { DatabaseSync } from 'node:sqlite'
import type {
  ArtifactDto,
  ArtifactSummaryDto,
  DeckProgressDto,
  DueQueueDto,
  ReviewFlashcardResponse,
  UndoFlashcardReviewResponse,
} from '@corvus/shared/artifacts'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { saveArtifact } from '../artifacts/store.ts'
import { openMemoryDb } from '../store/db.ts'
import { createApp } from './app.ts'

describe('flashcard FSRS HTTP routes', () => {
  let db: DatabaseSync
  let app: ReturnType<typeof createApp>

  beforeEach(() => {
    db = openMemoryDb()
    app = createApp({
      db,
      providers: [],
      watchers: new Map(),
      startWatcher: async () => {},
    })
  })

  afterEach(() => {
    db.close()
  })

  function saveDeck(title: string, cardCount = 2): string {
    return saveArtifact(db, {
      kind: 'flashcards',
      title,
      scope: { query: 'test' },
      model: 'test-model',
      notebookId: 'default',
      threadId: null,
      provenance: [],
      payload: {
        cards: Array.from({ length: cardCount }, (_, i) => ({
          front: `${title} Q${i + 1}`,
          back: `${title} A${i + 1}`,
          citations: ['src:file.md#L1-2'],
        })),
      },
    })
  }

  it('serves the notebook due queue, persists ratings, and updates artifact due counts', async () => {
    const d1 = saveDeck('Deck 1', 2)
    saveDeck('Deck 2', 1)

    const initialRes = await app.request('/api/notebooks/default/flashcards/due')
    expect(initialRes.status).toBe(200)
    const initial = (await initialRes.json()) as DueQueueDto
    expect(initial.dueCount).toBe(3)
    expect(initial.newCount).toBe(3)
    expect(initial.totalCards).toBe(3)

    // Filter to one deck.
    const singleRes = await app.request(`/api/notebooks/default/flashcards/due?artifactId=${d1}`)
    expect(singleRes.status).toBe(200)
    const single = (await singleRes.json()) as DueQueueDto
    expect(single.dueCount).toBe(2)
    expect(single.items.every((item) => item.artifactId === d1)).toBe(true)

    // Review card 0 of Deck 1 as Easy.
    const reviewRes = await app.request(`/api/artifacts/${d1}/cards/0/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 'easy' }),
    })
    expect(reviewRes.status).toBe(200)
    const reviewed = (await reviewRes.json()) as ReviewFlashcardResponse
    expect(reviewed.schedule.state).toBe('review')
    expect(reviewed.schedule.reps).toBe(1)
    expect(reviewed.schedule.isDue).toBe(false)

    // Artifact list and detail reflect updated dueCount.
    const listRes = await app.request('/api/notebooks/default/artifacts')
    expect(listRes.status).toBe(200)
    const list = (await listRes.json()) as ArtifactSummaryDto[]
    const d1Summary = list.find((a) => a.id === d1)
    expect(d1Summary?.dueCount).toBe(1)
    expect(d1Summary?.nextDueAt).toBe(reviewed.schedule.dueAt)

    const detailRes = await app.request(`/api/artifacts/${d1}`)
    expect(detailRes.status).toBe(200)
    const detail = (await detailRes.json()) as ArtifactDto
    expect(detail.dueCount).toBe(1)
    expect(detail.nextDueAt).toBe(reviewed.schedule.dueAt)
  })

  it('validates notebook, artifact, card index, and rating payload', async () => {
    const d1 = saveDeck('Deck 1', 1)

    expect((await app.request('/api/notebooks/missing/flashcards/due')).status).toBe(404)
    expect(
      (await app.request('/api/notebooks/default/flashcards/due?artifactId=nope')).status,
    ).toBe(404)
    expect(
      (
        await app.request(`/api/artifacts/${d1}/cards/abc/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rating: 'good' }),
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await app.request(`/api/artifacts/${d1}/cards/5/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rating: 'good' }),
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await app.request(`/api/artifacts/${d1}/cards/0/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rating: 'invalid' }),
        })
      ).status,
    ).toBe(400)
  })

  it('undoes only the newest rating of a card and restores its due state', async () => {
    const d1 = saveDeck('Deck 1', 1)
    const rate = async (rating: string) =>
      (await (
        await app.request(`/api/artifacts/${d1}/cards/0/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rating }),
        })
      ).json()) as ReviewFlashcardResponse
    const undo = (reviewId: string, index = '0', deck = d1) =>
      app.request(`/api/artifacts/${deck}/cards/${index}/reviews/${reviewId}`, {
        method: 'DELETE',
      })

    const first = await rate('easy')
    const second = await rate('again')
    expect((await undo(first.reviewId)).status).toBe(409)
    expect((await undo(second.reviewId, 'x')).status).toBe(400)
    expect((await undo(second.reviewId, '0', 'nope')).status).toBe(404)

    const restoredRes = await undo(second.reviewId)
    expect(restoredRes.status).toBe(200)
    const restored = (await restoredRes.json()) as UndoFlashcardReviewResponse
    expect(restored.schedule).toEqual(first.schedule)
    expect((await undo(second.reviewId)).status).toBe(409)

    expect((await undo(first.reviewId)).status).toBe(200)
    const queue = (await (
      await app.request('/api/notebooks/default/flashcards/due')
    ).json()) as DueQueueDto
    expect(queue.newCount).toBe(1)
  })

  it("reports a deck's progress and refuses quizzes and unknown ids", async () => {
    const deck = saveDeck('Deck', 3)
    const rate = (index: number, rating: string) =>
      app.request(`/api/artifacts/${deck}/cards/${index}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating }),
      })
    await rate(0, 'easy')
    await rate(1, 'good')

    const res = await app.request(`/api/artifacts/${deck}/progress`)
    expect(res.status).toBe(200)
    const progress = (await res.json()) as DeckProgressDto
    expect(progress.stages).toEqual({ new: 1, learning: 1, young: 1, mature: 0 })
    expect(progress.retention).toEqual({ days: 30, reviews: 0, remembered: 0 })
    expect(progress.upcoming.dueAt).toHaveLength(1)

    const quiz = saveArtifact(db, {
      kind: 'quiz',
      title: 'Quiz',
      scope: { query: 'test' },
      model: 'test-model',
      notebookId: 'default',
      threadId: null,
      provenance: [],
      payload: {
        questions: [
          {
            prompt: 'Q',
            choices: ['a', 'b'],
            answer: 0,
            explanation: 'e',
            citations: ['src:f#L1'],
          },
        ],
      },
    })
    expect((await app.request(`/api/artifacts/${quiz}/progress`)).status).toBe(400)
    expect((await app.request('/api/artifacts/nope/progress')).status).toBe(404)
  })
})
