import './generate-dialog.css'
import { Radio } from '@base-ui/react/radio'
import type { ArtifactKind } from '@corvus/shared'
import { Check, X } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { RadioGroup } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import {
  DEFAULT_SCOPE,
  type GenerateDifficulty,
  type GenerateSize,
  generateRequest,
  SIZE_COUNTS,
} from '../../lib/artifacts.ts'
import { Hint } from '../../ui/Hint.tsx'

export type GenerateTool = { kind: ArtifactKind; topic: string }

type GenerateDialogProps = {
  tool: GenerateTool
  sourceIds: readonly string[]
  onGenerate: (message: string) => void
  onClose: () => void
}

const TITLE: Record<ArtifactKind, string> = { quiz: 'Quiz', flashcards: 'Flashcards' }
const EXAMPLE: Record<ArtifactKind, string> = {
  quiz: 'e.g. indirect blocks, only what I wrote notes on',
  flashcards: 'e.g. the terms in my chapter 6 notes',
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
  const labelId = `${name}-label`
  return (
    <div className="choice-field">
      <span id={labelId} className="form-label">
        {legend}
      </span>
      <RadioGroup
        className="choice-group"
        aria-labelledby={labelId}
        name={name}
        value={value}
        onValueChange={(next) => {
          const picked = options.find((o) => o.value === next)
          if (picked) onChange(picked.value)
        }}
      >
        {options.map((option) => {
          const on = option.value === value
          return (
            <Radio.Root
              key={option.value}
              value={option.value}
              className={on ? 'choice choice--on' : 'choice'}
            >
              {on && <Check size={13} aria-hidden="true" />}
              <span>{option.label}</span>
            </Radio.Root>
          )
        })}
      </RadioGroup>
    </div>
  )
}

/** The modal behind a Library tool tile: a few choices, then one chat message. */
export function GenerateDialog({ tool, sourceIds, onGenerate, onClose }: GenerateDialogProps) {
  const topicRef = useRef<HTMLTextAreaElement | null>(null)
  const popupRef = useRef<HTMLDivElement | null>(null)
  const [topic, setTopic] = useState(tool.topic)
  const [size, setSize] = useState<GenerateSize>('standard')
  const [difficulty, setDifficulty] = useState<GenerateDifficulty>('medium')
  const [sourceId, setSourceId] = useState<string>('')

  useEffect(() => {
    const textarea = topicRef.current
    if (textarea) {
      textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    }
  }, [])

  const { kind } = tool
  const counts = SIZE_COUNTS[kind]

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    onGenerate(generateRequest({ kind, topic, size, difficulty, sourceId: sourceId || null }))
    onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        ref={popupRef}
        showCloseButton={false}
        className="gen-dialog max-w-none gap-0 p-0 sm:max-w-none"
        // On a touch screen, focusing the text area would raise the keyboard over the choices.
        initialFocus={() =>
          window.matchMedia('(pointer: coarse)').matches ? popupRef.current : topicRef.current
        }
      >
        <form className="gen-dialog-form" onSubmit={handleSubmit}>
          <header className="gen-dialog-head">
            <DialogTitle className="gen-dialog-title">{TITLE[kind]}</DialogTitle>
            <DialogClose
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="gen-dialog-close"
                  aria-label="Close"
                />
              }
            >
              <X size={16} aria-hidden="true" />
            </DialogClose>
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
              <Label htmlFor="gen-topic" className="form-label">
                What should it cover?
              </Label>
              <Textarea
                id="gen-topic"
                ref={topicRef}
                className="gen-dialog-textarea"
                rows={3}
                value={topic}
                placeholder={EXAMPLE[kind]}
                onChange={(event) => setTopic(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                    event.currentTarget.form?.requestSubmit()
                  }
                }}
              />
              <span className="form-help">Leave empty for {DEFAULT_SCOPE}.</span>
            </div>
          </div>

          <footer className="gen-dialog-foot">
            <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
            <Hint label="Generate (Ctrl+Enter)" side="top" align="end">
              <Button type="submit" className="gen-dialog-submit">
                Generate
              </Button>
            </Hint>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  )
}
