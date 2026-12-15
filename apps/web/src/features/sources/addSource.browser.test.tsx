import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/App.tsx'
import { useLayoutStore } from '../../state/layout.ts'
import { createFakeApi, makeSource } from '../../test/fakeApi.ts'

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
    await dialog.getByRole('button', { name: 'Folder or repo' }).click()

    const path = dialog.getByLabelText('Path or repository address')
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

  it('clones a repository when the path is an https address', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({ sources: [] })
    restoreApi = api.install()
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'Add source' }).click()
    const dialog = screen.getByRole('dialog', { name: 'Add a source' })
    await dialog.getByRole('button', { name: 'Folder or repo' }).click()
    await userEvent.type(
      dialog.getByLabelText('Path or repository address'),
      'https://github.com/someone/Ostep-Notes.git',
    )
    await expect.element(dialog.getByLabelText('ID')).toHaveValue('ostep-notes')
    await expect.element(dialog.getByText(/pulls it every hour/)).toBeVisible()

    await dialog.getByRole('button', { name: 'Clone & index' }).click()
    await expect.element(dialog).not.toBeInTheDocument()
    expect(api.sources.find((s) => s.id === 'ostep-notes')?.remote?.url).toBe(
      'https://github.com/someone/Ostep-Notes.git',
    )
  })

  it('opens More options when a role glob is invalid', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({ sources: [] })
    restoreApi = api.install()
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'Add source' }).click()
    const dialog = screen.getByRole('dialog', { name: 'Add a source' })
    await dialog.getByRole('button', { name: 'Folder or repo' }).click()
    await userEvent.type(dialog.getByLabelText('Path or repository address'), '/srv/notes')
    await dialog.getByRole('button', { name: 'More options' }).click()
    await userEvent.type(dialog.getByLabelText('Role globs'), 'book/**')
    await dialog.getByRole('button', { name: 'More options' }).click()
    await dialog.getByRole('button', { name: 'Add & index' }).click()

    await expect.element(dialog.getByLabelText('Role globs')).toBeVisible()
    await expect.element(dialog.getByText(/Invalid role line/)).toBeVisible()
  })

  it('uploads Markdown files as file sources with ids from their names', async () => {
    await page.viewport(1440, 900)
    const api = createFakeApi({
      sources: [makeSource({ id: 'notes', kind: 'folder', git: null })],
    })
    restoreApi = api.install()
    const screen = await render(<App />)

    await screen.getByRole('button', { name: 'Add source' }).click()
    const dialog = screen.getByRole('dialog', { name: 'Add a source' })
    await expect
      .element(dialog.getByRole('button', { name: 'Upload files' }))
      .toHaveAttribute('aria-pressed', 'true')

    const input = dialog.element().querySelector<HTMLInputElement>('input[type="file"]')
    expect(input).not.toBeNull()
    if (!input) return
    await userEvent.upload(input, [
      new File(['# Notes\n\nInodes.\n'], 'notes.md', { type: 'text/markdown' }),
      new File(['# Ch 6\n'], 'Ch 6 summary.markdown'),
      new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' }),
    ])

    // notes is taken by a folder source, so the first upload gets notes-2.
    await expect.element(dialog.getByLabelText('ID for notes.md')).toHaveValue('notes-2')
    await expect
      .element(dialog.getByLabelText('ID for Ch 6 summary.markdown'))
      .toHaveValue('ch-6-summary')
    await expect.element(dialog.getByText('Not a Markdown file')).toBeVisible()

    await dialog.getByRole('button', { name: 'Add 2 files' }).click()
    await expect.element(dialog).not.toBeInTheDocument()

    const row = screen.getByRole('button', { name: /Uploaded file: notes-2/ })
    await expect.element(row).toBeVisible()
    await expect
      .element(screen.getByRole('button', { name: /Uploaded file: ch-6-summary/ }))
      .toBeVisible()
    await row.click()
    await expect.poll(() => useLayoutStore.getState().fileRef).toBe('notes-2:notes.md')
  })
})
