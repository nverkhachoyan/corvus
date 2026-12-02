# Review

Part of the [UI direction](../ui.md), which holds the tokens, the layout
and the conventions every view follows.

`#/n/:id/review/:artifact`, in the main pane with the [companion](#companion)
beside it: a focused study mode, built first for a phone held in one hand. Every screen has a slim
header, a scrolling body and a footer that keeps the main action in one
place, within thumb reach. No uppercase labels, banners or key hints in the
flow; the shortcuts are listed under `?`. Below 820px Review hides the top
bar.

## Cover

Kind and count, the title, and where you stand (last score, or for a deck how
many you knew last time, `Knew 7/15 · 19h ago`, or the question or card you
stopped at), with Start, Resume or "Practice N missed" in the footer. A
changed or missing cited file shows one quiet notice with Regenerate.

Below sit a Shuffle switch (answers for a quiz, cards for a deck; remembered
per browser) and a collapsed **Details** row with what it covers, the cited
files (named with their folder, `chapter06/README.md`) and their saved short
versions (`changed` or `missing` against the live tree), age, the model by
name (`Opus 5.5`) and a link to its chat, past attempts, which open as a
results review, and Delete.

## Quiz

One question at a time under a close button, a progress bar and `3/8`.
Choices are plain rows with a radio circle (no letter badges). Pick an answer
(tap, `1`–`6` or `A`–`F`); **Check** marks it right or wrong (the circle
becomes ✓ or ✗) and shows the explanation and its citations; **Continue**
moves on (`Enter` does both). "I don't know" shows the answer and counts it as
missed.

Results show the score once (`6/8`, with "All correct" only when it is), a
tap-to-expand review of each question (your answer, the answer and why), and
"Retake N missed", a practice round that is not saved as an attempt.

## Flashcards

One card at a time. Tapping the card, Show answer or `Space` reveals the back
under the front; **Again** or **Got it** (`1`, `2`) rates it and moves on, and
`←`/`→` step through.

The end of a pass shows the score once, like a quiz (`7/15`, with "You knew
every card" only when you did), and lists the cards to go over again, with
"Review N again". A full pass is saved as an attempt; a "Review N again" round
is practice and isn't.

## Companion

Beside Review the right panel is the same companion as in the
[Reader](reader.md#companion), with **Chat** and **Library** tabs (no Notes)
and the same chat that follows you. Each turn from its chat carries what is on
screen: the quiz or deck, and the question or card open in a run, with the
choice you picked and, once checked, the answer and explanation (a card's back
once turned). So "why is my answer wrong?" needs no more context. Below 820px,
where Review hides the top bar, a chat button at the right of Review's own
header (on the cover, a question, a card and results) opens the companion full
screen on its Chat tab; it carries the pulsing dot while a chat answers.
Passages and requests handed to the chat from Review go to the companion too.

## Runs

A run in progress is kept in the browser, so a reload or a phone dropping the
tab resumes it from the cover. Leaving returns to the chat or page you were on
before opening it.
