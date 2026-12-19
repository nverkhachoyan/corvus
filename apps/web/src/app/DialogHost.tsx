import { lazy, Suspense } from 'react'
import { useArtifacts } from '../api/artifacts.ts'
import { useExplorers } from '../api/explorers.ts'
import { usePodcasts } from '../api/podcasts.ts'
import { useStatus } from '../api/status.ts'
import { useThreads } from '../api/threads.ts'
import { CommandPalette } from '../features/palette/CommandPalette.tsx'
import { ShortcutsDialog } from '../features/palette/ShortcutsDialog.tsx'
import { useOpenRef } from '../features/reader/useOpenRef.ts'
import type { ThemePreference } from '../lib/theme.ts'
import { useDialogsStore } from '../state/dialogs.ts'
import { sendToChat } from '../state/draft.ts'
import { useLayoutStore } from '../state/layout.ts'
import { getRoute, goHome, hasSidePanel, navigate, useRoute } from '../state/route.ts'

// Dialogs that open on request load on first open, so notebook pages don't download them up front.
const FileBrowserDialog = lazy(() =>
  import('../features/files/FileBrowserDialog.tsx').then((m) => ({
    default: m.FileBrowserDialog,
  })),
)
const GenerateDialog = lazy(() =>
  import('../features/library/GenerateDialog.tsx').then((m) => ({ default: m.GenerateDialog })),
)
const PodcastDialog = lazy(() =>
  import('../features/podcasts/PodcastDialog.tsx').then((m) => ({ default: m.PodcastDialog })),
)
const PinDialog = lazy(() =>
  import('../features/reader/PinDialog.tsx').then((m) => ({ default: m.PinDialog })),
)
const SettingsDialog = lazy(() =>
  import('../features/settings/SettingsDialog.tsx').then((m) => ({ default: m.SettingsDialog })),
)
const AddSourceDialog = lazy(() =>
  import('../features/sources/AddSourceDialog.tsx').then((m) => ({ default: m.AddSourceDialog })),
)

type DialogHostProps = {
  theme: ThemePreference
  onSetTheme: (theme: ThemePreference) => void
  onOpenExplorer: (explorerId: string) => void
}

export function DialogHost({ theme, onSetTheme, onOpenExplorer }: DialogHostProps) {
  const route = useRoute()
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
  const podcastsQuery = usePodcasts()
  const explorersQuery = useExplorers()
  const sources = statusQuery.data?.sources ?? []
  const sourceIds = sources.map((s) => s.id)
  const sourceOptions = sources.map((s) => ({
    id: s.id,
    label: s.kind === 'book' && s.book?.title ? s.book.title : s.id,
  }))
  const threads = threadsQuery.data ?? []
  const artifacts = artifactsQuery.data ?? []
  const podcasts = podcastsQuery.data ?? []
  const explorers = explorersQuery.data ?? []

  const selectRef = useOpenRef()
  const studyPanel = route.view === 'book' || route.view === 'review' || route.view === 'due'

  return (
    <>
      {browseRef !== null && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {generateTool && (
        <Suspense fallback={null}>
          <GenerateDialog
            tool={generateTool}
            sourceIds={sourceIds}
            sourceOptions={sourceOptions}
            onGenerate={(text) => sendToChat(text, { send: true })}
            onClose={closeGenerate}
          />
        </Suspense>
      )}

      {podcastTopic !== null && (
        <Suspense fallback={null}>
          <PodcastDialog
            initialTopic={podcastTopic}
            sourceIds={sourceIds}
            sourceOptions={sourceOptions}
            capability={statusQuery.data?.capabilities?.podcast ?? null}
            onClose={closePodcast}
          />
        </Suspense>
      )}

      {pinTarget && (
        <Suspense fallback={null}>
          <PinDialog target={pinTarget} onClose={closePin} />
        </Suspense>
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        threads={threads}
        artifacts={artifacts}
        podcasts={podcasts}
        explorers={explorers}
        sources={sources}
        theme={theme}
        hasPanel={hasSidePanel(route)}
        studyPanel={studyPanel}
        onNewChat={() => {
          void navigate({ view: 'chat', threadId: null })
          useLayoutStore.getState().closeRail()
        }}
        onSelectThread={(threadId) => {
          void navigate({ view: 'chat', threadId })
          useLayoutStore.getState().closeRail()
        }}
        onOpenArtifact={(artifactId) => navigate({ view: 'review', artifactId })}
        onOpenPodcast={(podcastId) => {
          void navigate({ view: 'podcast', podcastId })
          useLayoutStore.getState().closeRail()
        }}
        onOpenExplorer={onOpenExplorer}
        onOpenBook={(bookId) => {
          void navigate({ view: 'book', bookId, chapter: null, section: null, at: null })
          useLayoutStore.getState().closeRail()
        }}
        onOpenDue={() => {
          void navigate({ view: 'due' })
          useLayoutStore.getState().closeRail()
        }}
        onOpenAddSource={() => setAddSourceOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenHome={() => {
          void goHome()
          useLayoutStore.getState().closeRail()
        }}
        onSelectRef={selectRef}
        onOpenTool={(kind) => openGenerate(kind)}
        onOpenSources={() => {
          void navigate({ view: 'sources' })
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

      {addSourceOpen && (
        <Suspense fallback={null}>
          <AddSourceDialog
            open
            onAdded={() => setAddSourceOpen(false)}
            onClose={() => setAddSourceOpen(false)}
          />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDialog
            theme={theme}
            onSetTheme={onSetTheme}
            onClose={() => setSettingsOpen(false)}
          />
        </Suspense>
      )}

      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </>
  )
}
