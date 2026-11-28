import { create } from 'zustand'

export type ConfirmOptions = {
  title: string
  description: string
  confirmLabel?: string
  destructive?: boolean
}

type ConfirmEntry = {
  options: ConfirmOptions
  resolve: (confirmed: boolean) => void
}

type ConfirmState = {
  queue: readonly ConfirmEntry[]
}

export const useConfirmStore = create<ConfirmState>()(() => ({
  queue: [],
}))

/** Shows the confirmation dialog and resolves to `true` when confirmed, `false` on cancel. */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    useConfirmStore.setState((state) => ({
      queue: [...state.queue, { options, resolve }],
    }))
  })
}

export function resolveConfirm(confirmed: boolean): void {
  const [current, ...rest] = useConfirmStore.getState().queue
  if (!current) return
  useConfirmStore.setState({ queue: rest })
  current.resolve(confirmed)
}

export function resetConfirmStore(): void {
  const pending = useConfirmStore.getState().queue
  useConfirmStore.setState({ queue: [] })
  for (const entry of pending) {
    entry.resolve(false)
  }
}
