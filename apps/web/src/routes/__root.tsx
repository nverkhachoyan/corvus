import { createRootRoute } from '@tanstack/react-router'

// Hash URLs keep working over SSH tunnels and Tailscale without server rewrites.
// `#/` is the home page; a notebook's views live under `#/n/:notebookId/`. Each file
// under routes/ is one route.
export const Route = createRootRoute()
