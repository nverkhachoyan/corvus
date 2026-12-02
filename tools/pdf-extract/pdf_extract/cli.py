"""pdf-extract: a PDF into a transcription folder.

    pdf-extract extract <file.pdf> <out-dir> [--pages a-b] [--chapter NN] [--title T]
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from .extract import Chapter, Extractor, outline_chapters


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog='pdf-extract')
    sub = ap.add_subparsers(dest='command', required=True)
    ex = sub.add_parser('extract', help='write a transcription folder')
    ex.add_argument('pdf', type=Path)
    ex.add_argument('out', type=Path)
    ex.add_argument('--pages', help='PDF pages a-b (1-based) as one chapter')
    ex.add_argument('--chapter', help='the chapter number for --pages, e.g. 06')
    ex.add_argument('--title', help='the chapter title for --pages')
    args = ap.parse_args(argv)

    t0 = time.time()
    extractor = Extractor(args.pdf)
    chapters = outline_chapters(extractor.pdf)
    if args.pages:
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


if __name__ == '__main__':
    sys.exit(main())
