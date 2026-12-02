# Book from a PDF

A PDF becomes a book without the CLI. The page is `#/n/<notebook>/books/new/<job>`, inside
the notebook's shell, with "Book from a PDF" in the top bar and no Library
panel. It is one quiet column, at most 640px wide, with 16px gutters on a
phone.

## Upload

**Book from a PDF** is the middle mode of the [add panel](sources.md#add-panel)
(below 480px the modes read Files, PDF and Folder). A dashed slot, "Choose a
PDF", opens the file picker; a picked PDF becomes one row with its name and
size, and a thin bar with a percentage while it uploads (up to 100 MB).
**Upload** sends it and opens its page; the dialog closes.

Below, **Waiting to be added** lists the server's PDFs not yet added: the
file name (or the book and chapter of a re-extract), a few words on where it
is (Chapters to review, Reading page 34 of 84, Ready to add, Failed,
Cancelled) and how long ago it changed. A row opens its page; its bin button
deletes it. A line says Corvus deletes them after a week untouched.

## The page

- **Head:** the file name as the title, then "88 pages · chapters proposed
  from its outline; check them" (or "no outline, so one chapter for now").
  A re-extract says "Extract chapter 03 again", from which PDF into which
  book, and that fixes and the agent's edits are replayed.
- **Chapters:** one block per chapter, divided by lines: a two-digit number
  and a title on the first line, a remove button at its end; then **From**
  and **To** page fields side by side, each with a small image of that page
  under it, so a range that starts on a blank page or ends mid-chapter shows.
  Images follow the fields once typing stops. **Add a chapter** adds one
  after the last, from the next page to the end. Pages are the PDF's own,
  counted from 1; gaps are fine. Before anything is sent, a bad list (a
  number that isn't two digits, a repeated number, a page outside the PDF, a
  range that ends before it starts, two chapters sharing a page) gets one
  quiet error line. A re-extract has its one chapter, its number fixed.
- **Agent pass:** a checkbox, off, "Let an agent fix the layout of hard
  pages", with a line on what it may and may not change. Checked, it shows a
  provider (only those that take images), a model, and Only pages the checks
  flag or Every page. With no such provider, one line says so.
- **Extraction:** with a clean outline, and not a re-extract, the chapter
  list starts as one line, "22 chapters detected from outline · Edit
  chapters", and the button reads **Build book**. Opening the list, a PDF
  with no outline, or a re-extract shows the chapter editor, and the button
  reads **Extract 3 chapters** (or **Extract the chapter**). After a run it
  reads **Extract again**. While it runs, a thin bar in the accent colour,
  "Reading page 42 of 84. You can leave this page; it keeps going." (then
  Writing chapter 2 of 3, Agent pass: page 3 of 9) and **Cancel**. The page
  polls every second, so a reload or another device finds it where it is. A
  failure shows the server's reason (Interrupted by a server restart,
  Cancelled, the extractor's last lines) and **Extract again**. Done, it
  says "3 chapters · 191 blocks · 2 to check (22 s)", and the agent's line
  when it ran. Editing the chapters after that says they changed and offers
  **Extract again**; adding waits for it.
- **Add the book:** Title (the PDF's Title when it has one, otherwise the
  file name read as words), Author (the PDF's Author when it has one, and
  it may be left empty), Notebook (this one, any other, or "A new notebook…"
  with a name field). Source id (from the title; citations name the book by
  it) sits behind **Advanced**. **Add the book** writes every chapter in one
  pass and opens the book in the Reader, in its notebook.
  A re-extract has **Replace chapter 03** instead, which opens that chapter.
- **Delete this PDF** at the foot, with a confirmation; a running extraction
  stops first.

A PDF book's chapter is extracted again from the Reader: see
[Reader](reader.md#contents).
