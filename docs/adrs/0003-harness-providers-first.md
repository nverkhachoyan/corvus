# ADR-0003: Drive installed agent CLIs first, API models second

**Status:** Accepted

**Date:** 2026-11-27

## Context

Most learners already pay for a subscription that includes an agent CLI
(Claude Code, Codex, Gemini CLI, Grok CLI). Paying again per token for an API
key is a barrier for a personal study tool. These CLIs have headless modes
with streaming JSON output and can connect to MCP servers. T3 Code drives the
same CLIs and is a reference for how to do it.

Anthropic's Agent SDK docs say third-party developers may not offer claude.ai
login or rate limits in their products without approval. Other vendors have
their own terms.

## Decision

Corvus has two kinds of chat provider behind one interface:

- **Harness providers** spawn a locally installed, already-logged-in CLI
  headless. The CLI runs its own agent loop. It reaches Corvus's tools through
  `corvus mcp`, a stdio MCP server. Its built-in edit and shell tools are
  disabled, and it runs in a scratch directory, so it can reach sources only
  through Corvus tools.
- **API providers** call a model API through the Vercel AI SDK (OpenRouter
  first). Corvus runs the tool loop itself with the same tool definitions.

Tools are defined once (`agent/tools.ts`) and exposed both ways.
Generators get structured output by having the model call a `save_*` tool whose
schema Corvus validates, so no provider needs native structured output.

Claude Code is the first harness, for the author's personal use of their own
installed CLI. If Corvus is shared with others, the Claude provider must use
API-key auth unless Anthropic approves otherwise. Each further harness is added
only after checking its vendor's terms.

## Consequences

- No API key is needed to start; the MCP server comes into v1 scope.
- Each CLI's output format can change between versions, so adapters pin a
  tested version range and have recorded-output tests.
- CLI startup adds latency per turn, and each CLI loads its own user config,
  which adapters must isolate with flags.
- Threads remain Corvus's record. A provider's own session id is stored only as
  a resume hint.
