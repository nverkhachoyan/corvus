"""pdf-extract: a PDF into a transcription folder.

    pdf-extract extract <file.pdf> <out-dir> [--pages a-b] [--chapter NN] [--title T]
    pdf-extract extract <file.pdf> <out-dir> --chapters <chapters.json> [--progress]
    pdf-extract outline <file.pdf>
    pdf-extract render <file.pdf> <out-dir> --pages 3,5-9 [--dpi 150]
    pdf-extract agent-check <job-dir> <chapter.md> --page N --new <file.md> [--dpi 150]
    pdf-extract wording-check <file.pdf> <old.md> <new.md> --page N [--dpi 150] [--spacing-free]

A failure the user can act on, such as the layout model failing to download, exits 3 with
{"error": message} as the last line on stderr.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from pathlib import Path

from .extract import Chapter, Extractor, chapter_list, document_meta, outline_chapters
from .layout import ModelDownloadError


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog='pdf-extract')
    sub = ap.add_subparsers(dest='command', required=True)
    ex = sub.add_parser('extract', help='write a transcription folder')
    ex.add_argument('pdf', type=Path)
    ex.add_argument('out', type=Path)
    ex.add_argument('--pages', help='PDF pages a-b (1-based) as one chapter')
    ex.add_argument('--chapter', help='the chapter number for --pages, e.g. 06')
    ex.add_argument('--title', help='the chapter title for --pages')
    ex.add_argument('--chapters', type=Path,
                    help='a JSON list of {number, title, first, last} (1-based PDF pages)')
    ex.add_argument('--progress', action='store_true',
                    help='print {"progress": {phase, done, total}} lines on stderr')
    ol = sub.add_parser('outline', help='page count and proposed chapters, as JSON')
    ol.add_argument('pdf', type=Path)
    rd = sub.add_parser('render', help='page images, page-NNN.png')
    rd.add_argument('pdf', type=Path)
    rd.add_argument('out', type=Path)
    rd.add_argument('--pages', required=True, help='1-based pages: 3,5-9')
    rd.add_argument('--dpi', type=int, default=150)
    ac = sub.add_parser('agent-check', help="the wording check on an agent's page")
    ac.add_argument('job', type=Path)
    ac.add_argument('chapter', help="the chapter's file in the job, chapters/NN-slug.md")
    ac.add_argument('--page', type=int, required=True, help='1-based PDF page')
    ac.add_argument('--new', type=Path, required=True, help="the agent's Markdown for the page")
    ac.add_argument('--dpi', type=int, default=150, help='of the image the agent saw')
    wc = sub.add_parser('wording-check', help='the wording check on one page, old against new')
    wc.add_argument('pdf', type=Path)
    wc.add_argument('old', type=Path, help="the page's Markdown now")
    wc.add_argument('new', type=Path, help='the Markdown proposed for it')
    wc.add_argument('--page', type=int, required=True, help='1-based PDF page')
    wc.add_argument('--dpi', type=int, default=150, help='of the image the agent saw')
    wc.add_argument('--spacing-free', action='store_true', help="the page's code grid was flagged")
    args = ap.parse_args(argv)
    try:
        return run(args)
    except ModelDownloadError as err:
        print(json.dumps({'error': str(err)}), file=sys.stderr)
        return 3


def run(args: argparse.Namespace) -> int:
    if args.command == 'render':
        return render(args.pdf, args.out, args.pages, args.dpi)
    if args.command == 'wording-check':
        return wording_check(args.pdf, args.old, args.new, args.page, args.dpi, args.spacing_free)
    if args.command == 'agent-check':
        return agent_check(args.job, args.chapter, args.page, args.new, args.dpi)
    if args.command == 'outline':
        return outline(args.pdf)

    t0 = time.time()
    if args.chapters and (args.pages or args.chapter or args.title):
        print('--chapters takes no --pages, --chapter or --title', file=sys.stderr)
        return 2
    extractor = Extractor(args.pdf)
    if args.progress:
        extractor.on_progress = _print_progress
    chapters = outline_chapters(extractor.pdf)
    if args.chapters:
        try:
            chapters = chapter_list(json.loads(args.chapters.read_text()), len(extractor.pdf))
        except (ValueError, json.JSONDecodeError) as err:
            print(f'--chapters: {err}', file=sys.stderr)
            return 2
    elif args.pages:
        a, _, b = args.pages.partition('-')
        first, last = int(a) - 1, int(b or a) - 1
        if not 0 <= first <= last < len(extractor.pdf):
            print(f'--pages {args.pages} is outside 1-{len(extractor.pdf)}', file=sys.stderr)
            return 2
        covering = next((c for c in chapters if c.first <= first <= c.last), None)
        chapters = [Chapter(args.chapter or (covering.number if covering else '01'),
                            args.title or (covering.title if covering else ''), first, last)]
    elif args.chapter:
        chapters = [c for c in chapters if c.number == args.chapter]
        if not chapters:
            print(f'No chapter {args.chapter} in the outline', file=sys.stderr)
            return 2
    record = extractor.run(chapters, args.out)
    pages = sum(c.last - c.first + 1 for c in chapters)
    print(json.dumps({'chapters': [{'number': c['number'], 'title': c['title'], 'file': c['file'],
                                    'blocks': len(c['blocks']), 'figures': len(c['figures'])}
                                   for c in record['chapters']],
                      'pages': pages, 'flags': record['flags'], 'seconds': round(time.time() - t0, 1)}))
    return 0


def _print_progress(phase: str, done: int, total: int) -> None:
    print(json.dumps({'progress': {'phase': phase, 'done': done, 'total': total}}),
          file=sys.stderr, flush=True)


def outline(pdf_path: Path) -> int:
    """Prints the page count and the chapters the outline proposes, with 1-based pages. It reads
    no page content, so it doesn't load the layout model."""
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(pdf_path)
    chapters = outline_chapters(pdf)
    title, author = document_meta(pdf)
    print(json.dumps({'pages': len(pdf), 'outline': any(c.title for c in chapters),
                      'title': title, 'author': author,
                      'chapters': [{'number': c.number, 'title': c.title, 'first': c.first + 1,
                                    'last': c.last + 1} for c in chapters]}))
    return 0


def _pages(spec: str) -> list[int]:
    out: list[int] = []
    for part in spec.split(','):
        a, _, b = part.partition('-')
        out.extend(range(int(a), int(b or a) + 1))
    return sorted(set(out))


def render(pdf_path: Path, out: Path, spec: str, dpi: int) -> int:
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(pdf_path)
    out.mkdir(parents=True, exist_ok=True)
    for n in _pages(spec):
        if not 1 <= n <= len(pdf):
            print(f'page {n} is outside 1-{len(pdf)}', file=sys.stderr)
            return 2
        target = out / f'page-{n:03d}.png'
        if not target.exists():
            pdf[n - 1].render(scale=dpi / 72).to_pil().save(target)
    print(json.dumps({'pages': _pages(spec)}))
    return 0


def wording_check(pdf_path: Path, old: Path, new: Path, page: int, dpi: int, spacing_free: bool) -> int:
    """Prints the verdict on one page as JSON, without writing anything."""
    import pypdfium2 as pdfium

    from . import wording
    from .glyphs import page_words

    pdf = pdfium.PdfDocument(pdf_path)
    if not 1 <= page <= len(pdf):
        print(f'no page {page} in {pdf_path.name}', file=sys.stderr)
        return 2
    verdict = wording.check(old.read_text(), new.read_text(), page_words(pdf[page - 1]), 72 / dpi,
                            spacing_free=spacing_free)
    print(json.dumps({'ok': verdict.ok, 'reasons': verdict.reasons, 'changed': verdict.changed,
                      'figures': len(verdict.figures)}))
    return 0


def _uncaptioned_crops(job: Path, page: int) -> list[wording.Crop]:
    """Uncaptioned figure crops on one PDF page, from the extraction record."""
    record = job / 'extract.json'
    if not record.exists():
        return []
    data = json.loads(record.read_text())
    crops: list[wording.Crop] = []
    for chapter in data.get('chapters', []):
        for fig in chapter.get('figures', []):
            if fig.get('page') != page or fig.get('caption'):
                continue
            box = fig.get('bbox')
            file = fig.get('file')
            if isinstance(file, str) and isinstance(box, list) and len(box) == 4:
                crops.append((file, (float(box[0]), float(box[1]), float(box[2]), float(box[3]))))
    return crops


def agent_check(job: Path, chapter: str, page: int, new_path: Path, dpi: int) -> int:
    """Prints the verdict as JSON. When the edit passes, it also crops the figures it boxed into
    the job's assets and gives the page's Markdown with image links in their place."""
    import pypdfium2 as pdfium

    from . import wording
    from .glyphs import page_words

    pdfs = sorted((job / 'pdf').glob('*.pdf'))
    if len(pdfs) != 1:
        print(f'expected one PDF in {job / "pdf"}', file=sys.stderr)
        return 2
    pdf = pdfium.PdfDocument(pdfs[0])
    text = (job / chapter).read_text()
    span = wording.page_markdown(text, page)
    if span is None or not 1 <= page <= len(pdf):
        print(f'no page {page} in {chapter}', file=sys.stderr)
        return 2
    old = text[span[0]:span[1]]
    new = new_path.read_text()
    flags_file = job / 'flags.json'
    flags = json.loads(flags_file.read_text())['flags'] if flags_file.exists() else []
    number = re.match(r'chapters/(\d+)-', chapter)
    grid = any(f['kind'] == 'code' and f['pdf_page'] == page
               and number is not None and f['chapter'] == number.group(1) for f in flags)
    verdict = wording.check(old, new, page_words(pdf[page - 1]), 72 / dpi, spacing_free=grid,
                            crops=_uncaptioned_crops(job, page))
    result = {'ok': verdict.ok, 'reasons': verdict.reasons, 'changed': verdict.changed, 'markdown': None}
    if verdict.ok:
        folder = f'ch{number.group(1) if number else "00"}'
        k = 0

        def crop(m: re.Match[str]) -> str:
            nonlocal k
            k += 1
            box = verdict.figures[k - 1]
            name = f'page-{page:03d}-agent-figure-{k}.png'
            target = job / 'assets' / folder / name
            target.parent.mkdir(parents=True, exist_ok=True)
            p = pdf[page - 1]
            scale = 2.5
            img = p.render(scale=scale).to_pil()
            img.crop(tuple(round(v * scale) for v in box)).save(target)
            return f'![Figure on page {page}](../assets/{folder}/{name})'

        result['markdown'] = wording.FIGURE.sub(crop, new)
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main())
