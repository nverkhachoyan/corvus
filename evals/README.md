# Evals

Real questions that define "works well". Each set targets one source repo and
lists what a good answer must cite. Milestone 1 ran the search side by hand;
since milestone 2, `corvus eval` asks the agent each question.

## Format

```yaml
source: sysprog # source id the refs below belong to
questions:
  - id: short-kebab-id
    q: The question as you'd really ask it.
    cites: [path/or/glob] # a good answer cites at least one of these
    tool: recent_changes # optional: a tool the agent should use
    note: optional hint for whoever judges the answer
```

`cites` paths are relative to the source root and may use globs. Questions
should be ones the author would actually ask; replace any that stop being true
as the study repo moves on.

## Running

```sh
pnpm corvus eval evals/sysprog.yaml [--provider <id>] [--only <id>]... \
  [--out <report.md>] [--keep-threads]
```

Each question runs in a new chat. It passes when the answer cites at least one
of its `cites` paths and, if `tool` is set, used that tool; a question with no
`cites` is left for a human to judge. Each chat is deleted once judged (the
report keeps the answer) unless `--keep-threads` is given.

## Sets

- [`sysprog.yaml`](sysprog.yaml): the author's systems-programming study repo.

Results of each run are kept in [`results/`](results/).
