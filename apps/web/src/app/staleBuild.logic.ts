// Only reload once per window: if the fresh page also fails to load a chunk, a reload won't help.
export const RELOAD_WINDOW_MS = 30_000

export function shouldReloadForStaleBuild(lastReloadAt: string | null, now: number): boolean {
  if (lastReloadAt === null) return true
  const last = Number(lastReloadAt)
  return !Number.isFinite(last) || now - last > RELOAD_WINDOW_MS || now < last
}

type ReloadDeps = {
  storage: Pick<Storage, 'getItem' | 'setItem'> | null
  now: () => number
  reload: () => void
}

const STORAGE_KEY = 'corvus:stale-build-reload-at'

/**
 * Handles Vite's `vite:preloadError`: after a rebuild, an open tab asks for chunk hashes that no
 * longer exist. Reloading picks up the new index.html. Returns whether it reloaded.
 */
export function reloadForStaleBuild({ storage, now, reload }: ReloadDeps): boolean {
  if (!storage) return false
  const at = now()
  if (!shouldReloadForStaleBuild(storage.getItem(STORAGE_KEY), at)) return false
  storage.setItem(STORAGE_KEY, String(at))
  reload()
  return true
}
