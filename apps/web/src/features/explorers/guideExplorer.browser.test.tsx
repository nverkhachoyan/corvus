import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { Markdown } from '../../ui/Markdown.tsx'

const SECTION = [
  'Before the explorer.',
  '',
  '::explorer{name=vfs-dispatch}',
  '',
  '::explorer{name=not-in-the-catalog}',
  '',
  'After the explorers.',
].join('\n')

describe('Explorer blocks in a guide', () => {
  it('loads a catalog explorer in place and names one the catalog lacks', async () => {
    await page.viewport(390, 844)
    const screen = await render(
      <Markdown
        content={SECTION}
        sourceIds={[]}
        activeRef={null}
        onSelectRef={() => {}}
        guideBlocks
      />,
    )

    const explorer = screen.getByRole('region', { name: 'VFS dispatch' })
    const vfat = explorer.getByRole('button', { name: 'vfat' })
    await expect.element(vfat).toBeVisible()
    await vfat.click()
    await expect.element(vfat).toHaveAttribute('aria-pressed', 'true')
    await explorer.getByRole('button', { name: 'Next' }).click()
    await expect.element(explorer.getByText(/^2\/\d+ /)).toBeVisible()

    await expect
      .element(screen.getByText(/places an explorer Corvus doesn't have: not-in-the-catalog/))
      .toBeVisible()
    await expect.element(screen.getByText('After the explorers.')).toBeVisible()
  })
})
