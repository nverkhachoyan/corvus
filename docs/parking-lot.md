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
- **Sections an agent picks for a long chapter:** a novel's chapter is one
  section (ADR-0017). An agent could pick split points between paragraphs,
  with plain labels kept in `book.yaml` ("Chapter I · 1 of 4", or the first
  words), adding no words to the text.
- **Join a block to the one before from the fix view:** a PDF that breaks a
  paragraph in the wrong place leaves two blocks; a fix edits one, so it
  can't join them (the held-out PDF's two dash flags were accepted as
  printed).
- **A PDF's title and author from its metadata:** the add form takes its
  title from the file name, which on a phone can be an id
  (`874902f3-….pdf`); the PDF's own Title and Author fields would be a better
  first guess.
- **A page image you can open:** the chapter review's page images are
  thumbs; tapping one could show the page full width, to read a chapter
  title that the thumb only hints at.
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
- A live preview of an explorer's HTML while the model writes it; little use
  when 13–38% of the html comes before the script, so only if the progress
  line proves too little, and after showing the title and caption early (§4).
- `corvus.fitCanvas` for canvas and three.js sizing, if evals show blurry or
  mis-sized canvases; the two stored canvas explorers had none (§6).
