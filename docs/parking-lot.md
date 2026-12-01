# Parking lot

Ideas nobody has asked to build yet. When the author asks for one, build it
(or put it on the roadmap first if it's big) and remove it from here. Add new
ideas at the bottom of the right section with one line on why they matter.

## Next candidates

- **Spaced repetition:** FSRS scheduling (`ts-fsrs`) for flashcards, with a
  daily due queue.
- **Regenerate stale artifacts:** staleness is already flagged from recorded
  provenance; regenerate a quiz or deck from current sources without losing its
  review history.
- **Podcasts:** a two-host script, then Gemini multi-speaker TTS, joined with
  ffmpeg. Needs a job queue because it takes minutes.
- **PDF sources:** ingest a PDF into the book layout of ADR-0013 (chapters,
  sections, block ids, figures), so any book reads like chapter 6.
- **The agent proposes asides:** a `propose_aside` tool, Keep or Dismiss
  under the paragraph, and a question asked about a paragraph saved on its
  block for search. ADR-0013 writes asides by hand until then.
- **Bots:** named presets (instructions, source scope, model, suggested
  prompts) that a chat starts from, so picking a bot sets how the agent
  behaves; later perhaps memory carried across a bot's threads. Wait until
  threads have been used in the source-rail layout.

## Maybe later

- Explorers that take their data from the aside (the filesystems a VFS walk
  visits, the files a stat explorer shows), so an aside on another chapter can
  point one at its own examples instead of chapter 6's.

- OpenRouter API provider through the AI SDK.
- Past chats indexed as a searchable `chats` source.
- Embeddings with `sqlite-vec` for hybrid search, if lexical search misses.
- A `.corvus.yml` manifest inside the study repo (roles, ignores), which would
  also make a "study template" repo possible.
- Commit-triggered suggestions ("you finished an exercise; want a quiz?").
- Remote git sources: clone plus scheduled pull.
- Choosing a different model per task.
- `corvus quiz` / `corvus cards` in the terminal to take artifacts without the web UI.
- Swipe left / right to rate a flashcard, so a phone needs no button reach at all.
- Select a line range by touch in the file viewer (Shift+click has no touch equivalent).
- Reveal the open file in the source tree, and a filter over the tree, once sources grow.
- Explorer WebGL fallback: when Chromium drops a frame's WebGL context (16 at
  most across all frames), say so and reload it on tap, instead of a blank
  canvas ([explorer host lessons](research/explorer-host-lessons.md) §2).
- A live preview of an explorer's HTML while the model writes it; little use
  for canvas explorers, so only if the progress line proves too little (§4).
- `corvus.fitCanvas` for canvas and three.js sizing, if evals show blurry or
  mis-sized canvases (§6).
- Kit: a label used as a column (text above its slider) keeps its name and
  value centred and joined ("Platters4"); stretch them in a column label.
