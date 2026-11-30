import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
  redirect,
} from '@tanstack/react-router'
import { ChatView } from '../features/chat/ChatView.tsx'
import { HomeView } from '../features/home/HomeView.tsx'
import { ReaderView } from '../features/reader/ReaderView.tsx'
import { ReviewView } from '../features/review/ReviewView.tsx'
import { SourcesView } from '../features/sources/SourcesView.tsx'
import { parseLines } from '../state/route.ts'
import { NotebookShell } from './NotebookShell.tsx'

// Hash URLs keep working over SSH tunnels and Tailscale without server rewrites (ADR-0009).
// `#/` is the home page; a notebook's views live under `#/n/:notebookId/` (ADR-0010).

const rootRoute = createRootRoute()

const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: HomeView })

/** Unknown paths outside a notebook go home. */
const fallbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '$',
  beforeLoad: () => {
    throw redirect({ to: '/', replace: true })
  },
})

const notebookRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'n/$notebookId',
  component: NotebookShell,
})

const toNewChat = ({ params }: { params: { notebookId: string } }) => {
  throw redirect({
    to: '/n/$notebookId/chat/{-$threadId}',
    params: { notebookId: params.notebookId },
    replace: true,
  })
}

/** `#/n/:id` and unknown paths inside a notebook open a new chat there. */
const notebookIndexRoute = createRoute({
  getParentRoute: () => notebookRoute,
  path: '/',
  beforeLoad: toNewChat,
})
const notebookFallbackRoute = createRoute({
  getParentRoute: () => notebookRoute,
  path: '$',
  beforeLoad: toNewChat,
})

/** One route for a new chat and a thread, so creating a thread mid-turn keeps ChatView mounted. */
const chatRoute = createRoute({
  getParentRoute: () => notebookRoute,
  path: 'chat/{-$threadId}',
  component: ChatView,
})

const reviewRoute = createRoute({
  getParentRoute: () => notebookRoute,
  path: 'review/$artifactId',
  component: function ReviewPage() {
    const { artifactId } = reviewRoute.useParams()
    return <ReviewView artifactId={artifactId} />
  },
})

const sourcesRoute = createRoute({
  getParentRoute: () => notebookRoute,
  path: 'sources',
  component: SourcesView,
})

/** A guide's contents, one section, or a section at cited lines (`L12-20`), all in one Reader. */
const readRoute = createRoute({
  getParentRoute: () => notebookRoute,
  path: 'read/$guideId/{-$file}/{-$lines}',
  component: function ReadPage() {
    const { guideId, file, lines } = readRoute.useParams()
    return (
      <ReaderView
        guideId={guideId}
        file={file ?? null}
        lines={file && lines ? parseLines(lines) : null}
      />
    )
  },
})

// Links from before notebooks (`#/chat/:id` and the rest) open in the notebook that the
// migration moved everything into.
const LEGACY_NOTEBOOK = 'default'

const legacyChatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'chat/{-$threadId}',
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/n/$notebookId/chat/{-$threadId}',
      params: { notebookId: LEGACY_NOTEBOOK, threadId: params.threadId },
      replace: true,
    })
  },
})
const legacyReviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'review/$artifactId',
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/n/$notebookId/review/$artifactId',
      params: { notebookId: LEGACY_NOTEBOOK, artifactId: params.artifactId },
      replace: true,
    })
  },
})
const legacySourcesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'sources',
  beforeLoad: () => {
    throw redirect({
      to: '/n/$notebookId/sources',
      params: { notebookId: LEGACY_NOTEBOOK },
      replace: true,
    })
  },
})
const legacyReadRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'read/$guideId/{-$file}/{-$lines}',
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/n/$notebookId/read/$guideId/{-$file}/{-$lines}',
      params: { notebookId: LEGACY_NOTEBOOK, ...params },
      replace: true,
    })
  },
})

const routeTree = rootRoute.addChildren([
  homeRoute,
  notebookRoute.addChildren([
    notebookIndexRoute,
    chatRoute,
    reviewRoute,
    sourcesRoute,
    readRoute,
    notebookFallbackRoute,
  ]),
  legacyChatRoute,
  legacyReviewRoute,
  legacySourcesRoute,
  legacyReadRoute,
  fallbackRoute,
])

export function createAppRouter(history: RouterHistory = createHashHistory()) {
  return createRouter({ routeTree, history })
}

export type AppRouter = ReturnType<typeof createAppRouter>

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter
  }
}
