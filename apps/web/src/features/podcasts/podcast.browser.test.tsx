import type { PodcastDto } from '@corvus/shared/podcasts'
import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { createFakeApi } from '../../test/fakeApi.ts'

function makePodcast(overrides: Partial<PodcastDto> = {}): PodcastDto {
  const now = new Date().toISOString()
  return {
    id: 'pod-ready',
    notebookId: 'default',
    threadId: null,
    title: 'Inodes & Extents',
    status: 'ready',
    stageDetail: 'Ready',
    progressDone: 2,
    progressTotal: 2,
    scope: { query: 'filesystems' },
    options: {
      length: 'standard',
      speakers: [
        { speaker: 'Host1', name: 'Alex', voice: 'Kore' },
        { speaker: 'Host2', name: 'Sam', voice: 'Puck' },
      ],
    },
    durationSec: 215,
    bytes: 4096,
    model: 'sonnet',
    ttsModel: 'gemini-2.5-flash-preview-tts',
    error: null,
    files: 1,
    staleFiles: 0,
    createdAt: now,
    updatedAt: now,
    completedAt: now,
    audioUrl: '/api/podcasts/pod-ready/audio',
    provenance: [{ sourceId: 'notes', path: 'ch06.md', version: 'v1' }],
    script: {
      title: 'Inodes & Extents',
      summary: 'A two-host walkthrough of how Unix inodes index data blocks.',
      chapters: [
        { title: 'Intro', turnIndex: 0, startSec: 0 },
        { title: 'Indirect blocks', turnIndex: 1, startSec: 85 },
      ],
      turns: [
        {
          speaker: 'Host1',
          text: 'Today we are unpacking how inodes keep track of blocks.',
          citations: ['notes:ch06.md#L1-4'],
        },
        {
          speaker: 'Host2',
          text: 'Direct pointers cover small files, and indirect blocks handle larger ones.',
        },
      ],
    },
    ...overrides,
  }
}

describe('Podcast flows', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('queues a podcast from the Library Audio dialog and renders the ready player & transcript', async () => {
    await page.viewport(1440, 900)
    const ready = makePodcast()
    const api = createFakeApi({
      podcasts: [ready],
    })
    restoreApi = api.install()

    window.location.hash = '#/n/default/chat'
    await render(<App />)

    // Existing episode appears in the Library under Audio overviews.
    await expect.element(page.getByText('Audio overviews')).toBeVisible()
    await expect.element(page.getByRole('button', { name: /^Inodes & Extents/ })).toBeVisible()

    // Clicking + Audio opens the Podcast dialog and queues a new episode.
    await userEvent.click(page.getByRole('button', { name: 'New audio overview' }))
    await expect.element(page.getByRole('dialog')).toBeVisible()
    await userEvent.fill(page.getByLabelText('What should the hosts focus on?'), 'Virtual memory')
    await userEvent.click(page.getByRole('button', { name: 'Generate' }))

    await expect.element(page.getByText('Queued')).toBeVisible()

    // Navigate to the ready podcast from the Library and verify transcript & citations.
    await userEvent.click(page.getByRole('button', { name: /^Inodes & Extents/ }))
    await expect.element(page.getByRole('heading', { name: 'Inodes & Extents' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Play audio' })).toBeVisible()
    await expect
      .element(page.getByRole('button', { name: 'Open notes:ch06.md#L1-4' }))
      .toBeVisible()
  })

  it('shows unavailable notice in the Audio dialog when capability is disabled', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({
      podcastCapability: {
        available: false,
        reason: 'Set GEMINI_API_KEY in .env to enable Gemini multi-speaker podcast generation.',
      },
    })
    restoreApi = api.install()

    window.location.hash = '#/n/default/chat'
    await render(<App />)

    await userEvent.click(page.getByRole('button', { name: 'New audio overview' }))
    await expect.element(page.getByText(/Set GEMINI_API_KEY in \.env/)).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Generate' })).toBeDisabled()
  })
})
