# pdf-extract

Corvus's PDF extractor ([ADR-0016](../../docs/adrs/0016-books-from-pdfs.md)). A born-digital PDF
goes in; a transcription folder in the layout `corvus book add` reads comes out, with
`extract.json` and `flags.json`. Corvus runs it with `uv run`; Corvus itself starts and serves
without Python.

Python 3.12 and [uv](https://docs.astral.sh/uv/). Dependencies are pinned in `uv.lock`, all under
permissive licences (pypdfium2, onnxruntime, numpy, Pillow, markdown-it-py). The layout model is
Docling's Heron as its official ONNX export (Apache-2.0), downloaded once into
`~/.cache/corvus/models/`.

Its commands are listed at the top of `pdf_extract/cli.py`. The web app's flow (ADR-0018) uses
`outline` to propose chapters without the layout model, and `extract --chapters <file.json>
--progress` to extract a reviewed list of chapters in one run, with progress lines on stderr.

```sh
uv sync
uv run pytest                       # its tests; not part of `pnpm check`
uv run python -m pdf_extract.donetest <book-or-chapter.md>   # milestone 12's done-test diff
```
