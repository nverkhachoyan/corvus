import { useArtifacts } from '../api/artifacts.ts'
import { useStatus } from '../api/status.ts'
import { useThreads } from '../api/threads.ts'
import { FileBrowserDialog, isDirRef } from '../features/files/FileBrowserDialog.tsx'
import { GenerateDialog } from '../features/library/GenerateDialog.tsx'
import { CommandPalette } from '../features/palette/CommandPalette.tsx'
import { ShortcutsDialog } from '../features/palette/ShortcutsDialog.tsx'
import { AddSourceDialog } from '../features/sources/AddSourceDialog.tsx'
import type { ThemePreference } from '../lib/theme.ts'
import { resolveConfirm, useConfirmStore } from '../state/confirm.ts'
import { useDialogsStore } from '../state/dialogs.ts'
import { sendToChat } from '../state/draft.ts'
import { useLayoutStore } from '../state/layout.ts'
import { getRoute, navigate } from '../state/route.ts'
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx'

type DialogHostProps = {
  theme: ThemePreference
  onSetTheme: (theme: ThemePreference) => void
}

export function DialogHost({ theme, onSetTheme }: DialogHostProps) {
  const paletteOpen = useDialogsStore((s) => s.paletteOpen)
  const setPaletteOpen = useDialogsStore((s) => s.setPaletteOpen)
  const shortcutsOpen = useDialogsStore((s) => s.shortcutsOpen)
  const setShortcutsOpen = useDialogsStore((s) => s.setShortcutsOpen)
  const generateTool = useDialogsStore((s) => s.generateTool)
  const openGenerate = useDialogsStore((s) => s.openGenerate)
  const closeGenerate = useDialogsStore((s) => s.closeGenerate)
  const browseRef = useDialogsStore((s) => s.browseRef)
  const openFileBrowser = useDialogsStore((s) => s.openFileBrowser)
  const closeFileBrowser = useDialogsStore((s) => s.closeFileBrowser)
  const addSourceOpen = useDialogsStore((s) => s.addSourceOpen)
  const setAddSourceOpen = useDialogsStore((s) => s.setAddSourceOpen)

  const confirmEntry = useConfirmStore((s) => s.queue[0] ?? null)

  const statusQuery = useStatus()
  const threadsQuery = useThreads()
  const artifactsQuery = useArtifacts()
  const sources = statusQuery.data?.sources ?? []
  const sourceIds = sources.map((s) => s.id)
  const threads = threadsQuery.data ?? []
  const artifacts = artifactsQuery.data ?? []

  function selectRef(ref: string): void {
    if (isDirRef(ref)) {
      openFileBrowser(ref)
      return
    }
    useLayoutStore.getState().openRef(ref)
  }

  function dockRef(ref: string): void {
    if (getRoute().view === 'sources') {
      useLayoutStore.getState().preserveFileOnNextRoute()
      navigate({ view: 'chat', threadId: null })
    }
    selectRef(ref)
  }

  return (
    <>
      {browseRef !== null && (
        <FileBrowserDialog
          key={browseRef}
          initialRef={browseRef}
          onClose={closeFileBrowser}
          onGenerate={(kind, ref) => {
            closeFileBrowser()
            openGenerate(kind, ref)
          }}
          onAskRef={(ref) => {
            closeFileBrowser()
            sendToChat(`Explain \`${ref}\`: `, { send: false })
          }}
          onDock={(ref) => {
            closeFileBrowser()
            dockRef(ref)
          }}
        />
      )}

      {generateTool && (
        <GenerateDialog
          tool={generateTool}
          sourceIds={sourceIds}
          onGenerate={(text) => sendToChat(text, { send: true })}
          onClose={closeGenerate}
        />
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        threads={threads}
        artifacts={artifacts}
        sources={sources}
        theme={theme}
        onNewChat={() => {
          navigate({ view: 'chat', threadId: null })
          useLayoutStore.getState().closeRail()
        }}
        onSelectThread={(threadId) => {
          navigate({ view: 'chat', threadId })
          useLayoutStore.getState().closeRail()
        }}
        onOpenArtifact={(artifactId) => navigate({ view: 'review', artifactId })}
        onSelectRef={dockRef}
        onOpenTool={(kind) => openGenerate(kind)}
        onOpenSources={() => {
          navigate({ view: 'sources' })
          useLayoutStore.getState().closeRail()
        }}
        onTogglePanel={() => {
          if (getRoute().view !== 'sources') {
            const layout = useLayoutStore.getState()
            layout.showPanel(!layout.panelOpen)
          }
        }}
        onToggleSidebar={() => useLayoutStore.getState().toggleRail()}
        onSetTheme={onSetTheme}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <AddSourceDialog
        open={addSourceOpen}
        onAdded={() => setAddSourceOpen(false)}
        onClose={() => setAddSourceOpen(false)}
      />

      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <ConfirmDialog
        open={confirmEntry !== null}
        title={confirmEntry?.options.title ?? ''}
        description={confirmEntry?.options.description ?? ''}
        confirmLabel={confirmEntry?.options.confirmLabel}
        destructive={confirmEntry?.options.destructive}
        onConfirm={() => resolveConfirm(true)}
        onCancel={() => resolveConfirm(false)}
      />
    </>
  )
}
