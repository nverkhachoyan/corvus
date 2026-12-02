import '../library/generate-dialog.css'
import './pin-dialog.css'
import { Radio } from '@base-ui/react/radio'
import type { CreateAsideResponse } from '@corvus/shared'
import { Check, X } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup } from '@/components/ui/radio-group'
import { useCreateAside } from '../../api/books.ts'
import { queryErrorMessage, useBookIds } from '../../api/status.ts'
import { useAsidesStore } from '../../state/asides.ts'
import { type PinTarget, pinPlaces } from './pin.logic.ts'
import { useOpenRef } from './useOpenRef.ts'

/**
 * Pins an answer or a built explorer onto the book passage it cites, as an aside (ADR-0013):
 * pick the passage when it cites more than one, adjust the title, pin. Once pinned it offers
 * the way to the passage in the Reader.
 */
export function PinDialog({ target, onClose }: { target: PinTarget; onClose: () => void }) {
  const bookIds = useBookIds()
  const places = pinPlaces(target.refs, bookIds)
  const [placeRef, setPlaceRef] = useState(places[0]?.ref ?? '')
  const [title, setTitle] = useState(target.title)
  const [pinned, setPinned] = useState<CreateAsideResponse | null>(null)
  const createAside = useCreateAside()
  const openRef = useOpenRef()
  const showAside = useAsidesStore((s) => s.show)
  const place = places.find((p) => p.ref === placeRef) ?? places[0]

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (!place || !title.trim()) return
    createAside.mutate(
      {
        bookId: place.bookId,
        body: {
          at: place.ref,
          title: title.trim(),
          body: target.body,
          explorerId: target.explorerId,
          sourceThreadId: target.threadId,
        },
      },
      { onSuccess: setPinned },
    )
  }

  function openInReader(): void {
    if (!pinned) return
    showAside(pinned.id)
    openRef(`${pinned.bookId}:${pinned.file}#${pinned.block}`)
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
        showCloseButton={false}
        className="gen-dialog pin-dialog max-w-none gap-0 p-0 sm:max-w-none"
      >
        <form className="gen-dialog-form" onSubmit={handleSubmit}>
          <header className="gen-dialog-head">
            <DialogTitle className="gen-dialog-title">Pin to book</DialogTitle>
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
            {pinned ? (
              <p className="pin-dialog-done" role="status">
                Pinned under {pinned.file}. It shows as a Corvus aside below that paragraph.
              </p>
            ) : places.length === 0 ? (
              <p className="pin-dialog-note">
                This doesn’t cite a book passage, so there is nowhere to pin it.
              </p>
            ) : (
              <>
                {places.length > 1 ? (
                  <div className="choice-field">
                    <span id="pin-place-label" className="form-label">
                      Under which passage?
                    </span>
                    <RadioGroup
                      className="choice-group pin-dialog-places"
                      aria-labelledby="pin-place-label"
                      name="pin-place"
                      value={place?.ref ?? ''}
                      onValueChange={(next) => {
                        if (typeof next === 'string') setPlaceRef(next)
                      }}
                    >
                      {places.map((p) => {
                        const on = p.ref === place?.ref
                        return (
                          <Radio.Root
                            key={p.ref}
                            value={p.ref}
                            className={on ? 'choice choice--on' : 'choice'}
                          >
                            {on && <Check size={13} aria-hidden="true" />}
                            <span>{p.label}</span>
                          </Radio.Root>
                        )
                      })}
                    </RadioGroup>
                  </div>
                ) : (
                  <p className="pin-dialog-note">Under {place?.label}</p>
                )}
                <div className="pin-dialog-field">
                  <Label htmlFor="pin-title" className="form-label">
                    Title
                  </Label>
                  <Input
                    id="pin-title"
                    value={title}
                    maxLength={200}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </div>
                {createAside.error && (
                  <p className="pin-dialog-error" role="alert">
                    {queryErrorMessage(createAside.error, 'Couldn’t pin it')}
                  </p>
                )}
              </>
            )}
          </div>

          <footer className="gen-dialog-foot">
            {pinned ? (
              <>
                <DialogClose render={<Button variant="ghost" />}>Done</DialogClose>
                <Button type="button" onClick={openInReader}>
                  Open in Reader
                </Button>
              </>
            ) : (
              <>
                <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
                {places.length > 0 && (
                  <Button type="submit" disabled={createAside.isPending || !title.trim()}>
                    Pin
                  </Button>
                )}
              </>
            )}
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  )
}
