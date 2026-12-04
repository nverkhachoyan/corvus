# Evals

Question sets used to check retrieval quality and grounded answers. Each file
targets one source repository and lists the files a good answer must cite.

## Format

```yaml
source: sysprog # source id for the refs below
questions:
  - id: short-kebab-id
    q: Question text as a user would ask it.
    cites: [path/or/glob] # answer must cite at least one matching path
    tool: recent_changes # optional: tool the agent must call
    notTool: log_study # optional: tool the agent must not call
    turns: # optional: follow-up turns, each graded on its own tool/notTool
      - q: A follow-up.
        tool: log_study
        newThread: true # optional: ask it in a fresh chat
    studyLog: # optional: rows the study log must hold afterwards
      - { kind: misconception, status: open, count: 1 }
    note: optional hint for manual review
```

`cites` paths are relative to the source root and support globs. Keep questions
realistic and update them as the target study repository changes.

## Running

```sh
pnpm corvus eval evals/sysprog.yaml [--provider <id>] [--only <id>]... \
  [--out <report.md>] [--keep-threads]
```

Each question runs in a fresh chat thread. It passes if the answer cites at
least one matching `cites` path and calls `tool` when specified. Questions
without `cites` are left for manual judgment. Threads are deleted after scoring
unless `--keep-threads` is passed (the report still keeps the answers).

The question's own `cites`, `tool` and `notTool` grade its first answer; each
entry in `turns` checks its own `tool` and `notTool`. A set with any `studyLog`
question runs on a copy of the database in a temporary directory (the agent's
MCP server opens the copy too), each such question starts from an empty study
log, and the copy is removed afterwards, so a real notebook's log is never
touched.

## Sets

- [`sysprog.yaml`](sysprog.yaml): systems-programming study repository.
- [`study-log.yaml`](study-log.yaml): when the agent logs, resolves, or leaves
  alone the study log, on the same repository.

Historical run logs live in [`results/`](results/).
