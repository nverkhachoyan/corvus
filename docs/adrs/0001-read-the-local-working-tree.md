# ADR-0001: Read the local working tree as a live source

**Status:** Accepted

**Date:** 2026-11-27

## Context

The core promise is that the agent knows what the learner is doing _now_.
A git repo can reach Corvus in two ways: Corvus clones it and pulls, or Corvus
reads a working tree that already exists on the same machine. A clone only sees
pushed commits. The learner works over SSH on a VM where both the repo and
Corvus can live.

## Decision

A git source is a path to a local working tree. Corvus reads files directly
from disk, watches the tree for changes, and runs `git` in that directory for
versions and history. It never writes to the tree. Cloning and pulling remote
repos are out of scope for v1.

## Consequences

- Uncommitted edits are visible within seconds, and no credentials are needed.
- Corvus must run on the same machine as the repo (or have it bind-mounted).
- Corvus must enforce read-only access and path containment itself.
- A remote-clone source can be added later behind the same `Source` interface.
