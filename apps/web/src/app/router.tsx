import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
  redirect,
} from '@tanstack/react-router'
import { ChatView } from '../features/chat/ChatView.tsx'
import { ReaderView } from '../features/reader/ReaderView.tsx'
import { ReviewView } from '../features/review/ReviewView.tsx'
import { SourcesView } from '../features/sources/SourcesView.tsx'
import { parseLines } from '../state/route.ts'
import { Shell } from './Shell.tsx'

// Hash URLs (`#/chat/:id`) keep working over SSH tunnels and Tailscale without server rewrites,
// and keep every link made before the router valid (ADR-0009).

const rootRoute = createRootRoute({ component: Shell })

const toNewChat = () => {
  throw redirect({ to: '/chat/{-$threadId}', params: {}, replace: true })
}

/** `#/` and any unknown path (old `#/library` links among them) open a new chat. */
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: toNewChat,
})
const fallbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '$',
  beforeLoad: toNewChat,
})

/** One route for a new chat and a thread, so creating a thread mid-turn keeps ChatView mounted. */
const chatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'chat/{-$threadId}',
  component: ChatView,
})

const reviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'review/$artifactId',
  component: function ReviewPage() {
    const { artifactId } = reviewRoute.useParams()
    return <ReviewView artifactId={artifactId} />
  },
})

const sourcesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'sources',
  component: SourcesView,
})

/** A guide's contents, one section, or a section at cited lines (`L12-20`), all in one Reader. */
const readRoute = createRoute({
  getParentRoute: () => rootRoute,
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

const routeTree = rootRoute.addChildren([
  indexRoute,
  chatRoute,
  reviewRoute,
  sourcesRoute,
  readRoute,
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
