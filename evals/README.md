# Evals

Real questions that define "works well". Each set targets one source repo and
lists what a good answer must cite. They are run by hand in milestone 1 (search
only) and by a script from milestone 2.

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

## Sets

- [`sysprog.yaml`](sysprog.yaml): the author's systems-programming study repo.

Results of each run are kept in [`results/`](results/).
