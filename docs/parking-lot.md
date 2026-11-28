# Parking lot

Good ideas that are not v1. An idea moves out of here only after the v1 core
loop is proven, and then it goes onto the roadmap first. Add new ideas at the
bottom with one line on why they matter.

## Planned after v1

- **Podcasts:** a two-host script, then Gemini multi-speaker TTS, joined with
  ffmpeg. Needs a job queue because it takes minutes.
- **Stale artifacts:** use recorded provenance to flag artifacts whose sources
  changed, and regenerate without losing review history.
- **Spaced repetition:** FSRS scheduling (`ts-fsrs`) for flashcards.
- **PDF sources.**

## Maybe later

- OpenRouter API provider through the AI SDK.
- Past chats indexed as a searchable `chats` source.

- Embeddings with `sqlite-vec` for hybrid search, if lexical search misses.
- A `.corvus.yml` manifest inside the study repo (roles, ignores), which would
  also make a "study template" repo possible.
- Commit-triggered suggestions ("you finished an exercise; want a quiz?").
- Remote git sources: clone plus scheduled pull.
- Choosing a different model per task.
- Shuffle quiz choices and card order per attempt, so position isn't memorized.
- `corvus quiz` / `corvus cards` in the terminal to take artifacts without the web UI.
- Retake only the questions missed in the last attempt.
- Swipe left / right to rate a flashcard, so a phone needs no button reach at all.
- Select a line range by touch in the file viewer (Shift+click has no touch equivalent).
- A rendered view for Markdown files in the file viewer, beside the line-numbered source.
- `corvus eval` cleans up or tags its threads, so eval runs don't crowd the thread list.
