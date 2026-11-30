import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { ExplorerMount } from './ExplorerMount.tsx'

describe('ExplorerMount', () => {
  it('loads a catalog explorer in place and names one the catalog lacks', async () => {
    await page.viewport(390, 844)
    const screen = await render(
      <div>
        <p>Before the explorer.</p>
        <ExplorerMount name="vfs-dispatch" preset={{}} />
        <ExplorerMount name="not-in-the-catalog" preset={{}} />
        <p>After the explorers.</p>
      </div>,
    )

    const explorer = screen.getByRole('region', { name: 'VFS dispatch' })
    const vfat = explorer.getByRole('button', { name: 'vfat' })
    await expect.element(vfat).toBeVisible()
    await vfat.click()
    await expect.element(vfat).toHaveAttribute('aria-pressed', 'true')
    await explorer.getByRole('button', { name: 'Next' }).click()
    await expect.element(explorer.getByText(/^2\/\d+ /)).toBeVisible()

    await expect
      .element(screen.getByText(/Corvus doesn't have the explorer not-in-the-catalog/))
      .toBeVisible()
    await expect.element(screen.getByText('After the explorers.')).toBeVisible()
  })
})
