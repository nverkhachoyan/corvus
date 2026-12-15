// No imports: the browser test setup resets this, and must not load modules that tests vi.mock.
let snapshot: ReadonlySet<string> | null = null

/** The explorers still marked as mounting when the page loaded; read once per page. */
export function frozenAtLoad(read: () => readonly string[]): ReadonlySet<string> {
  snapshot ??= new Set(read())
  return snapshot
}

/** Reads the markers again at the next mount, as a page load would; tests call it between cases. */
export function resetFrozenAtLoad(): void {
  snapshot = null
}
