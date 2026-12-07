"""Milestone 12's done-test diff: a chapter extracted from a PDF against the accepted copy.

usage: python -m pdf_extract.donetest <candidate> [--reference <md>] [--flags flags.json]
                                      [--chapter 06] [--json out.json]

<candidate> is a chapter's Markdown or a book folder (its `original/NN-*.md` is used, which is the
reading copy with the block markers out). The reference defaults to `sysprog-book`'s chapter 6.
Both sides lose what isn't the book's text before they are compared: block markers, anchors, page
comments, the front matter (title, source note, Contents) and the accepted copy's editorial lines.

It scores each bar of the done test and lists every other difference, with whether a flag covers
it. Exits 0 when every bar passes.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

from . import mdscore

REPO = Path(__file__).resolve().parents[3]
DEFAULT_REFERENCE = REPO / 'data/books/sysprog-book/original/06-overview-of-filesystems-and-files.md'

PAGE = re.compile(r'^<!-- source: .*?chapter-pdf-page: (\d+) .*?-->$', re.M)
MARKER = re.compile(r'^<!-- b:[0-9a-f]+ -->\n', re.M)
#: Lines the accepted copy's pipeline added, which a generic extractor doesn't write.
EDITORIAL = [
    re.compile(r'^<a id="[^"]*"></a>\s*$', re.M),
    re.compile(r'^\*.{0,200}?continued from printed page \d+.*\*\s*$', re.M),
    re.compile(r'^_.{0,200}?continued from printed page \d+.*_\s*$', re.M),
    re.compile(r'^\*Source margin callouts in this block:.*\*\s*$', re.M),
    re.compile(r'^\*This source page is blank\.\*\s*$', re.M),
]
#: A callout line the extractor writes after a code block: markers only, e.g. `① ② ③`.
CALLOUTS = re.compile(r'^\s*(?:[①-⑳❶-❿]\s*)+$', re.M)


#: The accepted copy's margin labels are the book's text; only the wrapper is editorial.
LABEL = re.compile(r'^\*Source margin label: (.*?)\.?\*\s*$', re.M)
#: The PDF prints callouts as dingbats (❶); the accepted copy wrote circled digits (①).
DINGBATS = str.maketrans({chr(0x2776 + k): chr(0x2460 + k) for k in range(10)})


def chapter_text(path: Path, chapter: str) -> str:
    if path.is_dir():
        found = sorted((path / 'original').glob(f'{chapter}-*.md'))
        if len(found) != 1:
            raise SystemExit(f'expected one original/{chapter}-*.md in {path}, found {len(found)}')
        path = found[0]
    return MARKER.sub('', path.read_text())


def pages_of(text: str) -> dict[int, str]:
    parts = PAGE.split(text)
    out: dict[int, str] = {}
    for n, body in zip(parts[1::2], parts[2::2]):
        body = LABEL.sub(lambda m: m.group(1), body)
        for rx in EDITORIAL:
            body = rx.sub('', body)
        out[int(n)] = CALLOUTS.sub('', body.translate(DINGBATS))
    return out


def sections_of(text: str) -> list[dict]:
    """The chapter's sections as Corvus splits them (books/split.ts), by running it."""
    script = (
        "import {splitChapter} from " + json.dumps(str(REPO / 'apps/server/src/books/split.ts')) + "\n"
        "let t='';process.stdin.on('data',d=>t+=d).on('end',()=>{\n"
        "const s=splitChapter('ch',t)\n"
        "process.stdout.write(JSON.stringify(s.sections.map(p=>({slug:p.slug,"
        "title:(p.heading?.title??'').trim(),pages:p.pages,anchors:p.anchors}))))})"
    )
    out = subprocess.run(['node', '--input-type=module', '-e', script], input=text,
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@dataclass
class Flag:
    page: int
    kind: str
    block: str


#: Differences checked against the PDF, where the accepted copy is wrong: (chapter, page,
#: kind) → why. They count as covered.
EXPLAINED = {
    ('06', 46, 'words'): 'the PDF wraps print_statx at the underscore; the accepted copy put a '
                         'space there',
}


def load_flags(path: Path | None) -> list[Flag]:
    if not path:
        return []
    data = json.loads(path.read_text())
    return [Flag(int(f['page']), str(f['kind']), str(f.get('block', ''))) for f in data['flags']]


def _lines(s: str) -> set[str]:
    return {re.sub(r'\s+', '', x) for x in s.split('\n') if x.strip()}


@dataclass
class Report:
    bars: dict[str, dict] = field(default_factory=dict)
    differences: list[dict] = field(default_factory=list)

    def bar(self, name: str, ok: bool, detail: str) -> None:
        self.bars[name] = {'pass': ok, 'detail': detail}

    chapter: str = '06'

    def diff(self, kind: str, page: int | None, detail: str, covered: bool) -> None:
        why = EXPLAINED.get((self.chapter, page, kind)) if page is not None else None
        if why:
            detail += f' (explained: {why})'
        self.differences.append({'kind': kind, 'page': page, 'detail': detail,
                                 'flagged': covered or bool(why)})


def page_of_block(pages: dict[int, mdscore.Analysis], attr: str, value: str) -> int | None:
    for n in sorted(pages):
        if value in getattr(pages[n], attr):
            return n
    return None


def run(candidate_md: str, reference_md: str, flags: list[Flag], chapter: str = '06') -> Report:
    rep = Report()
    rep.chapter = chapter
    flag_pages = Counter(f.page for f in flags)

    def flagged(page: int | None) -> bool:
        return page is not None and flag_pages[page] > 0

    # Sections: slugs, titles, printed pages and anchors.
    rs, cs = sections_of(reference_md), sections_of(candidate_md)
    same = rs == cs
    detail = f'{len(cs)} of {len(rs)} sections'
    if not same:
        for k in range(max(len(rs), len(cs))):
            a = rs[k] if k < len(rs) else None
            b = cs[k] if k < len(cs) else None
            if a != b:
                what = []
                for key in ('slug', 'title', 'pages'):
                    if (a or {}).get(key) != (b or {}).get(key):
                        what.append(f'{key} {(a or {}).get(key)!r} → {(b or {}).get(key)!r}')
                if a and b and a['anchors'] != b['anchors']:
                    missing = [x for x in a['anchors'] if x not in b['anchors']]
                    extra = [x for x in b['anchors'] if x not in a['anchors']]
                    what.append(f'anchors missing {missing} extra {extra}')
                rep.diff('section', None, f'section {k + 1}: ' + '; '.join(what), False)
    rep.bar('sections', same, detail)

    rp, cp = pages_of(reference_md), pages_of(candidate_md)
    ra = {n: mdscore.analyse(t) for n, t in rp.items()}
    ca = {n: mdscore.analyse(t) for n, t in cp.items()}
    ref_all = mdscore.analyse('\n\n'.join(rp[n] for n in sorted(rp)))
    cand_all = mdscore.analyse('\n\n'.join(cp[n] for n in sorted(cp)))

    # Headings: every reference heading found, at its level; no extra headings.
    def heads(pages: dict[int, mdscore.Analysis]) -> list[tuple[int, int, str]]:
        return [(n, lvl, mdscore.norm_heading(t)) for n in sorted(pages)
                for lvl, t in pages[n].headings if lvl >= 2 and mdscore.norm_heading(t)]
    rh, ch = heads(ra), heads(ca)
    used: set[int] = set()
    right = 0
    for n, lvl, title in rh:
        j = next((j for j, c in enumerate(ch) if j not in used and c[2] == title), None)
        if j is None:
            rep.diff('heading', n, f'missing: {"#" * lvl} {title}', flagged(n))
            continue
        used.add(j)
        if ch[j][1] == lvl:
            right += 1
        else:
            rep.diff('heading', n, f'level {lvl} → {ch[j][1]}: {title}', flagged(n))
    for j, (n, lvl, title) in enumerate(ch):
        if j not in used:
            rep.diff('heading', n, f'extra: {"#" * lvl} {title}', flagged(n))
    rep.bar('headings', right == len(rh) and len(used) == len(ch),
            f'{right} of {len(rh)} at the right level, {len(ch) - len(used)} extra')

    # Tables: same shape, no false tables.
    shaped = 0
    matched: set[int] = set()
    for n in sorted(ra):
        for t in ra[n].tables:
            f1, shape, at = mdscore.table_match(t, cand_all.tables)
            if at >= 0:
                matched.add(at)
            shaped += shape
            if not shape:
                rep.diff('table', n, f'{len(t)}x{len(t[0]) if t else 0} table: cell F1 {f1:.2f}, '
                         'shape differs', flagged(n))
    false_tables = 0
    for n in sorted(ca):
        for t in ca[n].tables:
            k = next(k for k, x in enumerate(cand_all.tables) if x is t or x == t)
            if k not in matched:
                false_tables += 1
                rep.diff('table', n, f'false table {len(t)}x{len(t[0]) if t else 0}', flagged(n))
    rep.bar('tables', shaped == len(ref_all.tables) and false_tables == 0,
            f'{shaped} of {len(ref_all.tables)} same shape, {false_tables} false')

    # Code: exact blocks, and every inexact one flagged.
    cand_blocks = [mdscore.norm_code(b) for b in cand_all.code]
    exact = 0
    unflagged = 0
    for n in sorted(ra):
        for b in ra[n].code:
            rb = mdscore.norm_code(b)
            if any(rb in cb for cb in cand_blocks):
                exact += 1
                continue
            lines = _lines(rb)
            cover = any((f.page in (n, n + 1) and f.kind.startswith('code'))
                        or (f.page in (n - 1, n, n + 1) and lines & _lines(f.block))
                        for f in flags)
            unflagged += not cover
            first = rb.split('\n', 1)[0][:60]
            rep.diff('code', n, f'inexact code block starting {first!r}', cover)
    total = len(ref_all.code)
    rep.bar('code', exact >= total - 4 and unflagged == 0,
            f'{exact} of {total} exact, {unflagged} inexact without a flag')

    # Words, over the chapter, and where they differ, by page.
    recall, precision = mdscore.bag_scores(mdscore.all_words(ref_all), mdscore.all_words(cand_all))
    rep.bar('words', recall >= 0.999 and precision >= 0.995,
            f'recall {recall:.4f}, precision {precision:.4f}')
    for n in sorted(set(ra) | set(ca)):
        r = Counter(mdscore.all_words(ra[n])) if n in ra else Counter()
        c = Counter(mdscore.all_words(ca[n])) if n in ca else Counter()
        missing, extra = r - c, c - r
        if missing or extra:
            rep.diff('words', n, f'missing {sorted(missing.elements())[:12]} '
                     f'extra {sorted(extra.elements())[:12]}', flagged(n))

    # Figures on the right pages.
    on_page = 0
    for n in sorted(ra):
        want = ra[n].images
        have = ca[n].images if n in ca else 0
        on_page += min(want, have)
        if want != have:
            rep.diff('figure', n, f'{want} figure(s) in the reference, {have} here', flagged(n))
    rep.bar('figures', on_page == ref_all.images and cand_all.images == ref_all.images,
            f'{on_page} of {ref_all.images} on the right page, {cand_all.images} in all')

    rep.bar('flagged', all(d['flagged'] for d in rep.differences if d['kind'] != 'section'),
            f"{sum(not d['flagged'] for d in rep.differences)} differences without a flag")
    return rep


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('candidate', type=Path)
    ap.add_argument('--reference', type=Path, default=DEFAULT_REFERENCE)
    ap.add_argument('--flags', type=Path)
    ap.add_argument('--chapter', default='06')
    ap.add_argument('--json', type=Path)
    ap.add_argument('--all', action='store_true', help='list flagged differences too')
    args = ap.parse_args(argv)
    flags_path = args.flags
    if flags_path is None and args.candidate.is_dir() and (args.candidate / 'flags.json').exists():
        flags_path = args.candidate / 'flags.json'
    rep = run(chapter_text(args.candidate, args.chapter),
              chapter_text(args.reference, args.chapter), load_flags(flags_path), args.chapter)
    for name, b in rep.bars.items():
        print(f"{'PASS' if b['pass'] else 'FAIL'}  {name:9} {b['detail']}")
    shown = [d for d in rep.differences if args.all or not d['flagged']]
    if shown:
        print(f'\n{len(shown)} differences{"" if args.all else " without a flag"}:')
        for d in shown:
            mark = 'flagged ' if d['flagged'] else ''
            print(f"  p{d['page'] if d['page'] is not None else '-':<3} {d['kind']:8} {mark}{d['detail']}")
    if args.json:
        args.json.write_text(json.dumps({'bars': rep.bars, 'differences': rep.differences},
                                        indent=1, ensure_ascii=False))
    return 0 if all(b['pass'] for b in rep.bars.values()) else 1


if __name__ == '__main__':
    sys.exit(main())
