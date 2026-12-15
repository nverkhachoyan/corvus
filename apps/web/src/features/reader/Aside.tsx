import { Button } from '@/components/ui/button'
import './aside.css'
import type { AsideDto } from '@corvus/shared/books'
import { ChevronRight, MessageSquare, Trash2 } from 'lucide-react'
import { useDeleteAside } from '../../api/books.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { useAsidesStore } from '../../state/asides.ts'
import { confirm } from '../../state/confirm.ts'
import { navigate } from '../../state/route.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { SavedExplorer } from '../explorer/ExplorerFrame.tsx'

function Aside({
  aside,
  sourceIds,
  onCite,
}: {
  aside: AsideDto
  sourceIds: readonly string[]
  onCite: (ref: string) => void
}) {
  const open = useAsidesStore((s) => s.open.has(aside.id))
  const toggle = useAsidesStore((s) => s.toggle)
  const bodyId = `aside-${aside.id}`
  const deleteAside = useDeleteAside()

  async function remove(): Promise<void> {
    const ok = await confirm({
      title: `Remove “${aside.title}”?`,
      description: aside.explorer
        ? 'The aside goes from the book. Its explorer stays in the Library.'
        : 'The aside goes from the book.',
      confirmLabel: 'Remove',
      destructive: true,
    })
    if (ok) deleteAside.mutate(aside.id)
  }

  return (
    <aside className="aside" data-kind={aside.kind} data-open={open ? 'true' : undefined}>
      <button
        type="button"
        className="aside-row"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => toggle(aside.id)}
      >
        <ChevronRight size={14} aria-hidden="true" className="aside-chevron" />
        <span className="aside-label">Corvus</span>
        <span className="aside-title">{aside.title}</span>
        {aside.kind === 'update' && <span className="aside-tag">newer than the book</span>}
        {aside.stale && <span className="aside-tag aside-tag--stale">passage changed</span>}
      </button>
      {open && (
        <div className="aside-body" id={bodyId}>
          {aside.stale && (
            <p className="aside-stale">
              {aside.missing
                ? 'The passage this was written for is no longer in the book.'
                : 'The book’s passage has changed since this was written.'}
            </p>
          )}
          <Markdown
            content={aside.body}
            sourceIds={sourceIds}
            activeRef={null}
            onSelectRef={onCite}
          />
          {aside.outside.length > 0 && (
            <ul className="aside-sources">
              {aside.outside.map((o) => (
                <li key={o.url}>
                  <a href={o.url} target="_blank" rel="noreferrer">
                    {o.title}
                  </a>
                  {o.by ? `, ${o.by}` : ''}
                </li>
              ))}
            </ul>
          )}
          {aside.explorer && (
            <div className="aside-explorer">
              <SavedExplorer
                explorerId={aside.explorer.id}
                sourceIds={sourceIds}
                onSelectRef={onCite}
              />
            </div>
          )}
          <div className="aside-foot">
            {aside.sourceThreadId && (
              <Button
                type="button"
                variant="plain"
                size="inline"
                className="aside-foot-btn text-sm"
                onClick={() => navigate({ view: 'chat', threadId: aside.sourceThreadId })}
              >
                <MessageSquare aria-hidden="true" />
                <span>Open the chat</span>
              </Button>
            )}
            <Button
              type="button"
              variant="plain-destructive"
              size="inline"
              className="aside-foot-btn text-sm"
              aria-label={`Remove ${aside.title}`}
              disabled={deleteAside.isPending}
              onClick={() => void remove()}
            >
              <Trash2 aria-hidden="true" />
              <span>Remove</span>
            </Button>
            {deleteAside.error && (
              <span className="aside-foot-error" role="alert">
                {queryErrorMessage(deleteAside.error, 'Couldn’t remove it')}
              </span>
            )}
          </div>
        </div>
      )}
    </aside>
  )
}

export function AsideList({
  asides,
  sourceIds,
  onCite,
}: {
  asides: readonly AsideDto[]
  sourceIds: readonly string[]
  onCite: (ref: string) => void
}) {
  if (asides.length === 0) return null
  return (
    <div className="aside-list">
      {asides.map((aside) => (
        <Aside key={aside.id} aside={aside} sourceIds={sourceIds} onCite={onCite} />
      ))}
    </div>
  )
}
