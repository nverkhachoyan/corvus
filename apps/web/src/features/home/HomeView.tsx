import './home.css'
import type { NotebookDto } from '@corvus/shared/notebooks'
import { Link } from '@tanstack/react-router'
import { Bird, Plus, Settings } from 'lucide-react'
import { type FormEvent, lazy, Suspense, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  useCreateNotebook,
  useDeleteNotebook,
  useNotebooks,
  useRenameNotebook,
} from '../../api/notebooks.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { isImeComposing } from '../../lib/platform.ts'
import { useTheme } from '../../lib/theme.ts'
import { formatDateTime } from '../../lib/time.ts'
import { confirm } from '../../state/confirm.ts'
import { openNotebook } from '../../state/route.ts'
import { Hint } from '../../ui/Hint.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { notebookActivity, notebookContents } from './home.logic.ts'
import { NotebookMenu } from './NotebookMenu.tsx'

// Opened on request, so the notebook list doesn't download them up front.
const NotebookModelDialog = lazy(() =>
  import('../settings/NotebookModelDialog.tsx').then((m) => ({ default: m.NotebookModelDialog })),
)
const SettingsDialog = lazy(() =>
  import('../settings/SettingsDialog.tsx').then((m) => ({ default: m.SettingsDialog })),
)

/** `#/`: the notebooks, each with its own sources, chats and library. */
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
  const newButtonRef = useRef<HTMLButtonElement | null>(null)
  const rowLinkRefs = useRef(new Map<string, HTMLAnchorElement>())

  function closeCreate(): void {
    setCreating(false)
    setNewName('')
    queueMicrotask(() => newButtonRef.current?.focus())
  }

  function restoreRowFocus(notebookId: string): void {
    queueMicrotask(() => rowLinkRefs.current.get(notebookId)?.focus())
  }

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

  function commitRename(notebook: NotebookDto, restoreFocus = false): void {
    setRenamingId(null)
    if (restoreFocus) restoreRowFocus(notebook.id)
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
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="home-settings"
            aria-label="Settings"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={16} aria-hidden="true" />
          </Button>
        </Hint>
      </header>
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDialog
            theme={theme}
            onSetTheme={setTheme}
            onClose={() => setSettingsOpen(false)}
          />
        </Suspense>
      )}
      {modelFor && (
        <Suspense fallback={null}>
          <NotebookModelDialog notebook={modelFor} onClose={() => setModelFor(null)} />
        </Suspense>
      )}

      <main className="home-main">
        <div className="home-head">
          <h1 className="home-title">Notebooks</h1>
          {!creating && (
            <Button
              ref={newButtonRef}
              type="button"
              className="home-new"
              onClick={() => {
                setCreating(true)
                setNotice(null)
              }}
            >
              <Plus size={14} aria-hidden="true" />
              <span>New notebook</span>
            </Button>
          )}
        </div>

        {creating && (
          <form className="card home-create" onSubmit={(e) => void handleCreate(e)}>
            <label className="home-create-label" htmlFor="new-notebook-name">
              Name
            </label>
            <Input
              id="new-notebook-name"
              autoFocus
              value={newName}
              maxLength={80}
              placeholder="Operating systems"
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  closeCreate()
                }
              }}
            />
            <div className="home-create-actions">
              <Button type="button" variant="ghost" onClick={closeCreate}>
                Cancel
              </Button>
              <Button type="submit" disabled={!newName.trim() || createMutation.isPending}>
                {createMutation.isPending ? 'Creating…' : 'Create'}
              </Button>
            </div>
          </form>
        )}

        {notice && <StateLine error>{notice}</StateLine>}
        {error && notebooks.length > 0 && (
          <StateLine error onRetry={() => void notebooksQuery.refetch()}>
            {error}
          </StateLine>
        )}

        {error && notebooks.length === 0 ? (
          <StateLine error onRetry={() => void notebooksQuery.refetch()}>
            {error}
          </StateLine>
        ) : notebooksQuery.isPending ? (
          <StateLine>Loading notebooks…</StateLine>
        ) : notebooks.length === 0 ? (
          creating ? null : (
            <StateLine>No notebooks yet. Create one to add sources and start a chat.</StateLine>
          )
        ) : (
          <ul className="card home-list" aria-label="Notebooks">
            {notebooks.map((notebook) => (
              <li key={notebook.id} className="home-row">
                {renamingId === notebook.id ? (
                  <Input
                    autoFocus
                    className="home-rename w-auto md:text-lg"
                    aria-label={`Rename ${notebook.name}`}
                    value={renameValue}
                    maxLength={80}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={() => commitRename(notebook)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !isImeComposing(e)) {
                        e.preventDefault()
                        commitRename(notebook, true)
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault()
                        setRenamingId(null)
                        restoreRowFocus(notebook.id)
                      }
                    }}
                  />
                ) : (
                  <Link
                    ref={(el) => {
                      if (el) rowLinkRefs.current.set(notebook.id, el)
                      else rowLinkRefs.current.delete(notebook.id)
                    }}
                    className="home-link"
                    to="/n/$notebookId/chat/{-$threadId}"
                    params={{ notebookId: notebook.id }}
                  >
                    {notebook.coverUrl && (
                      <img className="home-thumb" src={notebook.coverUrl} alt="" loading="lazy" />
                    )}
                    <span className="home-text">
                      <span className="home-name">{notebook.name}</span>
                      <span className="home-meta">
                        <span>{notebookContents(notebook)}</span>
                        <span className="home-meta-time" title={formatDateTime(notebook.updatedAt)}>
                          {notebookActivity(notebook)}
                        </span>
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
