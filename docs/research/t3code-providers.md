# T3 Code Provider Architecture & CLI Harness Research

## (a) T3 Code Provider Architecture Summary

T3 Code implements an extensible provider model centered around the `ProviderDriver` interface ([packages/provider-core/src/server/driver.ts:127](/tmp/t3code-research/t3code/packages/provider-core/src/server/driver.ts#L127)) which instantiates a stateful `ProviderInstance` containing a unified `ProviderAdapterV2` service ([packages/provider-core/src/server/ProviderAdapter.ts:770](/tmp/t3code-research/t3code/packages/provider-core/src/server/ProviderAdapter.ts#L770)). The architecture cleanly decouples zero-token discovery/health-probing (`snapshotProbe.ts` / `status.ts`) from runtime orchestration and event streaming. T3 Code partitions providers across three execution archetypes: (1) **SDK-library embedded**: Claude Code (`@anthropic-ai/claude-agent-sdk` wrapping a spawned CLI process) and Cursor (`@cursor/sdk`); (2) **Long-lived JSON-RPC daemon**: OpenAI Codex (`codex app-server` via `packages/effect-codex-app-server`); and (3) **Agent Client Protocol (ACP) over stdio**: Grok (`grok agent stdio`), Google Antigravity (`agy`/`antigravity-acp`), and generic ACP agents via `packages/effect-acp` and `packages/provider-acp`. Regardless of underlying protocol (stdio JSON-RPC, ACP NDJSON, or SDK async generators), all tool executions, user approvals, streaming deltas, and lifecycle transitions are mapped into a single normalized schema: `ProviderAdapterV2Event` ([packages/provider-core/src/server/ProviderAdapter.ts:101-251](/tmp/t3code-research/t3code/packages/provider-core/src/server/ProviderAdapter.ts#L101-L251)).

---

## (b) Per-Provider Integration Deep-Dive

### 1. Claude Code (Anthropic)

- **Process Start**: Invokes `query({ prompt, options: { ...options, spawnClaudeCodeProcess } })` from `@anthropic-ai/claude-agent-sdk` ([apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts:1887](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts#L1887)). The custom spawner executes the `claude` CLI binary resolved via `pathToClaudeCodeExecutable` or PATH lookup ([apps/server/src/provider/Drivers/ClaudeExecutable.ts:40](/tmp/t3code-research/t3code/apps/server/src/provider/Drivers/ClaudeExecutable.ts#L40)).
- **Protocol**: The SDK consumes stdio NDJSON (`--input-format=stream-json --output-format=stream-json`) from the CLI and exposes an async iterable of typed `SDKMessage` items (`SDKAssistantMessage`, `SDKUserMessage`, `SDKResultMessage`, etc.) ([ClaudeAdapterV2.ts:1982](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts#L1982)).
- **Streaming & Event Normalization**: SDK stream messages are converted into `ProviderAdapterV2Event` instances: text deltas and tool blocks -> `turn_item.updated`, user messages -> `message.updated`, suggestions -> `prompt_suggestion.updated`, tool permissions -> `runtime_request.updated`, completion -> `turn.terminal` ([ClaudeAdapterV2.ts:1982-2050](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts#L1982-L2050)).
- **Session Resumption**: Passes `resume: nativeThreadId` for existing threads or `sessionId: nativeThreadId` for new sessions in query options ([ClaudeAdapterV2.ts:2646-2648](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts#L2646-L2648)). Session branching uses SDK `forkSession` (`forkClaudeSession`).
- **Permissions & Sandboxing**: Configures `permissionMode` (`"default"`, `"acceptEdits"`, `"auto"`, `"bypassPermissions"`), a custom `canUseTool` approval callback ([ClaudeAdapterV2.ts:1630-1634](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts#L1630-L1634)), explicit `allowedTools`/`disallowedTools`, and `additionalDirectories` for folder access restrictions.
- **MCP Injection**: Injected dynamically via `queryRuntime.setMcpServers(mcpServers)` after process initialization ([ClaudeAdapterV2.ts:1924](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts#L1924)) or through the query options `mcpServers` dictionary.
- **System Prompt**: Set via `systemPrompt: { type: "preset", preset: "claude_code", append: "<instructions>" }` ([ClaudeAdapterV2.ts:2752-2771](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts#L2752-L2771)).
- **Detection & Authentication**: Version check executes `claude --version` ([apps/server/src/provider/ClaudeProvider.ts:708](/tmp/t3code-research/t3code/apps/server/src/provider/ClaudeProvider.ts#L708)). Authentication and capabilities are probed via `probeClaudeCapabilities` using a **never-yielding prompt generator** `(async function*() { await waitForAbortSignal(...) })()`; this lets the SDK complete local initialization IPC (`initializationResult()`) without submitting any prompt to Anthropic ([ClaudeProvider.ts:489-540](/tmp/t3code-research/t3code/apps/server/src/provider/ClaudeProvider.ts#L489-L540)).
- **Interruption**: Calls `existing.query.interrupt` on the SDK runtime; on teardown, falls back to `SIGKILL` after a timeout ([ClaudeAdapterV2.ts:1960](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts#L1960), [15066](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts#L15066)).
- **Version Drift**: Compares parsed semver from `--version` against catalog manifests (`ClaudeModelCatalog.ts`) via `resolveClaudeUpdateRequiredModels`, marking unavailable models and surfacing upgrade warnings ([ClaudeProvider.ts:782-784](/tmp/t3code-research/t3code/apps/server/src/provider/ClaudeProvider.ts#L782-L784)).

### 2. OpenAI Codex

- **Process Start**: Spawns a single long-lived `codex app-server` child process per instance via `ChildProcess.make` ([apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts:1823](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts#L1823), [apps/server/src/provider/CodexProvider.ts:673](/tmp/t3code-research/t3code/apps/server/src/provider/CodexProvider.ts#L673)). One app-server multiplexes multiple concurrent threads ([CodexAdapterV2.ts:1846](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts#L1846)).
- **Protocol**: Stdio line-delimited JSON-RPC 2.0 handled by `packages/effect-codex-app-server` ([client.ts](/tmp/t3code-research/t3code/packages/effect-codex-app-server/src/client.ts), [protocol.ts](/tmp/t3code-research/t3code/packages/effect-codex-app-server/src/protocol.ts)).
- **Streaming & Event Normalization**: Receives JSON-RPC notifications (`turn/event`, `thread/event`) and demultiplexes frames by thread ID into `ProviderAdapterV2Event` ([CodexAdapterV2.ts:1849](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts#L1849)).
- **Session Resumption**: Sends `thread/start` or `thread/resume` requests with `threadId` over JSON-RPC ([CodexAdapterV2.ts:8395, 9661](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts#L8395)).
- **Permissions & Sandboxing**: Server-to-client JSON-RPC requests (`account/requestPermission`, elicitation) are intercepted by `handleServerRequest` and resolved via user approval events ([CodexAdapterV2.ts:8533](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts#L8533)).
- **MCP Injection**: Passed in thread/turn initialization parameters under configuration keys `mcp_servers.<name> = { command, args, env }` ([CodexAdapterV2.ts:1760](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts#L1760)).
- **System Prompt**: Supplied as `developer_instructions` in session/thread initialization payloads ([apps/server/src/provider/CodexDeveloperInstructions.ts:15](/tmp/t3code-research/t3code/apps/server/src/provider/CodexDeveloperInstructions.ts#L15)).
- **Detection & Authentication**: Spawns an ephemeral `codex app-server`, sends JSON-RPC `initialize`, and checks account metadata/skills ([CodexProvider.ts:903-950](/tmp/t3code-research/t3code/apps/server/src/provider/CodexProvider.ts#L903-L950)).
- **Interruption**: Sends JSON-RPC `turn/interrupt` request for the target thread.
- **Version Drift**: Handled via schema validation and `ProviderLatestVersions` version checks.

### 3. Grok CLI (xAI)

- **Process Start**: Spawns CLI executable with `["agent", "stdio"]` (with flags such as `["--permission-mode", "auto", "agent", "stdio"]` or `["agent", "--always-approve", "stdio"]`) ([packages/provider-grok/src/server/acpSupport.ts:47-58](/tmp/t3code-research/t3code/packages/provider-grok/src/server/acpSupport.ts#L47-L58)).
- **Protocol**: Agent Client Protocol (ACP) over stdio line-delimited JSON-RPC / NDJSON via `packages/effect-acp` ([protocol.ts](/tmp/t3code-research/t3code/packages/effect-acp/src/protocol.ts)).
- **Streaming & Event Normalization**: Maps standard ACP `session/update` events (`agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `state_update`, `terminal_output_chunk`) into `ProviderAdapterV2Event` ([packages/provider-acp/src/server/adapter.ts](/tmp/t3code-research/t3code/packages/provider-acp/src/server/adapter.ts)). _Special case_: Grok routes stdio MCP tools through an internal built-in `use_tool` formatted as `<server>__<tool>`; T3 Code normalizes these into standard MCP tool calls ([packages/provider-grok/src/server/xaiAcpExtension.ts:561-587](/tmp/t3code-research/t3code/packages/provider-grok/src/server/xaiAcpExtension.ts#L561-L587)).
- **Session Resumption**: Resumes via ACP `session/load` or `session/resume` with `sessionId` ([packages/provider-acp/src/server/AcpSessionRuntime.ts:2470-2488](/tmp/t3code-research/t3code/packages/provider-acp/src/server/AcpSessionRuntime.ts#L2470-L2488)).
- **Permissions & Sandboxing**: Baseline set via CLI spawn flags (`--permission-mode`, `--always-approve`). Dynamic approvals arrive via ACP `session/requestPermission` requests, mapped to `runtime_request.updated` and resolved with `session/respondPermission` ([acpSupport.ts:106-122](/tmp/t3code-research/t3code/packages/provider-grok/src/server/acpSupport.ts#L106-L122)).
- **MCP Injection**: Injected dynamically in the ACP payload for `session/new`, `session/load`, and `session/resume` under the `mcpServers` array (`[{ name, command, args, env }]`) ([AcpSessionRuntime.ts:2498](/tmp/t3code-research/t3code/packages/provider-acp/src/server/AcpSessionRuntime.ts#L2498)).
- **System Prompt**: Injected through prompt content blocks or session options; in CLI single-turn mode, `--rules <RULES>` or `--system-prompt-override <PROMPT>`.
- **Detection & Authentication**: Executes `grok --version` for installation/version check; auth status is verified during ACP `initialize` / `authenticate` handshake ([packages/provider-grok/src/server/status.ts:180](/tmp/t3code-research/t3code/packages/provider-grok/src/server/status.ts#L180), [acpSupport.ts:77-80](/tmp/t3code-research/t3code/packages/provider-grok/src/server/acpSupport.ts#L77-L80)).
- **Interruption**: Sends ACP `session/cancel` notification with `cancelMeta: { cancelTrigger: "ctrl_c" }` ([acpSupport.ts:98](/tmp/t3code-research/t3code/packages/provider-grok/src/server/acpSupport.ts#L98)).
- **Version Drift**: Managed via package resolver against `@xai-official/grok` npm/mise/homebrew definitions ([packages/provider-grok/src/server/driver.ts:50-80](/tmp/t3code-research/t3code/packages/provider-grok/src/server/driver.ts#L50-L80)).

### 4. Google Antigravity / Gemini

- **Process Start**: Spawns `antigravity-acp` / `agy` via `buildAntigravityAcpSpawnInput` ([apps/server/src/provider/antigravityAuthSupport.ts:245](/tmp/t3code-research/t3code/apps/server/src/provider/antigravityAuthSupport.ts#L245)).
- **Protocol**: ACP over stdio NDJSON (`AcpSessionRuntime.ts`).
- **Streaming & Event Normalization**: Uses `AntigravityAdapterV2.ts` on top of `makeAcpAdapterV2`, normalizing ACP stream items into `ProviderAdapterV2Event` ([apps/server/src/orchestration-v2/Adapters/AntigravityAdapterV2.ts:40](/tmp/t3code-research/t3code/apps/server/src/orchestration-v2/Adapters/AntigravityAdapterV2.ts#L40)).
- **Session Resumption**: ACP `session/load` and `session/resume` using `sessionId`.
- **Permissions**: Handled via ACP `session/requestPermission` with Antigravity-specific permission dispositions ([AntigravityProtocol.ts:25](/tmp/t3code-research/t3code/apps/server/src/provider/acp/AntigravityProtocol.ts#L25)).
- **MCP Injection**: Transmitted via `mcpServers` parameter in ACP `session/new`.
- **System Prompt**: Injected via `antigravityAppendsSystemPrompt` and `buildAntigravityPrompt` ([apps/server/src/provider/acp/AntigravityAcpSupport.ts:110](/tmp/t3code-research/t3code/apps/server/src/provider/acp/AntigravityAcpSupport.ts#L110)).
- **Detection & Auth**: Probed via `AntigravityAuth.ts` and ACP `authenticate` (supports browser OAuth, API key, Vertex AI credentials).
- **Interruption**: Sends ACP `session/cancel`.
- **Version Drift**: Release tracking via `antigravityCliRelease.ts`.

### 5. Cursor

- **Process Start**: Directly imports and instantiates `@cursor/sdk` in Node ([packages/provider-cursor/src/server/driver.ts:6](/tmp/t3code-research/t3code/packages/provider-cursor/src/server/driver.ts#L6)).
- **Protocol**: Direct Node.js in-process SDK method invocations and async iterators.
- **Normalization**: Translates SDK stream chunks into `ProviderAdapterV2Event` via `makeCursorAdapterV2` ([packages/provider-cursor/src/server/adapter.ts](/tmp/t3code-research/t3code/packages/provider-cursor/src/server/adapter.ts)).
- **Session / Auth**: Restores sessions by conversation ID; reads credentials from OS credential storage (`credentialStore.ts`, `auth.ts`).

### 6. OpenCode

- **Process Start**: Spawns `opencode serve` / connects to local OpenCode REST and Server-Sent Events daemon ([packages/provider-opencode/src/server/OpenCodeServerOwner.ts](/tmp/t3code-research/t3code/packages/provider-opencode/src/server/OpenCodeServerOwner.ts)).
- **Protocol**: HTTP REST + Server-Sent Events (SSE).
- **Normalization**: Maps SSE chunks (`step_start`, `tool_call`, `step_finish`) to `ProviderAdapterV2Event` in `packages/provider-opencode/src/server/v2/adapter.ts`.
- **Session / MCP / Auth**: Session ID passed in REST routes; MCP servers configured in server launch payload.

### 7. ACP Registry (Copilot, Devin, Kimi, Droid, etc.)

- Dynamic discovery mechanism downloading agent manifests from `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json` ([packages/provider-acp-registry/src/server/AcpRegistrySupport.ts:47](/tmp/t3code-research/t3code/packages/provider-acp-registry/src/server/AcpRegistrySupport.ts#L47)). All agents adhere to the standard ACP JSON-RPC stdio protocol.

---

## (c) Local CLI Flags Comparison

_Inspected directly on host environment (read-only `--help` output)._

| Capability / Flag                   | Claude Code (`claude`)                                                                                                                 | Grok CLI (`grok`)                                                                                                                                      |
| :---------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Non-interactive / Print mode**    | `-p, --print`                                                                                                                          | `-p, --single [<PROMPT>]` (or `grok agent stdio` for ACP)                                                                                              |
| **Streaming JSON output**           | `--output-format stream-json --include-partial-messages` (also: `--input-format stream-json`)                                          | `--output-format streaming-json --include-partial-messages` (also supports `streaming-messages-json`)                                                  |
| **Pass MCP config**                 | `--mcp-config <configs...>` (JSON string or file), plus `--strict-mcp-config`                                                          | **No CLI flag** on `grok` or `grok agent stdio`. Configured via `grok mcp add` in `.grok/config.toml` (or via ACP `session/new` `mcpServers`)          |
| **Restrict built-in tools**         | `--tools ""` (disables all built-in tools), `--disallowed-tools <tools...>`, `--restricted`                                            | `--tools ""` (or list), `--disallowed-tools <tools...>`, `--disable-web-search`, `--no-subagents`                                                      |
| **Permission mode / Approvals**     | `--permission-mode <mode>` (`acceptEdits`, `auto`, `bypassPermissions`, `manual`, `dontAsk`, `plan`), `--dangerously-skip-permissions` | `--permission-mode <MODE>` (`default`, `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions`, `plan`), `--always-approve`                              |
| **Append / Override system prompt** | `--system-prompt <prompt>` (override), `--append-system-prompt <prompt>` (append), `--system-prompt-snapshot <on\|off>`                | `--system-prompt-override <PROMPT>` (alias: `--system-prompt`), `--system-prompt-file <PATH>`, `--rules <RULES>` (append)                              |
| **Choose model**                    | `--model <model>` (e.g. `sonnet`, `opus`), `--fallback-model <model>`                                                                  | `-m, --model <MODEL>`, `--reasoning-effort <EFFORT>`                                                                                                   |
| **Resume session by ID**            | `-r, --resume <uuid>` (or `--session-id <uuid>` for new, `--fork-session` to fork)                                                     | `-r, --resume [<ID_OR_TITLE>]` (or `-s, --session-id <UUID>` for new, `--fork-session` to fork)                                                        |
| **Set working directory**           | **No `--cwd` flag** (must set process working directory; `--add-dir <dirs...>` adds extra dirs)                                        | `--cwd <CWD>` (and `--add-dir <DIR>`)                                                                                                                  |
| **Ignore user/project config**      | `--bare` (skips CLAUDE.md, plugins, memory), `--setting-sources ""` (empty string ignores user/project settings)                       | **No single `--bare` flag**; `--no-memory`, `--no-plan`, `--no-subagents` isolate features. (_Inferred:_ set isolated `GROK_HOME` to skip user config) |

---

## (d) Recommendations for Corvus

### 1. Minimal `HarnessProvider` Interface & Normalized Event Type

```typescript
export type NormalizedHarnessEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'thought_delta'; thought: string }
  | { type: 'tool_call_started'; toolCallId: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_call_completed'; toolCallId: string; output: unknown; isError?: boolean }
  | { type: 'turn_completed'; status: 'completed' | 'interrupted' | 'failed'; error?: string }
  | { type: 'session_created'; sessionId: string }

export interface HarnessTurnInput {
  sessionId: string
  prompt: string
  isResume: boolean
  systemPrompt?: string
  model?: string
  cwd: string
  signal?: AbortSignal
}

export interface HarnessProvider {
  readonly id: 'claude' | 'grok'
  isInstalled(): Promise<boolean>
  isAuthenticated(): Promise<boolean>
  runTurn(input: HarnessTurnInput): AsyncIterable<NormalizedHarnessEvent>
}
```

### 2. Concrete Headless Execution Recipes

Corvus runs its read-only tool server at `node apps/server/src/cli.ts mcp`.

#### (A) Claude Code Recipe

**Verified by Corvus on 2026-11-27 with Claude Code 2.1.332** (a real question
answered in 18 s using only Corvus tools). Spawn with stdin set to `/dev/null`;
otherwise the CLI waits 3 s for piped input.

```bash
claude -p "<prompt>" \
  --output-format stream-json --verbose \
  --mcp-config '<json with mcpServers.corvus>' --strict-mcp-config \
  --tools "" --allowedTools "mcp__corvus__*" \
  --setting-sources "" \
  --append-system-prompt "<system prompt + workspace digest>" \
  --session-id "<NEW_UUID>"        # later turns: --resume "<UUID>"
```

Do not use `--bare`: it skips OAuth credential discovery, so subscription login
stops working. `--permission-mode bypassPermissions` is unnecessary because
`--tools ""` plus `--allowedTools` already limits the session to Corvus tools.
Observed stream events: `system:init` (lists tools and MCP server status),
`assistant`, `user` (tool results), `system:thinking_tokens`,
`rate_limit_event`, and a final `result` (subtype, `num_turns`, `duration_ms`,
`result` text).

#### (B) Grok CLI Recipe

Grok does not support inline `--mcp-config`. Corvus can choose between two recipes:

- **Recipe 1 (Direct CLI with Isolated Project Config - Recommended for simple setups)**:
  Create a temporary `./.grok/config.toml` inside the target notebook working directory:

  ```toml
  [mcp_servers.corvus]
  command = "node"
  args = ["apps/server/src/cli.ts", "mcp"]
  ```

  Spawn Grok headless:

  ```bash
  grok -p \
    --output-format streaming-json \
    --include-partial-messages \
    --tools "" \
    --always-approve \
    --no-memory \
    --no-subagents \
    --cwd "<NOTEBOOK_DIR>" \
    --session-id "<NEW_UUID>" \
    "Your notebook prompt here"
  ```

  _For subsequent turns_: use `-r "<UUID>"`.

- **Recipe 2 (ACP Stdio - Architectural alignment with T3 Code)**:
  Spawn `grok agent stdio --always-approve` as a persistent subprocess. Send JSON-RPC `session/new` specifying `mcpServers: [{ name: "corvus", command: "node", args: ["apps/server/src/cli.ts", "mcp"] }]`. Consume standard ACP `session/update` notifications.

### 3. Critical Pitfalls to Test For

1. **Tool Name Mangling in Grok**: In Grok, MCP tools may be invoked via an internal `use_tool` wrapper named `<server>__<tool>` (e.g. `corvus__read_note`) ([packages/provider-grok/src/server/xaiAcpExtension.ts:561](/tmp/t3code-research/t3code/packages/provider-grok/src/server/xaiAcpExtension.ts#L561)). Corvus must strip the prefix when routing to its MCP server.
2. **Stdio Stream Chunk Splitting**: When reading stdout from Node `child_process`, JSON lines frequently split across multiple data chunks. Corvus must buffer and parse line-by-line (`readline` or NDJSON transform).
3. **MCP Subprocess Orphan Leaks**: When `claude` or `grok` exits (especially on abort/SIGINT), ensure spawned MCP servers (`node apps/server/src/cli.ts mcp`) receive termination signals. Use process groups (`detached: true` on Linux with `process.kill(-pid)`) or stdio close listeners.
4. **Claude `--bare` vs Auth**: `--bare` skips keychain and OAuth credential auto-discovery; ensure `ANTHROPIC_API_KEY` is present in the environment or use `--setting-sources ""` if relying on existing CLI login.
5. **Session File Contention**: Resuming a session while an older turn's process is still settling disk writes triggers CLI file lock errors. Await process exit before initiating the next turn.
6. **Stderr Diagnostics Separation**: Diagnostic warnings, token limit alerts, and crash traces are written to stderr; keep stderr captured separately to diagnose failed runs without corrupting stdout JSON streams.
