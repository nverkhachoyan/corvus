import { resolveConfirm, useConfirmStore } from '../state/confirm.ts'
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx'

/** Shows `confirm()` requests, on the home page and inside a notebook alike. */
export function ConfirmHost() {
  const entry = useConfirmStore((s) => s.queue[0] ?? null)
  return (
    <ConfirmDialog
      open={entry !== null}
      title={entry?.options.title ?? ''}
      description={entry?.options.description ?? ''}
      confirmLabel={entry?.options.confirmLabel}
      destructive={entry?.options.destructive}
      onConfirm={() => resolveConfirm(true)}
      onCancel={() => resolveConfirm(false)}
    />
  )
}
