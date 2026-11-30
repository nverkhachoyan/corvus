import { createRootRoute } from '@tanstack/react-router'

// Hash URLs keep working over SSH tunnels and Tailscale without server rewrites (ADR-0009).
// `#/` is the home page; a notebook's views live under `#/n/:notebookId/` (ADR-0010). Each file
// under routes/ is one route (ADR-0011).
export const Route = createRootRoute()
