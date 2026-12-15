# A daily study routine

Corvus's study tools work best as one routine: review what is due, read today's
share of the book, check what you remember, and let the schedules bring things
back. This guide walks through a day and a week with a book in a notebook. The
per-view specs ([Reader](ui/reader.md), [Review](ui/review.md),
[Chat](ui/chat.md), [Library](ui/library.md)) have the details.

## Set up once per book

- **Pick a finish date.** On a chapter's contents page, **Set a finish date**
  opens **Finish this book by**; **Save** it. A box then shows the pace
  (`23 of 40 sections left · 9 days · about 3 a day`), today's share and links
  to today's sections. **Change** moves the date or offers **Remove plan**. You
  can also tell Corvus in chat ("I want to finish this by March 1") and it sets
  the plan.
- **Make a deck as you go.** A section's **Cards** button (or `/flashcards` in
  chat) opens the dialog for a flashcard deck on it. Decks feed spaced review;
  quizzes don't.

## Every day

### 1. Daily review first

Open the **Library** tab in the side panel and pick **Daily review** at the top
(`3 cards · 2 sections due`). It gathers everything due across the notebook:

- **Cards due:** **Start daily review**, reveal each card (`Space`), then rate
  **Again** / **Hard** / **Good** / **Easy** (`1`–`4`). Each button shows when
  the card comes back. **Undo** (`Z`) takes back a rating.
- **Sections to recall:** sections whose [recall](ui/reader.md#recall) is due.
  **Recall** opens the section in the Reader with the Recall panel already open.
  With no cards due, the button reads **Start recalling**.
- **Terms to revisit:** key terms you muddled or missed in a drill or a recall
  check, a day (missed) or three (muddled) later. **Test me on these N** runs
  the terms drill in the chat; the ones you now know drop off.
- **Reading today:** books with a plan and sections left today. **Read** opens
  the next one. With nothing to review or recall, the button reads **Start
  reading**.

When the cards are done, the summary lists **Slipped this session**: every card
you rated **Again**.

From a terminal, `corvus cards` reviews the same due cards (`corvus cards <deck>`
for one deck): Enter shows the back, `1`–`4` rates it, `q` stops. `corvus quiz`
lists the notebook's quizzes and `corvus quiz <quiz>` takes one and saves the
attempt. Both take `--notebook <id>`.

- **Quiz me on these** asks the chat for a short quiz on the ideas behind those
  cards, from a new angle rather than the same wording.
- A card forgotten three or more times carries a red **Forgotten N×** mark, and
  its row in the list offers **Rework with Corvus**. Corvus works out with you
  why the card doesn't stick and proposes a better one; it saves the new card
  once you agree, and the card keeps its place in the schedule.

### 2. Before reading a section: warm up

The first time you open a section, a row above the text offers **Warm up**.
Corvus asks two or three questions about the section's main ideas, with no
answers. Guess in the chat, even wildly: guessing first makes the answers stick
when you read them. The questions then sit above the text under **Read with
these in mind**.

Missed the row? The section's `⋯` menu has **Warm-up questions** any time.
Warm-ups are offered in the by-section view only, not in the whole chapter.

### 3. While reading

- **Ask** on any paragraph attaches it to the chat; ask about anything unclear.
- **Tag** marks a paragraph (`#confused`, `#revisit`, `#key`, `#question`) with
  an optional note; the Notes tab collects them.
- **Explore** asks for an interactive explorer of the passage. On a saved
  explorer, set the controls where you want them and press **Ask about this**:
  Corvus sees exactly what you see and ties it back to the book.

### 4. After the section: check yourself

1. **Check my warm-up** (under the text, once a warm-up exists) has Corvus
   answer each warm-up question next to your guess.
2. **Recall this section** hides the text and asks **What do you remember?**
   Write the main ideas in your own words, then **Check with Corvus**
   (`⌘/Ctrl+Enter`). Corvus says what you got right, what you left out and what
   was wrong, with links to the paragraphs, and schedules the section's next
   recall.

Try not to peek. **Show the text** is there, but the check will say you looked,
and a solid recall written while looking counts as a partial one.

### 5. At the end of a chapter

Switch the chapter to **Whole chapter** and press **Recall the chapter**. Write
down everything you remember, in any order, and **Check with Corvus**. Corvus
goes section by section and schedules a recall for each one (a section you left
out counts as shaky), so one sitting covers the whole chapter.

## Every week

- **Deck progress:** open each deck from the Library. Its cover shows
  **Progress**: how much you remembered over the last 30 days, cards by stage
  (**New**, **Learning**, **Young**, **Mature**) and how many come due each day
  this week. Below 80% (after ten or more reviews), lean on the Slipped list's
  quiz and rework.
- **Weak spots:** type `/weak` in chat (optionally with a topic or deck). Corvus
  goes over the quiz questions and cards you miss most, explains the idea behind
  each from the book and suggests what to do next.
- **Study log:** the **Study log** tab lists misconceptions Corvus noted;
  filter to open ones and resolve what you now understand.
- **Pace:** glance at the reading plan box. If the date has stopped being
  realistic, **Change** it rather than skipping days.

Quizzes fit anywhere. After a quiz, **Retake N missed** is a quick practice
round (with **Rate confidence** on, it takes lucky guesses back too), and **Quiz me on these** asks for a fresh quiz on the ideas behind the
misses (two questions per miss).

## How the schedules work

**Flashcards** use FSRS, a spaced-repetition scheduler. Each rating sets the
card's next interval; cards you know drift further apart, and **Again** brings a
card back soon. It aims to have you remember about 90% of cards when they come
due. A card is **Young** until its interval reaches 21 days, then **Mature**.

**Section recalls** follow a simple ladder set by Corvus's verdict:

| Verdict | Comes back after                                             |
| ------- | ------------------------------------------------------------ |
| Shaky   | 1 day                                                        |
| Partial | 3 days                                                       |
| Solid   | 7 days, then 14, 28, 56 for each solid in a row (60 at most) |

A solid recall written after showing the text counts as partial. The chapter
contents show each recalled section's last verdict and when it's due
(`Recalled in part · again in 3 days`, or **Recall due**), and the next check
reminds Corvus what you missed last time.

**Reading plans** spread the sections you haven't opened across the days left,
today and the finish day included. Today's share is fixed at the start of the
day, so reading ahead lowers tomorrow's and a skipped day raises the rest. A
section counts as read once you open it, and sections opened before you set the
plan count as read. Once the date has passed, everything left is today's.
