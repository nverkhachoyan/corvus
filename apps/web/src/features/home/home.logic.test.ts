import type { NotebookDto } from '@corvus/shared/notebooks'
import { describe, expect, it } from 'vitest'
import { notebookActivity, notebookContents } from './home.logic.ts'

const NOW = Date.parse('2026-11-29T12:00:00.000Z')

function notebook(overrides: Partial<NotebookDto> = {}): NotebookDto {
  return {
    id: 'default',
    name: 'My notebook',
    createdAt: '2026-11-20T12:00:00.000Z',
    sources: 0,
    chats: 0,
    artifacts: 0,
    updatedAt: '2026-11-20T12:00:00.000Z',
    defaultModel: null,
    coverUrl: null,
    ...overrides,
  }
}

describe('home logic', () => {
  it('lists what a notebook holds, leaving out what is empty', () => {
    expect(notebookContents(notebook())).toBe('Empty')
    expect(notebookContents(notebook({ sources: 1, chats: 26, artifacts: 2 }))).toBe(
      '1 source · 26 chats · 2 in the library',
    )
    expect(notebookContents(notebook({ sources: 3, chats: 1 }))).toBe('3 sources · 1 chat')
  })

  it('says when a notebook was last used, or created if nothing happened in it', () => {
    expect(notebookActivity(notebook(), NOW)).toMatch(/^Created /)
    expect(
      notebookActivity(notebook({ chats: 1, updatedAt: '2026-11-29T10:00:00.000Z' }), NOW),
    ).toBe('Active 2h ago')
  })
})
