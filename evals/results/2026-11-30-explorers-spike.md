# 2026-11-30: Explorers in chat, the spike (milestone 11)

The spike from [research/inline-explorers.md §9](../../docs/research/inline-explorers.md#9-the-spike),
built on `spike/explorers` (commits `4784bf2`, `639498c`, `6625656`). Claude Code 2.1.333 at its
default model (it reported `claude-opus-5-5`) and default effort, in "My notebook" with chapter 6
(`sysprog-book`). It ran against a copy of the data dir on 4322/5174. The author used it in desktop
Chrome and on a phone over `tailscale serve`. Prompt 5 was also driven once in headless Chromium at
390px.

**Result: go.** The four assumptions held on the runs made. The author called it "working really
well both on desktop and mobile" and chose to go on to phase 1 without running the remaining
prompts. So this records two prompts, not six. Prompts 1, 3, 4 and 6 weren't run, and the repair
loop (prompt 6) wasn't exercised by a real model, only by tests.

| #   | Prompt                                  | Rendered first time | Repair | Time to answer | HTML    | 390px, light and dark | State after reload | Would I study with this                                                                                        |
| --- | --------------------------------------- | ------------------- | ------ | -------------- | ------- | --------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------- |
| 1   | Seek, rotation and transfer sweep       | not run             | —      | —              | —       | —                     | —                  | —                                                                                                              |
| 2   | 3D platters, tracks, cylinders, sectors | yes (`ok`)          | none   | 2 min 36 s     | 12.2 KB | fits, both themes     | kept               | yes: the author went on to reason about cylinder-ordered layout and block groups with it, for three more turns |
| 3   | Hard link, link count, self-check       | not run             | —      | —              | —       | —                     | —                  | —                                                                                                              |
| 4   | Timeline of "Many, many filesystems"    | not run             | —      | —              | —       | —                     | —                  | —                                                                                                              |
| 5   | Normal distribution (off-book)          | yes (`ok`)          | none   | 29 s           | 4.2 KB  | fits, both themes     | kept               | yes                                                                                                            |
| 6   | Chart.js from a CDN (built to fail)     | not run             | —      | —              | —       | —                     | —                  | —                                                                                                              |

Prompt 2 was asked as "Give me a 3D view of a physical disk, its platters, tracks, cylinders and
sectors. Add some knobs I can use to play with it." The answer started from the book's Figure 6-1
values (8 sectors per track, 2 sectors per block) and cited
`sysprog-book:ch06/01-disks-and-disk-partitions.md#L20-63`. Prompt 5 searched the sources first,
found nothing, and said so: "neither covers probability, so there's nothing to cite". It labelled
the explorer general knowledge.

## The four assumptions

1. **Models write useful explorers against the kit and the bridge.** Both did, with three.js and
   Plot, styled by `corvus.css`, with no styling fixes needed.
2. **The import map and kit load in an opaque-origin srcdoc frame on the phone over the tunnel.**
   Yes. `/kit/*` needs `Access-Control-Allow-Origin: *`, in Vite as well as in `corvus serve`.
3. **The report join across `corvus serve`, SQLite and `corvus mcp` comes back in time.** Yes.
   Claude Code emits `tool_call` before it runs the tool, so the frame mounts while
   `render_explorer` waits. In the headless run the report landed about 1.6 s after mount and the
   agent read "No errors".
4. **State survives a reload.** Yes, for both explorers.

## Found while building

- **The dev API runs pending migrations on restart, against whatever data dir it serves.** Writing
  `0013-explorers.sql` in the checkout restarted the author's `pnpm dev` and applied it to the real
  `data/corvus.db`. It was rolled back (table dropped, `user_version` back to 12) and the spike
  moved to a copy at `~/corvus-spike/data`. Stop `pnpm dev` before adding a migration file.
- Headless turns need the composer's send button to be enabled first. Status loads after the page
  does.
- Servers launched from an agent session died with it, twice. The author ran the spike servers
  from their own terminals.
- The live explorer remounts once when the answer is stored: the live copy gives way to the stored
  one. Saved state carries over; a drag in progress doesn't.
