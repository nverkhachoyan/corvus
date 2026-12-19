import './settings-dialog.css'
import { choiceLabel, type ModelChoice } from '@corvus/shared/models'
import type { NotebookDto } from '@corvus/shared/notebooks'
import { X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { useProviders, useSetNotebookDefault, useSettings } from '../../api/settings.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { ChoiceList, ModelFields } from '../chat/ModelFields.tsx'
import { shownChoice } from './settings.logic.ts'

export function NotebookModelDialog({
  notebook,
  onClose,
}: {
  notebook: NotebookDto
  onClose: () => void
}) {
  const providersQuery = useProviders()
  const settingsQuery = useSettings()
  const providers = providersQuery.data ?? []
  const global = settingsQuery.data?.resolved ?? null
  const setDefault = useSetNotebookDefault()
  const [own, setOwn] = useState<ModelChoice | null>(notebook.defaultModel)
  const globalChoice = global?.choice ?? null
  const shown = shownChoice(own, globalChoice, providers)
  const ownMissing = own !== null && !providers.some((p) => p.id === own.provider && p.available)
  const loadError = settingsQuery.error ?? providersQuery.error
  const loading = settingsQuery.isPending || providersQuery.isPending

  function save(next: ModelChoice | null): void {
    const previous = own
    setOwn(next)
    setDefault.mutate({ id: notebook.id, defaultModel: next }, { onError: () => setOwn(previous) })
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent showCloseButton={false} sheet className="settings-dialog gap-0 p-0">
        <header className="settings-head">
          <DialogTitle className="settings-title">Default model</DialogTitle>
          <DialogClose
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="settings-close"
                aria-label="Close"
              />
            }
          >
            <X size={16} aria-hidden="true" />
          </DialogClose>
        </header>
        <div className="settings-body">
          <div className="settings-section">
            <DialogDescription className="settings-note">
              New chats in {notebook.name} start on this.
            </DialogDescription>
            <div className="settings-card">
              {shown && globalChoice ? (
                <>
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
                </>
              ) : loadError ? (
                <div className="settings-row">
                  <StateLine
                    error
                    onRetry={() => {
                      void settingsQuery.refetch()
                      void providersQuery.refetch()
                    }}
                  >
                    {queryErrorMessage(loadError, "Couldn't load providers.")}
                  </StateLine>
                </div>
              ) : (
                <div className="settings-row">
                  <StateLine>
                    {loading ? 'Checking providers…' : 'No agent CLI installed.'}
                  </StateLine>
                </div>
              )}
            </div>
            {ownMissing && own && (
              <p className="settings-note settings-warning">
                {providers.find((p) => p.id === own.provider)?.label ?? own.provider} isn't
                installed · using {shown ? choiceLabel(shown, providers) : 'the global default'}
              </p>
            )}
            {setDefault.error && <StateLine error>{setDefault.error.message}</StateLine>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
