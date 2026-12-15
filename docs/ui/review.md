# Review

Shared tokens, layout, and conventions are in [ui.md](../ui.md).

Route: `#/n/:id/review/:artifact`, rendered in the main pane beside the
[companion](#companion). Designed for single-handed mobile use with a slim
header, scrolling body, and fixed footer keeping the primary button in one
place. Below 820px, Review hides the global top bar.

## Cover

Shows artifact kind, item count, title, and current standing (latest score,
cards known such as `Knew 7/15 · 19h ago`, or resume position), with **Start**,
**Resume**, or **Practice N missed** in the footer (it takes the latest
attempt's lucky guesses too, as **Practice 2 missed, 1 guessed**, and the score
line counts them: `Last score 8/10 · 1 lucky guess · 2h ago`). Stale/missing cited files
show a notice with **Regenerate**, which regenerates the artifact in place from
current sources while keeping past attempts and flashcard FSRS scheduling.

Once any card of a deck has been studied in spaced review, its cover shows
**Progress**: how much was remembered over the last 30 days (`82%`, with `18 of
22 reviews of cards you had learned`; ratings of new or still-learning cards
don't count), a stacked bar and legend of cards by stage (**New**, **Learning**,
**Young** under a 21-day interval, **Mature** at 21 days or more), and seven
small bars of how many cards come due each day from today (overdue and new
cards count toward today). With ten or more such reviews under 80%, a note says
spaced review aims for about 90% and points to the Slipped list's quiz and
rework. It refreshes after every rating and undo.

Below the header sit **Shuffle** and, on decks, **Type answers** (on quizzes,
**Answer before choices**) toggles (persisted per browser; see
[Typing answers](#typing-answers) and [Answer before choices](#answer-before-choices)) and a
collapsible **Details** section showing scope, cited files with versions
(`changed` / `missing` status), age (and last updated time after regeneration),
model label, chat link, past attempts/passes (current-version quiz attempts
clickable to review; earlier versions labeled `prior version`), and **Delete**.

## Quiz

One question at a time under a close button, progress bar, and `3/8` counter.
Choices render as radio rows selectable by click/tap, `1`–`6`, or `A`–`F`.
**Check** marks right/wrong (`✓` / `✗`) and reveals the explanation and
citations; **Continue** advances (`Enter` triggers both). **I don't know**
reveals the answer and counts as missed.

Results display the score (`6/8`), expandable per-question review, and **Retake
N missed** (an unrecorded practice round, in the order the questions were
asked). With any misses, **Quiz me on these**
beside the review list sends one prompt in the companion chat asking for a new
quiz (two questions per miss, 3 to 10) on the ideas behind the missed questions:
each listed with the wrong pick (or "I didn't know"), the answer and its
citations, to be tested from a new angle rather than repeated. The button then
reads **Asked in chat**.

**Add N to flashcards** sits beside it and turns the missed questions into
cards in one deck per quiz, **Missed: <quiz title>**, so spaced review and
Daily review bring them back. Each card asks the question (listing the choices
when the question points at them, such as "Which of the following…" or "…is
NOT…") and answers with the right choice in bold and the explanation, with the
question's citations. Questions already in the deck aren't added again, and the
deck's existing cards keep their schedules. Afterwards the button becomes
**Added N cards to Missed: <quiz title>**, the title opening the deck; when
every miss of a later run is already there it reads **In Missed: <quiz
title>**. Deleting the deck lets the next add start a new one.

### Answer before choices

With **Answer before choices** on (a switch on the quiz cover, persisted per
browser, off by default), each question first shows only its prompt and a
**Your answer** box that takes focus, so the learner has to recall the answer
instead of recognizing it. The choices stay hidden, and choice shortcuts do
nothing, until **Show choices** (or `Enter`); **I don't know** still works.
The written answer (or **No answer written**) then sits above the choices and
picking and **Check** work as usual. A resumed question that already has a
pick shows its choices. After **Check** the feedback repeats the written answer,
and **Compare with Corvus** (when something was written) sends one prompt with
the question, the written answer, the pick and the correct answer, asking the
companion to judge the written answer on its own and say whether it was known
or only recognized. While the choices are hidden the companion chat gets the
prompt and the answer so far but not the choices; once they show it gets both.
Written answers are kept with the run, so a reload resumes with them, and saved
with the attempt (trimmed, up to 2000 characters each). On results and on a past
attempt, each question that has one shows **You wrote** above the pick (labelled
**You picked**) and the right answer, and **Quiz me on these** passes what was
written for each miss or lucky guess, asking the companion to start from it.

### Rate confidence

With **Rate confidence** on (a switch on the quiz cover, persisted per browser,
off by default), **Check** becomes three buttons under the choices, **Sure**,
**Unsure** and **Guess** (`J`, `K`, `L`; `Enter` then only continues), so each
answer is checked together with how sure the learner was, at no extra tap. The
feedback speaks up for the two answers that matter most: a wrong answer marked
**Sure** ("You were sure of this one…"), and a right one marked **Guess**
("Right, but a guess. It comes back with the misses."). **I don't know** takes
no rating.

The results add how each level turned out (**Sure 4/6 right · Unsure 2/3 right
· Guess 1/1 right**) with a line counting confident misses and lucky guesses,
and tag those questions **Sure, but wrong** and **Lucky guess** in the list.
Lucky guesses count as not known: **Retake**, the cover's **Practice**,
**Quiz me on these** and **Add N to flashcards** take them along with the misses
(**Retake 2 missed, 1 guessed**, or **Retake 1 lucky guess** when every answer
was right), and the drill prompt says which
misses the learner was sure of. The ratings are saved with the attempt, show
again when a past attempt is opened, go to the companion chat once a question
is checked, and reach the agent through `list_review_history`.

## Flashcards

One card at a time. Tapping the card, clicking **Show answer**, or pressing
`Space` reveals the back. **Again** (`1`) or **Got it** (`2`) rates and
advances; `←`/`→` navigate cards.

On a touchscreen, a revealed card can also be swiped: left for **Again**,
right for **Got it** (**Good** in spaced review). The card follows the finger and
names the rating once the drag is far enough; a shorter drag snaps back, and an
up-or-down drag scrolls the page as usual.

End-of-pass summary shows the score (`7/15`), lists missed cards, and offers
**Review N again** (practice only, not saved as an attempt; full passes save an
attempt). **Quiz me on these** beside the missed list asks the companion chat
for a quiz on those cards' ideas, the same way as for quiz results.

Spaced review (a deck's **Review N due** or the Library's **Daily review**)
rates each revealed card **Again** / **Hard** / **Good** / **Easy** (`1`–`4`),
each showing its next interval. After a rating, **Undo** (`Z`) above the next
card, or on the done screen, restores the card's previous schedule and brings it
back with its answer showing; repeated undos walk back through the session.
When the server refuses an undo (the card was rated or reworked elsewhere since,
or the deck is gone), the session forgets its undo steps, Undo and `Z` go away,
and a line says the rating can't be undone anymore.
A card forgotten three or more times (its FSRS lapses) carries a red
**Forgotten N×** mark beside its state badge; once it is turned, **Rework with
Corvus** under its back asks the companion chat to help rewrite it (the same
prompt as in the Slipped list below), then reads **Asked in chat**.

### Typing answers

With **Type answers** on (a switch on the deck cover and on Daily review's start
screen, shared and persisted per browser, off by default), every card's front
in a pass or in spaced review has a **Your answer** box that takes focus. Typing
never triggers study shortcuts; `Enter` turns the card (`Shift`+`Enter` for a
new line) and **Show answer** still works. Once turned, **Your answer** sits
between the front and the back (or **No answer typed**), and rating works as
usual. Typed answers are kept for the session, so Undo or stepping back shows
them again. The typed answer goes to the companion chat with the card, before
and after turning, and **Compare with Corvus** (after turning, when something
was typed) sends one prompt with the front, the answer and the back asking what
was right, what was missed and which rating fits.

The spaced-review done screen lists **Slipped this session**: every card rated
**Again** at least once, in the order it was first missed, expandable to its
answer and citations (plus its deck in daily review, and how often it has been
forgotten). **Quiz me on these** beside the list asks the companion chat for a
quiz on those cards' ideas, naming each card's deck (when several decks are in
the list) and lapse count so the agent can spend more on the chronic ones.
Undoing an Again takes the card off the list again if that was its only miss.

Daily review also lists book sections due for [recall](reader.md#recall) under
**Sections to recall** (section, chapter, the book when several books are due,
last verdict and what was missed). **Recall** opens the section in the Reader
with its Recall panel open. With no cards due it reads **N sections to recall**
with **Start recalling** (Enter) instead of **All caught up**, and the done
screen lists them under **Next: sections to recall**. The Library's Daily
review row counts both (`3 cards · 2 sections due`) and shows in a notebook
with recalls due but no decks.

[Key terms](reader.md#key-terms) muddled or missed the last time they were
tested come back on Daily review under **Terms to revisit**: a missed term one
day after that test, a muddled one three days after. A term known since it
slipped comes back too, 7 and then 21 days after each time it was known, until
it has been known three times in a row (`known last time, checking it stuck`). Each row shows only the
term, its chapter (and book when several books are due) and how it went, not
the definition, since the drill asks for it. **Test me on these N** sends the
same drill as the Terms tab to the chat, missed terms first, across books; when
Corvus records how each went, the terms it now knows drop off and the rest move
on. With no cards or sections due the screen reads **N terms to revisit** with
the drill as its main button (Enter), and the done screen lists them under
**Next: terms to revisit**. The Library's Daily review row counts them
(`3 cards · 2 terms due`).

Books with a [reading plan](reader.md#reading-plan) and sections left for today
show under **Reading today** (book, `2 sections today · finish by Wed, Jan 20`
and the next section); **Read** opens that section. With nothing to review or
recall the screen reads **Nothing to review** with **Start reading**, and the
done screen lists them too. The Library's Daily review row adds today's reading
(`3 cards due · 2 to read`, or `2 sections to read` alone) and shows when a plan
has sections left today even with no decks or recalls.

Once anything has been studied in the notebook, Daily review's start and done
screens end with **Activity**: a line with the current streak (`3-day streak`,
`3-day streak, nothing yet today` while today is still empty, `Studied today`,
or `Last studied Dec 2` after a break) and `Studied 5 of the last 7 days`; a
grid of the last 12 weeks, one square per day on this device's clock (weeks as
columns, Monday on top), shaded in four steps against the busiest day by cards
rated (spaced review and deck passes), quizzes taken, recall checks and sections
read for the first time, with each day's counts in its tooltip and a one-line
text summary for screen readers. Each day is a button: the grid is one tab stop
(the last day studied, or the open one), arrow keys move a day up or down and a
week left or right, Home and End jump to the ends, and Enter, Space or a click
opens the day under the grid: its decks with cards rated, its quizzes with each
attempt's score in order (`2/4, then 4/4`), its recall checks with the outcome,
and the sections read for the first time, the decks and quizzes linking to their
covers and the sections to the Reader (a section the book no longer has keeps
its line without a link). A day with nothing reads `Nothing studied this day.`
**Quiz me on this day** under an opened day asks the companion for a quiz on
it: the day's sections (each once, with its last recall that day, the shakiest
first, at most 8, attached as section chips; sections the book lost are left
out), the decks rated and the quizzes taken with their ids and scores. The
companion aims more questions at shaky recalls and the day's misses, then the
button reads **Asked in chat**.
Escape, the close button or clicking the day again closes it and puts focus
back on the day. Last come the last 7 days in numbers (cards, the share
of learned cards remembered in spaced review, quiz answers right, recalls,
sections read), leaving out what wasn't done. **Talk over my week** asks the
companion how the week went and how to pace the next few days, then reads
**Asked in chat**. It refreshes after each rating, undo, saved quiz or pass and
chat turn. Deleting a deck or quiz takes its history with it.

These counts keep up with the clock in a tab left open: a card or section recall
that falls due shows on Daily review, the deck cover and the Library row within
seconds, and after midnight **Reading today** moves to the new day's target.

## Companion

Uses the same companion panel as the [Reader](reader.md#companion) with **Chat**,
**Study log** and **Library** tabs (no Notes). Each chat turn sends the active Review item
state (question/choices or card front, plus answer/explanation or card back only
after checking/revealing) so questions like `"why is my answer wrong?"` work
without extra explanation. Below 820px, Review's header includes a chat button
(with active-turn indicator) that opens the companion full-screen on the Chat
tab.

## Runs

In-progress runs persist in browser storage so reloads resume from the cover.
Closing Review returns to the previous page or chat.
