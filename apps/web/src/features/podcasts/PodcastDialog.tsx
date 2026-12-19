import '../library/generate-dialog.css'
import type { PodcastCapabilityDto, PodcastLength } from '@corvus/shared/podcasts'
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
import { useCreatePodcast } from '../../api/podcasts.ts'
import { modKey } from '../../lib/platform.ts'
import { navigate } from '../../state/route.ts'
import { ChoiceGroup } from '../../ui/ChoiceGroup.tsx'
import { Hint } from '../../ui/Hint.tsx'
import { VOICE_PRESETS } from './podcast.logic.ts'

type SourceOption = { id: string; label: string }

type PodcastDialogProps = {
  initialTopic: string
  sourceIds: readonly string[]
  sourceOptions?: readonly SourceOption[]
  capability: PodcastCapabilityDto | null
  onClose: () => void
}

export function PodcastDialog({
  initialTopic,
  sourceIds,
  sourceOptions,
  capability,
  onClose,
}: PodcastDialogProps) {
  const focusRef = useRef<HTMLTextAreaElement | null>(null)
  const popupRef = useRef<HTMLDivElement | null>(null)
  const [focusText, setFocusText] = useState(initialTopic)
  const [length, setLength] = useState<PodcastLength>('standard')
  const [presetId, setPresetId] = useState<string>(VOICE_PRESETS[0].id)
  const [sourceId, setSourceId] = useState<string>('')
  const createMutation = useCreatePodcast()

  useEffect(() => {
    const textarea = focusRef.current
    if (textarea) {
      textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    }
  }, [])

  const available = capability?.available ?? true
  const preset = VOICE_PRESETS.find((p) => p.id === presetId) ?? VOICE_PRESETS[0]
  const resolvedSources: readonly SourceOption[] =
    sourceOptions ?? sourceIds.map((id) => ({ id, label: id }))
  const sourceItems = [
    { value: '', label: 'All sources' },
    ...resolvedSources.map((s) => ({ value: s.id, label: s.label })),
  ]

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!available || createMutation.isPending) return
    const trimmed = focusText.trim()
    const scope = sourceId
      ? {
          refs: [sourceId.includes(':') ? sourceId : `${sourceId}:`],
          ...(trimmed ? { query: trimmed } : {}),
        }
      : trimmed
        ? { query: trimmed }
        : {}
    try {
      const created = await createMutation.mutateAsync({
        scope,
        length,
        ...(trimmed ? { focus: trimmed } : {}),
        voices: preset.voices,
      })
      onClose()
      void navigate({ view: 'podcast', podcastId: created.id })
    } catch {
      // Surfaced via createMutation.error below.
    }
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
        initialFocus={() =>
          window.matchMedia('(pointer: coarse)').matches ? popupRef.current : focusRef.current
        }
      >
        <form className="gen-dialog-form" onSubmit={(e) => void handleSubmit(e)}>
          <header className="gen-dialog-head">
            <DialogTitle className="gen-dialog-title">Audio overview</DialogTitle>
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
            {capability && !capability.available && (
              <p className="gen-dialog-note" role="alert">
                <strong>Unavailable:</strong>{' '}
                {capability.reason ?? 'Podcast generation is not configured on this server.'}
              </p>
            )}
            {createMutation.error && (
              <p className="gen-dialog-note" role="alert">
                {createMutation.error instanceof Error
                  ? createMutation.error.message
                  : 'Failed to queue podcast'}
              </p>
            )}

            <div className="gen-dialog-row">
              <ChoiceGroup
                name="pod-length"
                legend="Length"
                value={length}
                onChange={setLength}
                options={[
                  { value: 'short', label: 'Short (~4m)' },
                  { value: 'standard', label: 'Standard (~8m)' },
                  { value: 'deep', label: 'Deep (~14m)' },
                ]}
              />
              <ChoiceGroup
                name="pod-voices"
                legend="Hosts"
                value={presetId}
                onChange={setPresetId}
                options={VOICE_PRESETS.map((p) => ({ value: p.id, label: p.label }))}
              />
            </div>

            {resolvedSources.length > 1 &&
              (resolvedSources.length <= 5 ? (
                <ChoiceGroup
                  name="pod-source"
                  legend="Sources"
                  value={sourceId}
                  onChange={setSourceId}
                  options={sourceItems}
                />
              ) : (
                <div className="gen-dialog-topic">
                  <Label htmlFor="pod-source-select" className="form-label">
                    Sources
                  </Label>
                  <Select
                    items={sourceItems}
                    value={sourceId}
                    onValueChange={(value) => setSourceId(value ?? '')}
                  >
                    <SelectTrigger id="pod-source-select">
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
              <Label htmlFor="pod-focus" className="form-label">
                What should the hosts focus on?
              </Label>
              <Textarea
                id="pod-focus"
                ref={focusRef}
                className="gen-dialog-textarea"
                rows={3}
                value={focusText}
                placeholder="e.g. compare chapter 6 and my #confused passages, or focus on inode allocation"
                onChange={(event) => setFocusText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                    event.currentTarget.form?.requestSubmit()
                  }
                }}
              />
              <span className="form-help">
                Leave empty for a broad overview of the selected sources.
              </span>
            </div>
          </div>

          <footer className="gen-dialog-foot">
            <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
            <Hint label={`Generate (${modKey('↵')})`} side="top" align="end">
              <Button
                type="submit"
                className="gen-dialog-submit"
                disabled={!available || createMutation.isPending}
              >
                {createMutation.isPending ? 'Queuing…' : 'Generate'}
              </Button>
            </Hint>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  )
}
