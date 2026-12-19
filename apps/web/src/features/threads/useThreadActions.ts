import type { ThreadDto } from '@corvus/shared/chat'
import { queryErrorMessage } from '../../api/status.ts'
import { useDeleteThread, useRenameThread } from '../../api/threads.ts'
import { confirm } from '../../state/confirm.ts'
import { getRoute, navigate } from '../../state/route.ts'

/** Rename and delete for any thread, shared by the switcher and the open chat's `⋯` menu. */
export function useThreadActions() {
  const renameMutation = useRenameThread()
  const deleteMutation = useDeleteThread()

  async function renameThread(threadId: string, title: string): Promise<void> {
    try {
      await renameMutation.mutateAsync({ id: threadId, title })
    } catch {
      // Surfaced via actionError; onError also refetches the thread list.
    }
  }

  async function deleteThread(thread: ThreadDto): Promise<void> {
    const confirmed = await confirm({
      title: `Delete "${thread.title?.trim() || 'Untitled'}"?`,
      description:
        'This permanently deletes the chat and its messages. Generated quizzes and decks stay in your library.',
      confirmLabel: 'Delete',
      destructive: true,
    })
    if (!confirmed) return
    try {
      await deleteMutation.mutateAsync(thread.id)
      const current = getRoute()
      if (current.view === 'chat' && current.threadId === thread.id) {
        void navigate({ view: 'chat', threadId: null })
      }
    } catch {
      // Surfaced via actionError; onError also refetches the thread list.
    }
  }

  const actionError = renameMutation.error
    ? queryErrorMessage(renameMutation.error, "Couldn't rename the chat.")
    : deleteMutation.error
      ? queryErrorMessage(deleteMutation.error, "Couldn't delete the chat.")
      : null

  function clearActionError(): void {
    renameMutation.reset()
    deleteMutation.reset()
  }

  return { renameThread, deleteThread, actionError, clearActionError }
}
