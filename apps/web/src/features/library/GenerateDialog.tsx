import './generate-dialog.css'
import {
  DEFAULT_SCOPE,
  type GenerateDifficulty,
  type GenerateSize,
  generateRequest,
  type RegenerateTarget,
  SIZE_COUNTS,
} from '@corvus/client/artifacts'
import type { ArtifactKind } from '@corvus/shared/artifacts'
import { X } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { modKey } from '../../lib/platform.ts'
import { ChoiceGroup } from '../../ui/ChoiceGroup.tsx'
import { Hint } from '../../ui/Hint.tsx'

export type GenerateTool = { kind: ArtifactKind; topic: string; replaces?: RegenerateTarget }

type SourceOption = { id: string; label: string }

type GenerateDialogProps = {
  tool: GenerateTool
  sourceIds: readonly string[]
  sourceOptions?: readonly SourceOption[]
  onGenerate: (message: string) => void
  onClose: () => void
}

const TITLE: Record<ArtifactKind, string> = { quiz: 'Quiz', flashcards: 'Flashcards' }
const REGEN_TITLE: Record<ArtifactKind, string> = {
  quiz: 'Regenerate quiz',
  flashcards: 'Regenerate flashcards',
}
const EXAMPLE: Record<ArtifactKind, string> = {
  quiz: 'e.g. indirect blocks, only what I wrote notes on',
  flashcards: 'e.g. the terms in my chapter 6 notes',
}

/** The modal behind a Library tool tile: a few choices, then one chat message. */
export function GenerateDialog({
  tool,
  sourceIds,
  sourceOptions,
  onGenerate,
  onClose,
}: GenerateDialogProps) {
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

  const { kind, replaces } = tool
  const counts = SIZE_COUNTS[kind]
  const resolvedSources: readonly SourceOption[] =
    sourceOptions ?? sourceIds.map((id) => ({ id, label: id }))
  const sourceItems = [
    { value: '', label: 'All sources' },
    ...resolvedSources.map((s) => ({ value: s.id, label: s.label })),
  ]

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    onGenerate(
      generateRequest({
        kind,
        topic,
        size,
        difficulty,
        sourceId: sourceId || null,
        ...(replaces ? { replaces } : {}),
      }),
    )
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
        className="gen-dialog gap-0 p-0"
        // On a touch screen, focusing the text area would raise the keyboard over the choices.
        initialFocus={() =>
          window.matchMedia('(pointer: coarse)').matches ? popupRef.current : topicRef.current
        }
      >
        <form className="gen-dialog-form" onSubmit={handleSubmit}>
          <header className="gen-dialog-head">
            <DialogTitle className="gen-dialog-title">
              {replaces ? REGEN_TITLE[kind] : TITLE[kind]}
            </DialogTitle>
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
            {replaces && (
              <p className="gen-dialog-note">
                Updates <strong>{replaces.title}</strong> from current sources while keeping{' '}
                {kind === 'flashcards'
                  ? 'past attempts and spaced-repetition scheduling.'
                  : 'past attempts and score history.'}
              </p>
            )}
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

            {resolvedSources.length > 1 &&
              (resolvedSources.length <= 5 ? (
                <ChoiceGroup
                  name="gen-source"
                  legend="Sources"
                  value={sourceId}
                  onChange={setSourceId}
                  options={sourceItems}
                />
              ) : (
                <div className="gen-dialog-topic">
                  <Label htmlFor="gen-source-select" className="form-label">
                    Sources
                  </Label>
                  <Select
                    items={sourceItems}
                    value={sourceId}
                    onValueChange={(value) => setSourceId(value ?? '')}
                  >
                    <SelectTrigger id="gen-source-select">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false} align="start">
                      {sourceItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}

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
            <Hint
              label={`${replaces ? 'Regenerate' : 'Generate'} (${modKey('↵')})`}
              side="top"
              align="end"
            >
              <Button type="submit" className="gen-dialog-submit">
                {replaces ? 'Regenerate' : 'Generate'}
              </Button>
            </Hint>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  )
}
