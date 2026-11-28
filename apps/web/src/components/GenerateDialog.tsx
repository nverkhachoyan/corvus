import type { ArtifactKind } from '@corvus/shared'
import { Check, Layers, ListChecks, Sparkles, X } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import {
  DEFAULT_SCOPE,
  type GenerateDifficulty,
  type GenerateSize,
  generateRequest,
  SIZE_COUNTS,
} from '../lib/artifacts.ts'

export type GenerateTool = { kind: ArtifactKind; topic: string }

type GenerateDialogProps = {
  tool: GenerateTool
  sourceIds: readonly string[]
  /** Where the request will run, e.g. "Runs in this chat." */
  hint: string
  onGenerate: (message: string) => void
  onClose: () => void
}

const TITLE: Record<ArtifactKind, string> = { quiz: 'Quiz', flashcards: 'Flashcards' }
const ICON = { quiz: ListChecks, flashcards: Layers } as const

const EXAMPLES: Record<ArtifactKind, string[]> = {
  quiz: [
    "this week's chapter 6 work",
    'sysprog:exercises/chapter05/main.c',
    'indirect blocks and extents, only what I wrote notes on',
    '20 questions on file I/O system calls',
  ],
  flashcards: [
    'the terms in my chapter 6 notes',
    'every system call I used this week, with its errors',
    'sysprog:exercises/chapter04/README.md',
  ],
}

type Option<T extends string> = { value: T; label: string }

/** A row of pill-shaped radio buttons; the chosen one shows a check. */
function ChoiceGroup<T extends string>({
  name,
  legend,
  options,
  value,
  onChange,
}: {
  name: string
  legend: string
  options: readonly Option<T>[]
  value: T
  onChange: (next: T) => void
}) {
  return (
    <fieldset className="choice-field">
      <legend className="form-label">{legend}</legend>
      <div className="choice-group">
        {options.map((option) => {
          const on = option.value === value
          return (
            <label key={option.value} className={on ? 'choice choice--on' : 'choice'}>
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={on}
                onChange={() => onChange(option.value)}
              />
              {on && <Check size={13} aria-hidden="true" />}
              <span>{option.label}</span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

/** The modal behind a Library tool tile: a few choices, then one chat message. */
export function GenerateDialog({
  tool,
  sourceIds,
  hint,
  onGenerate,
  onClose,
}: GenerateDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const topicRef = useRef<HTMLTextAreaElement | null>(null)
  const [topic, setTopic] = useState(tool.topic)
  const [size, setSize] = useState<GenerateSize>('standard')
  const [difficulty, setDifficulty] = useState<GenerateDifficulty>('medium')
  const [sourceId, setSourceId] = useState<string>('')

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    // showModal() moves focus to the first control; the topic is where typing starts.
    const textarea = topicRef.current
    if (textarea) {
      textarea.focus()
      textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    }
    return () => dialog?.close()
  }, [])

  const { kind } = tool
  const Icon = ICON[kind]
  const counts = SIZE_COUNTS[kind]
  const noun = kind === 'quiz' ? 'questions' : 'cards'

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    onGenerate(generateRequest({ kind, topic, size, difficulty, sourceId: sourceId || null }))
    onClose()
  }

  return (
    // The native dialog traps focus, closes on Esc (the cancel event) and restores focus.
    // biome-ignore lint/a11y/useKeyWithClickEvents: closing on a backdrop click; Esc is the keyboard path
    <dialog
      ref={dialogRef}
      className="gen-dialog"
      aria-labelledby="gen-dialog-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog element itself.
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <form className="gen-dialog-form" onSubmit={handleSubmit}>
        <header className="gen-dialog-head">
          <span className="lib-tool-icon" aria-hidden="true">
            <Icon size={16} />
          </span>
          <h2 id="gen-dialog-title" className="gen-dialog-title">
            {TITLE[kind]}
          </h2>
          <button
            type="button"
            className="btn btn--ghost btn--icon gen-dialog-close"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="gen-dialog-body">
          <div className="gen-dialog-row">
            <ChoiceGroup
              name="gen-size"
              legend={kind === 'quiz' ? 'Number of questions' : 'Number of cards'}
              value={size}
              onChange={setSize}
              options={[
                { value: 'fewer', label: `Fewer (${counts.fewer})` },
                { value: 'standard', label: 'Standard' },
                { value: 'more', label: `More (${counts.more})` },
              ]}
            />
            <ChoiceGroup
              name="gen-difficulty"
              legend="Difficulty"
              value={difficulty}
              onChange={setDifficulty}
              options={[
                { value: 'easy', label: 'Easy' },
                { value: 'medium', label: 'Medium' },
                { value: 'hard', label: 'Hard' },
              ]}
            />
          </div>

          {sourceIds.length > 1 && (
            <ChoiceGroup
              name="gen-source"
              legend="Sources"
              value={sourceId}
              onChange={setSourceId}
              options={[
                { value: '', label: 'All sources' },
                ...sourceIds.map((id) => ({ value: id, label: id })),
              ]}
            />
          )}

          <div className="gen-dialog-topic">
            <label htmlFor="gen-topic" className="form-label">
              What should it cover?
            </label>
            <textarea
              id="gen-topic"
              ref={topicRef}
              className="textarea gen-dialog-textarea"
              rows={5}
              value={topic}
              placeholder={`Things to try:\n${EXAMPLES[kind].map((e) => `• ${e}`).join('\n')}`}
              onChange={(event) => setTopic(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.currentTarget.form?.requestSubmit()
                }
              }}
            />
            <span className="form-help">
              A chapter, topic, time span, file or ref; a count here overrides the {noun} setting.
              Left empty, it covers {DEFAULT_SCOPE}.
            </span>
          </div>
        </div>

        <footer className="gen-dialog-foot">
          <span className="gen-dialog-hint">{hint}</span>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" title="Generate (Ctrl+Enter)">
            <Sparkles size={14} aria-hidden="true" />
            <span>Generate</span>
          </button>
        </footer>
      </form>
    </dialog>
  )
}
