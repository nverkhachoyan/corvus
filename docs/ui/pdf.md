# Book from a PDF

Shared tokens, layout, and conventions are in [ui.md](../ui.md).

Web workflow for converting a PDF into a Corvus book without using the CLI.
Route: `#/n/<notebook>/books/new/<job>`, rendered in a single 640px-max column
inside the notebook shell (top bar titled `"Book from a PDF"`, right panel
hidden, 16px mobile gutters).

## Upload

**Book from a PDF** is the middle tab in the [add panel](sources.md#add-panel)
(labeled `Files` / `PDF` / `Folder` below 480px). Choosing a PDF (up to 100 MB)
shows its filename, size, and upload progress; **Upload** creates the job,
closes the dialog, and navigates to the job page.

**Waiting to be added** lists pending ingest jobs on the server with filename
(or re-extract target), status (`Chapters to review`, `Reading page 34 of 84`,
`Ready to add`, `Failed`, `Cancelled`), last update time, and a delete button.
Jobs untouched for 7 days are automatically deleted.

## Job page

- **Header:** filename and page count with outline status (or re-extract target
  noting that user fixes and accepted agent edits will replay).
- **Chapters:** editable list of chapter blocks: two-digit number, title,
  remove button, and **From** / **To** 1-based PDF page inputs with live
  40 dpi page thumbnails below each input. **Add a chapter** appends after the
  last page. Client-side validation catches non-two-digit numbers, duplicates,
  out-of-range pages, reversed ranges, and overlaps before submission.
  Re-extract locks the chapter number.
- **Agent pass:** optional checkbox (off by default) to run layout cleanup with
  an image-capable provider (`complete()`), choosing provider, model, and scope
  (flagged pages only or all pages). Shows a notice if no image-capable provider
  is installed.
- **Extraction:** when a clean outline is detected (and not a re-extract), the
  chapter list starts collapsed (`22 chapters detected from outline · Edit
  chapters`) with a **Build book** button; otherwise the editor is open with
  **Extract N chapters** / **Extract the chapter** (or **Extract again** after a
  run). Progress polls every second (`Reading page 42 of 84`, `Writing chapter
  2 of 3`, `Agent pass: page 3 of 9`) with a **Cancel** button; jobs continue
  running if you leave the page. Editing chapters after extraction requires
  re-running before adding.
- **Add the book:** Title (from PDF metadata or filename), optional Author,
  target Notebook (current, existing, or create new), and Source ID under
  **Advanced**. **Add the book** writes all chapters in one pass and opens the
  Reader (for a re-extract, **Replace chapter NN** updates that chapter).
- **Delete this PDF:** footer action with confirmation (cancels any running
  extraction first).

Re-extracting an existing chapter starts from the
[Reader contents page](reader.md#contents).
