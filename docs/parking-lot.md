# Parking lot

Ideas nobody has asked to build yet. When the author asks for one, promote it
into a milestone in [roadmap.md](roadmap.md) and remove it from here.

## Next candidates

- **Spaced repetition:** FSRS scheduling (`ts-fsrs`) for flashcards, with a
  daily due queue.
- **Regenerate stale artifacts:** staleness is already flagged from recorded
  provenance; regenerate a quiz or deck from current sources without losing its
  review history.
- **Podcasts:** a two-host script, then Gemini multi-speaker TTS, joined with
  ffmpeg. Needs a job queue because it takes minutes.
- **Sections an agent picks for a long chapter:** a novel's chapter with no
  `##` headings is one section. An agent could pick split points between
  paragraphs, keeping plain labels in `book.yaml`.
- **Join a block to the one before from the fix view:** a PDF that breaks a
  paragraph in the wrong place leaves two blocks; a fix edits one block at a
  time, so it can't merge two blocks yet.
- **URLs the PDF line-wrapped:** the extractor can leave a space inside a URL
  (`https://creativecommons .org/licenses/…` in a figure credit), so the
  Reader links only its first half. The extractor, or its check, could rejoin
  them.
- **Bots:** named presets (instructions, source scope, model, suggested
  prompts) that a chat starts from.
- **OpenRouter / direct API provider:** run chat turns and PDF image passes
  over an API key through the AI SDK without a CLI harness.

## Maybe later

- Past chats indexed as a searchable `chats` source.
- Embeddings with `sqlite-vec` for hybrid search, if lexical FTS5 misses.
- A `.corvus.yml` manifest inside a study repo (roles, ignores).
- Commit-triggered suggestions ("you finished an exercise; want a quiz?").
- Remote git sources: clone plus scheduled pull.
- Choosing a different model per task.
- `corvus quiz` / `corvus cards` in the terminal to take artifacts without the
  web UI.
- Swipe left / right to rate a flashcard on touch screens.
- Select a line range by touch in the file viewer.
- Reveal the open file in the source tree, and a filter over the tree.
- OCR fallback for scanned PDFs with no text layer.
- Fold the remaining hand-rolled buttons (`study-btn`, `msg-action-btn`,
  `thread-row-btn`, `aside-foot-btn`, `.link-button`) into shadcn `Button`
  variants, and the rail and panel drawers into a shadcn `Sheet`.
