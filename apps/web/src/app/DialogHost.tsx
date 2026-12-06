import { useArtifacts } from '../api/artifacts.ts'
import { useStatus } from '../api/status.ts'
import { useThreads } from '../api/threads.ts'
import { FileBrowserDialog } from '../features/files/FileBrowserDialog.tsx'
import { GenerateDialog } from '../features/library/GenerateDialog.tsx'
import { CommandPalette } from '../features/palette/CommandPalette.tsx'
import { ShortcutsDialog } from '../features/palette/ShortcutsDialog.tsx'
import { PodcastDialog } from '../features/podcasts/PodcastDialog.tsx'
import { PinDialog } from '../features/reader/PinDialog.tsx'
import { useOpenRef } from '../features/reader/useOpenRef.ts'
import { SettingsDialog } from '../features/settings/SettingsDialog.tsx'
import { AddSourceDialog } from '../features/sources/AddSourceDialog.tsx'
import type { ThemePreference } from '../lib/theme.ts'
import { useDialogsStore } from '../state/dialogs.ts'
import { sendToChat } from '../state/draft.ts'
import { useLayoutStore } from '../state/layout.ts'
import { getRoute, hasSidePanel, navigate } from '../state/route.ts'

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
  const podcastTopic = useDialogsStore((s) => s.podcastTopic)
  const closePodcast = useDialogsStore((s) => s.closePodcast)
  const browseRef = useDialogsStore((s) => s.browseRef)
  const closeFileBrowser = useDialogsStore((s) => s.closeFileBrowser)
  const addSourceOpen = useDialogsStore((s) => s.addSourceOpen)
  const setAddSourceOpen = useDialogsStore((s) => s.setAddSourceOpen)
  const settingsOpen = useDialogsStore((s) => s.settingsOpen)
  const setSettingsOpen = useDialogsStore((s) => s.setSettingsOpen)
  const pinTarget = useDialogsStore((s) => s.pinTarget)
  const closePin = useDialogsStore((s) => s.closePin)

  const statusQuery = useStatus()
  const threadsQuery = useThreads()
  const artifactsQuery = useArtifacts()
  const sources = statusQuery.data?.sources ?? []
  const sourceIds = sources.map((s) => s.id)
  const threads = threadsQuery.data ?? []
  const artifacts = artifactsQuery.data ?? []

  const selectRef = useOpenRef()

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
            selectRef(ref)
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

      {podcastTopic !== null && (
        <PodcastDialog
          initialTopic={podcastTopic}
          sourceIds={sourceIds}
          capability={statusQuery.data?.capabilities?.podcast ?? null}
          onClose={closePodcast}
        />
      )}

      {pinTarget && <PinDialog target={pinTarget} onClose={closePin} />}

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
        onSelectRef={selectRef}
        onOpenTool={(kind) => openGenerate(kind)}
        onOpenSources={() => {
          navigate({ view: 'sources' })
          useLayoutStore.getState().closeRail()
        }}
        onTogglePanel={() => {
          if (hasSidePanel(getRoute())) {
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

      {settingsOpen && (
        <SettingsDialog
          theme={theme}
          onSetTheme={onSetTheme}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </>
  )
}
