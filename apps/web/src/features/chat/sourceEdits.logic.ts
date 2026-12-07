import type { ChatEvent } from '@corvus/shared/chat'
import type { SourceEditDto } from '@corvus/shared/sources'
import { toolName } from './toolCalls.logic.ts'

export type EditAction = 'edited' | 'created' | 'rewrote'

/** One edit as the tool's result reports it: `edit <id>: <action> <ref> (+a −r)`. */
export type ReportedEdit = {
  id: string
  action: EditAction
  /** `source:path`, without the changed lines' range. */
  file: string
  /** The changed lines, as the tool printed them (`source:path#L4-6`). */
  ref: string
  added: number
  removed: number
}

/** The edits to one file in an answer, oldest first. */
export type FileEdits = {
  file: string
  /** The ref to open: a single edit's changed lines, else the whole file. */
  ref: string
  /** Whether the first edit created the file. */
  created: boolean
  added: number
  removed: number
  edits: ReportedEdit[]
}

const EDIT_TOOLS: ReadonlySet<string> = new Set(['edit_file', 'write_file'])
const EDIT_LINE_RE = /^edit (e[0-9a-f]+): (edited|created|rewrote) (.+) \(\+(\d+) −(\d+)[^)]*\)$/m

function isAction(value: string | undefined): value is EditAction {
  return value === 'edited' || value === 'created' || value === 'rewrote'
}

/** The file part of a ref: everything before a trailing `#L…` range. */
function fileOf(ref: string): string {
  return ref.replace(/#L\d+(?:-\d+)?$/, '')
}

export function reportedEdits(events: readonly ChatEvent[]): ReportedEdit[] {
  const calls = new Set<string>()
  const edits: ReportedEdit[] = []
  for (const event of events) {
    if (event.type === 'tool_call' && EDIT_TOOLS.has(toolName(event.name))) {
      calls.add(event.id)
    } else if (event.type === 'tool_result' && !event.isError && calls.has(event.id)) {
      const [, id, action, ref, added, removed] = EDIT_LINE_RE.exec(event.output) ?? []
      if (!id || !isAction(action) || !ref) continue
      edits.push({
        id,
        action,
        file: fileOf(ref),
        ref,
        added: Number(added),
        removed: Number(removed),
      })
    }
  }
  return edits
}

/** An answer's edits grouped by file, in the order each file was first edited. */
export function editsByFile(edits: readonly ReportedEdit[]): FileEdits[] {
  const byFile = new Map<string, FileEdits>()
  for (const edit of edits) {
    const group = byFile.get(edit.file)
    if (group) {
      group.edits.push(edit)
      group.ref = edit.file
      group.added += edit.added
      group.removed += edit.removed
    } else {
      byFile.set(edit.file, {
        file: edit.file,
        ref: edit.ref,
        created: edit.action === 'created',
        added: edit.added,
        removed: edit.removed,
        edits: [edit],
      })
    }
  }
  return [...byFile.values()]
}

/** The ids still to undo, newest first; known-undone edits are skipped. */
export function idsToUndo(group: FileEdits, known: readonly SourceEditDto[] | undefined): string[] {
  const undone = new Set(known?.filter((e) => e.undoneAt !== null).map((e) => e.id))
  return group.edits
    .map((e) => e.id)
    .filter((id) => !undone.has(id))
    .reverse()
}

/** "Edited", "Created" or "Rewrote", for the row's label. */
export function groupVerb(group: FileEdits): string {
  if (group.created) return 'Created'
  if (group.edits.every((e) => e.action === 'rewrote')) return 'Rewrote'
  return 'Edited'
}
