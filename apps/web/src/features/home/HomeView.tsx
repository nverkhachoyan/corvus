import './home.css'
import type { NotebookDto } from '@corvus/shared'
import { Link } from '@tanstack/react-router'
import { Bird, Plus, Settings } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import {
  useCreateNotebook,
  useDeleteNotebook,
  useNotebooks,
  useRenameNotebook,
} from '../../api/notebooks.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { useTheme } from '../../lib/theme.ts'
import { confirm } from '../../state/confirm.ts'
import { openNotebook } from '../../state/route.ts'
import { Hint } from '../../ui/Hint.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { NotebookModelDialog } from '../settings/NotebookModelDialog.tsx'
import { SettingsDialog } from '../settings/SettingsDialog.tsx'
import { notebookActivity, notebookContents } from './home.logic.ts'
import { NotebookMenu } from './NotebookMenu.tsx'

/** `#/`: the notebooks, each with its own sources, chats and library (ADR-0010). */
export function HomeView() {
  const [theme, setTheme] = useTheme()
  const notebooksQuery = useNotebooks()
  const notebooks = notebooksQuery.data ?? []
  const createMutation = useCreateNotebook()
  const renameMutation = useRenameNotebook()
  const deleteMutation = useDeleteNotebook()

  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [modelFor, setModelFor] = useState<NotebookDto | null>(null)

  async function handleCreate(e: FormEvent): Promise<void> {
    e.preventDefault()
    const name = newName.trim()
    if (!name) return
    setNotice(null)
    try {
      const created = await createMutation.mutateAsync(name)
      setCreating(false)
      setNewName('')
      void openNotebook(created.id)
    } catch (err) {
      setNotice(queryErrorMessage(err, 'Could not create the notebook'))
    }
  }

  function startRename(notebook: NotebookDto): void {
    setRenamingId(notebook.id)
    setRenameValue(notebook.name)
  }

  function commitRename(notebook: NotebookDto): void {
    setRenamingId(null)
    const name = renameValue.trim()
    if (!name || name === notebook.name) return
    renameMutation.mutate(
      { id: notebook.id, name },
      { onError: (err) => setNotice(queryErrorMessage(err, 'Could not rename the notebook')) },
    )
  }

  async function handleDelete(notebook: NotebookDto): Promise<void> {
    const confirmed = await confirm({
      title: `Delete "${notebook.name}"?`,
      description:
        `Its chats, quizzes and decks are deleted and its sources removed from Corvus. ` +
        'Repositories and folders stay on disk.',
      confirmLabel: 'Delete notebook',
      destructive: true,
    })
    if (!confirmed) return
    setNotice(null)
    try {
      await deleteMutation.mutateAsync(notebook.id)
    } catch (err) {
      setNotice(queryErrorMessage(err, 'Could not delete the notebook'))
    }
  }

  const error = notebooksQuery.error
    ? queryErrorMessage(notebooksQuery.error, "Can't reach the Corvus server.")
    : null

  return (
    <div className="home">
      <header className="home-bar">
        <span className="wordmark">
          <span className="wordmark-mark" aria-hidden="true">
            <Bird size={14} strokeWidth={2.25} />
          </span>
          <span>Corvus</span>
        </span>
        <Hint label="Settings" side="bottom" align="end">
          <button
            type="button"
            className="btn btn--ghost btn--icon home-settings"
            aria-label="Settings"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={16} aria-hidden="true" />
          </button>
        </Hint>
      </header>
      {settingsOpen && (
        <SettingsDialog
          theme={theme}
          onSetTheme={setTheme}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {modelFor && <NotebookModelDialog notebook={modelFor} onClose={() => setModelFor(null)} />}

      <main className="home-main">
        <div className="home-head">
          <h1 className="home-title">Notebooks</h1>
          {!creating && (
            <button
              type="button"
              className="btn btn--primary home-new"
              onClick={() => {
                setCreating(true)
                setNotice(null)
              }}
            >
              <Plus size={14} aria-hidden="true" />
              <span>New notebook</span>
            </button>
          )}
        </div>

        {creating && (
          <form className="card home-create" onSubmit={(e) => void handleCreate(e)}>
            <label className="home-create-label" htmlFor="new-notebook-name">
              Name
            </label>
            <input
              id="new-notebook-name"
              // biome-ignore lint/a11y/noAutofocus: opened on purpose with New notebook
              autoFocus
              className="input"
              value={newName}
              maxLength={80}
              placeholder="Operating systems"
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setCreating(false)
                }
              }}
            />
            <div className="home-create-actions">
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  setCreating(false)
                  setNewName('')
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn--primary"
                disabled={!newName.trim() || createMutation.isPending}
              >
                {createMutation.isPending ? 'Creating…' : 'Create'}
              </button>
            </div>
          </form>
        )}

        {notice && <StateLine error>{notice}</StateLine>}

        {error && notebooks.length === 0 ? (
          <StateLine error onRetry={() => void notebooksQuery.refetch()}>
            {error}
          </StateLine>
        ) : notebooksQuery.isPending ? (
          <StateLine>Loading notebooks…</StateLine>
        ) : notebooks.length === 0 ? (
          <StateLine>No notebooks yet. Create one to add sources and start a chat.</StateLine>
        ) : (
          <ul className="card home-list" aria-label="Notebooks">
            {notebooks.map((notebook) => (
              <li key={notebook.id} className="home-row">
                {renamingId === notebook.id ? (
                  <input
                    // biome-ignore lint/a11y/noAutofocus: opened on purpose with Rename
                    autoFocus
                    className="input home-rename"
                    aria-label={`Rename ${notebook.name}`}
                    value={renameValue}
                    maxLength={80}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={() => commitRename(notebook)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') {
                        e.preventDefault()
                        setRenamingId(null)
                      }
                    }}
                  />
                ) : (
                  <Link
                    className="home-link"
                    to="/n/$notebookId/chat/{-$threadId}"
                    params={{ notebookId: notebook.id }}
                  >
                    <span className="home-name">{notebook.name}</span>
                    <span className="home-meta">
                      <span>{notebookContents(notebook)}</span>
                      <span className="home-meta-time" title={notebook.updatedAt}>
                        {notebookActivity(notebook)}
                      </span>
                    </span>
                  </Link>
                )}
                {/* Hidden while renaming, so the closing menu doesn't take focus from the field. */}
                {renamingId !== notebook.id && (
                  <div className="home-actions">
                    <NotebookMenu
                      name={notebook.name}
                      disabled={
                        deleteMutation.isPending && deleteMutation.variables === notebook.id
                      }
                      onRename={() => startRename(notebook)}
                      onDefaultModel={() => setModelFor(notebook)}
                      onDelete={() => void handleDelete(notebook)}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  )
}
