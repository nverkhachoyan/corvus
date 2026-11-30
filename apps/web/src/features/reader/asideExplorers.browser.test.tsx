import type { AsideDto } from '@corvus/shared'
import { EXPLORERS } from '@corvus/shared/explorers'
import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { useAsidesStore } from '../../state/asides.ts'
import { AsideList } from './Aside.tsx'

const names = Object.keys(EXPLORERS)

const asides: AsideDto[] = names.map((name, i) => ({
  id: `a${i}`,
  bookId: 'b',
  block: `b00000${i}`,
  file: 'ch06/01-x.md',
  scope: 'paragraph',
  kind: 'explain',
  title: name,
  body: 'Note.',
  cites: [],
  outside: [],
  explorer: { name, preset: {}, sentence: `Try ${name}.` },
  createdAt: '2026-11-29T10:00:00Z',
  createdBy: 'corvus',
  stale: false,
  missing: false,
}))

describe('Every catalog explorer in an aside', () => {
  it('loads at 390px without scrolling sideways', async () => {
    await page.viewport(390, 844)
    for (const a of asides) {
      if (!useAsidesStore.getState().open.has(a.id)) useAsidesStore.getState().toggle(a.id)
    }
    const screen = await render(
      <div className="reader-page" style={{ padding: '0 16px', boxSizing: 'border-box' }}>
        <AsideList asides={asides} sourceIds={[]} onCite={() => {}} />
      </div>,
    )
    for (const name of names) {
      const title = EXPLORERS[name as keyof typeof EXPLORERS].title
      await expect.element(screen.getByRole('region', { name: title })).toBeVisible()
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(
      document.querySelectorAll('.explorer-state[data-error], .state-line--error').length,
    ).toBe(0)
    const root = document.documentElement
    expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
    for (const host of document.querySelectorAll<HTMLElement>('.explorer-host')) {
      expect(host.scrollWidth, host.getAttribute('aria-label') ?? '').toBeLessThanOrEqual(
        host.clientWidth + 1,
      )
    }
  })
})
