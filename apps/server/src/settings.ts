/**
 * Default models (M19): the global default in `settings` and a notebook's own in
 * `notebooks.default_model_json`, each a ModelChoice as JSON. Resolution is the shared
 * `resolveModelChoice`, so the server picks what the web app shows.
 */
import type { DatabaseSync } from 'node:sqlite'
import {
  type ModelChoice,
  type ModelLevelChoice,
  type ResolvedModel,
  resolveModelChoice,
} from '@corvus/shared/models'
import type { ProviderDto } from '@corvus/shared/providers'
import { z } from 'zod'

const GLOBAL_KEY = 'defaultModel'
const BACKGROUND_KEY = 'backgroundModel'
const SHOW_THINKING_KEY = 'showThinking'

export const ModelChoiceSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  effort: z.string().min(1),
  fastMode: z.boolean(),
})

function parseChoice(json: unknown): ModelChoice | null {
  if (typeof json !== 'string') return null
  try {
    const parsed = ModelChoiceSchema.safeParse(JSON.parse(json))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function getGlobalDefault(db: DatabaseSync): ModelChoice | null {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(GLOBAL_KEY)
  return row ? parseChoice(row.value_json) : null
}

export function setGlobalDefault(db: DatabaseSync, choice: ModelChoice | null): void {
  setChoice(db, GLOBAL_KEY, choice)
}

export function getBackgroundModel(db: DatabaseSync): ModelChoice | null {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(BACKGROUND_KEY)
  return row ? parseChoice(row.value_json) : null
}

export function setBackgroundModel(db: DatabaseSync, choice: ModelChoice | null): void {
  setChoice(db, BACKGROUND_KEY, choice)
}

function setChoice(db: DatabaseSync, key: string, choice: ModelChoice | null): void {
  if (choice === null) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(key)
    return
  }
  db.prepare(
    `INSERT INTO settings (key, value_json) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
  ).run(key, JSON.stringify(choice))
}

/** Whether answers show the model's reasoning (M25); on unless turned off. */
export function getShowThinking(db: DatabaseSync): boolean {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(SHOW_THINKING_KEY)
  return row?.value_json !== 'false'
}

export function setShowThinking(db: DatabaseSync, show: boolean): void {
  db.prepare(
    `INSERT INTO settings (key, value_json) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
  ).run(SHOW_THINKING_KEY, JSON.stringify(show))
}

export function getNotebookDefault(db: DatabaseSync, notebookId: string): ModelChoice | null {
  const row = db.prepare('SELECT default_model_json FROM notebooks WHERE id = ?').get(notebookId)
  return row ? parseChoice(row.default_model_json) : null
}

/** False when there is no such notebook. */
export function setNotebookDefault(
  db: DatabaseSync,
  notebookId: string,
  choice: ModelChoice | null,
): boolean {
  const result = db
    .prepare('UPDATE notebooks SET default_model_json = ? WHERE id = ?')
    .run(choice === null ? null : JSON.stringify(choice), notebookId)
  return result.changes > 0
}

/** The global default against what is installed. */
export function resolveGlobalDefault(
  db: DatabaseSync,
  providers: readonly ProviderDto[],
): ResolvedModel | null {
  return resolveModelChoice([globalLevel(db)], providers)
}

/** What a new chat in the notebook starts on: notebook → global → first installed. */
export function resolveNotebookDefault(
  db: DatabaseSync,
  notebookId: string,
  providers: readonly ProviderDto[],
): ResolvedModel | null {
  const own = getNotebookDefault(db, notebookId)
  const notebook: ModelLevelChoice | null = own ? { level: 'notebook', choice: own } : null
  return resolveModelChoice([notebook, globalLevel(db)], providers)
}

/** What overviews, podcast scripts and book fixes run on: background → the notebook's chat default. */
export function resolveBackgroundModel(
  db: DatabaseSync,
  notebookId: string,
  providers: readonly ProviderDto[],
): ResolvedModel | null {
  const background = getBackgroundModel(db)
  const own = getNotebookDefault(db, notebookId)
  return resolveModelChoice(
    [
      background ? { level: 'background', choice: background } : null,
      own ? { level: 'notebook', choice: own } : null,
      globalLevel(db),
    ],
    providers,
  )
}

function globalLevel(db: DatabaseSync): ModelLevelChoice | null {
  const choice = getGlobalDefault(db)
  return choice ? { level: 'global', choice } : null
}
