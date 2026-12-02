import './settings-dialog.css'
import { Dialog } from '@base-ui/react/dialog'
import type { NotebookDto } from '@corvus/shared'
import { choiceLabel, type ModelChoice } from '@corvus/shared/models'
import { X } from 'lucide-react'
import { useState } from 'react'
import { useProviders, useSetNotebookDefault, useSettings } from '../../api/settings.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { ChoiceList, ModelFields } from '../chat/ModelFields.tsx'
import { shownChoice } from './settings.logic.ts'

/**
 * A notebook's Default model… (M19): its own default, or the global one, which the first choice
 * names so you see what it inherits.
 */
export function NotebookModelDialog({
  notebook,
  onClose,
}: {
  notebook: NotebookDto
  onClose: () => void
}) {
  const providers = useProviders().data ?? []
  const global = useSettings().data?.resolved ?? null
  const setDefault = useSetNotebookDefault()
  const [own, setOwn] = useState<ModelChoice | null>(notebook.defaultModel)
  const globalChoice = global?.choice ?? null
  const shown = shownChoice(own, globalChoice, providers)
  const ownMissing = own !== null && !providers.some((p) => p.id === own.provider && p.available)

  function save(next: ModelChoice | null): void {
    setOwn(next)
    setDefault.mutate({ id: notebook.id, defaultModel: next })
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="settings-dialog">
          <header className="settings-head">
            <Dialog.Title className="settings-title">Default model</Dialog.Title>
            <Dialog.Close
              type="button"
              className="btn btn--ghost btn--icon settings-close"
              aria-label="Close"
            >
              <X size={16} aria-hidden="true" />
            </Dialog.Close>
          </header>
          <div className="settings-body">
            <Dialog.Description className="settings-help">
              New chats in {notebook.name} start on this.
            </Dialog.Description>
            {shown && globalChoice ? (
              <div className="settings-fields">
                <ChoiceList
                  label="Default model"
                  labelHidden
                  layout="rows"
                  value={own ? 'own' : 'global'}
                  choices={[
                    {
                      value: 'global',
                      label: `Use global default (${choiceLabel(globalChoice, providers)})`,
                    },
                    { value: 'own', label: 'Choose for this notebook' },
                  ]}
                  onChange={(next) => save(next === 'own' ? shown : null)}
                />
                {own && <ModelFields providers={providers} value={shown} onChange={save} />}
              </div>
            ) : (
              <StateLine>Checking providers…</StateLine>
            )}
            {ownMissing && own && (
              <p className="settings-help">
                {providers.find((p) => p.id === own.provider)?.label ?? own.provider} isn't
                installed · using {shown ? choiceLabel(shown, providers) : 'the global default'}
              </p>
            )}
            {setDefault.error && <StateLine error>{setDefault.error.message}</StateLine>}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
