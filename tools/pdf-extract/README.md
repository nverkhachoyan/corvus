# pdf-extract

PDF-to-Markdown extractor for Corvus. Converts born-digital PDFs into a
transcription directory that `corvus book add` consumes, along with `extract.json`
and `flags.json`. Corvus invokes it via `uv run` through `execFile`; the main
server starts and runs without Python installed.

## Requirements

- Python 3.12 (`>=3.12,<3.13`) and [uv](https://docs.astral.sh/uv/)
- Locked dependencies in `uv.lock` (pypdfium2, onnxruntime, numpy, Pillow,
  markdown-it-py)
- Layout model: Docling's Heron official ONNX export (Apache-2.0), downloaded on
  first use into `~/.cache/corvus/models/` (or `$XDG_CACHE_HOME/corvus/models/`)
  from huggingface.co, or from the mirror in `HF_ENDPOINT` if set. If the
  download fails, the error names the URL and the path to save the file at by
  hand.

## Usage

Commands are documented at the top of `pdf_extract/cli.py`. The web app uses
`outline` to propose chapters without loading the layout model, and
`extract --chapters <file.json> --progress` to extract a reviewed chapter list
in one pass with progress updates on stderr.

```sh
uv sync
uv run pytest                                                # unit tests (not part of pnpm check)
uv run python -m pdf_extract.donetest <book-or-chapter.md>   # diff against a reference chapter
```
