import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { createFakeApi } from '../../test/fakeApi.ts'

describe('Add source from the rail', () => {
  let restoreApi: (() => void) | null = null

  afterEach(() => {
    restoreApi?.()
    restoreApi = null
  })

  it('opens a dialog where the id follows the path, and adds the source to the tree', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({ sources: [] })
    restoreApi = api.install()
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'Add source' }).click()
    const dialog = screen.getByRole('dialog', { name: 'Add a source' })
    await expect.element(dialog).toBeVisible()

    const path = dialog.getByLabelText('Root path')
    const id = dialog.getByLabelText('ID')
    await expect.element(path).toHaveFocus()
    await userEvent.type(path, '~/projects/System Programming')
    await expect.element(id).toHaveValue('system-programming')

    // An edited id stops following the path.
    await userEvent.clear(id)
    await userEvent.type(id, 'sysprog')
    await userEvent.type(path, '/')
    await expect.element(id).toHaveValue('sysprog')

    await dialog.getByRole('button', { name: 'Add & index' }).click()
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(screen.getByRole('button', { name: /sysprog/ }).first()).toBeVisible()
  })

  it('opens More options when a role glob is invalid', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({ sources: [] })
    restoreApi = api.install()
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'Add source' }).click()
    const dialog = screen.getByRole('dialog', { name: 'Add a source' })
    await userEvent.type(dialog.getByLabelText('Root path'), '/srv/notes')
    await dialog.getByRole('button', { name: 'More options' }).click()
    await userEvent.type(dialog.getByLabelText('Role globs'), 'book/**')
    await dialog.getByRole('button', { name: 'More options' }).click()
    await dialog.getByRole('button', { name: 'Add & index' }).click()

    await expect.element(dialog.getByLabelText('Role globs')).toBeVisible()
    await expect.element(dialog.getByText(/Invalid role line/)).toBeVisible()
  })
})
