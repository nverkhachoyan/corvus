"""Checks that need no accepted copy (ADR-0016). Each failure is a flag on a block: its page,
what was checked and what didn't hold. They run on the extractor's own record of every glyph,
where it went, and what it left out and why.
"""

from __future__ import annotations

import gzip
import re
import statistics
import textwrap
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

from . import mdscore
from .glyphs import Span
from .text import Fonts, Row, is_callout, rows

#: Characters compared when accounting for glyphs: no spaces, and no hyphens, which line-end
#: hyphenation adds and removes.
_SKIP = re.compile(r'[\s\-­]')


#: Prefixes English sets with a hyphen as often as without (non-overlapping, re-enter).
_PREFIXES = {'anti', 'co', 'cross', 'inter', 'multi', 'non', 'post', 'pre', 're', 'self', 'semi',
             'sub', 'super', 'well'}


@dataclass
class Flag:
    kind: str
    page: int
    reason: str
    #: The block's Markdown, as written into the chapter; empty for a page-level flag.
    block: str = ''
    detail: dict = field(default_factory=dict)


def chars(text: str) -> Counter[str]:
    return Counter(_SKIP.sub('', text))


def rendered(md: str) -> str:
    """What a reader sees of some Markdown: its text without markup."""
    return ' '.join(mdscore.analyse(md).seq)


def _show(c: Counter[str]) -> str:
    return ''.join(sorted(c.elements()))[:40]


def accounting(spans: list[Span], md: str) -> tuple[Counter[str], Counter[str]]:
    """Glyphs of a block's spans against the characters its Markdown shows: (missing, extra)."""
    want = chars(''.join(s.text for s in spans))
    have = chars(rendered(md))
    # A list item's marker is markup in the Markdown.
    if m := re.match(r'(\d+)\.\s', md):
        have += chars(m.group(1) + '.')
    elif md.startswith('- '):
        for b in '•●▪◦‣∙·':
            del want[b]
    return want - have, have - want


def grid_code(rr: list[Row], fonts: Fonts, pitch: Pitch) -> list[str]:
    """A second reading of a code block's lines: every code glyph in the column its x gives on
    one grid for the whole PDF (the code font's median advance), from the leftmost glyph. The
    extractor's own reading measures each line in its own advance instead."""
    glyphs = [(c.ox, c.c) for r in rr for s in r if s.font in fonts.mono and not is_callout(s)
              for c in s.chars if c.c != ' ']
    if not glyphs:
        return []
    left = min(x for x, _ in glyphs)
    step = block_pitch(rr, fonts, pitch)
    out = []
    for r in rr:
        line = ''
        for x, c in sorted((c.ox, c.c) for s in r if s.font in fonts.mono and not is_callout(s)
                           for c in s.chars if c.c != ' '):
            col = max(0, round((x - left) / step))
            line += ' ' * max(0, col - len(line)) + c
        if line:
            out.append(line.rstrip())
    return out


def code_lines(md: str) -> list[str]:
    a = mdscore.analyse(md)
    if not a.code:
        return []
    return [line for line in textwrap.dedent(a.code[0].rstrip('\n')).split('\n') if line.strip()]


def check_code(rr: list[Row], md: str, fonts: Fonts, pitch: Pitch, pdf_text: str) -> str | None:
    """The block against a second extraction: PDFium's own text of the box for the characters
    and their order, and the grid reading for the spaces."""
    lines = code_lines(md)
    if not lines:
        return None
    mine = re.sub(r'\s', '', ''.join(lines))
    theirs = re.sub(r'\s', '', ''.join(ch for ch in pdf_text if not ('①' <= ch <= '➓')))
    if mine != theirs and mine not in theirs:
        return 'the code differs from PDFium\'s own text of the box'
    second = textwrap.dedent('\n'.join(grid_code(rr, fonts, pitch))).split('\n')
    first = textwrap.dedent('\n'.join(lines)).split('\n')
    for k, (a, b) in enumerate(zip(first, second), 1):
        if a != b:
            return f'line {k}: the spacing differs from a second reading on one grid'
    if len(first) != len(second):
        return 'a second reading finds a different number of lines'
    return None


def mono_outside_code(spans: list[Span], md: str, fonts: Fonts) -> int:
    """How many code-font characters of a block don't show as code."""
    want = sum(len(_SKIP.sub('', s.text)) for s in spans if s.font in fonts.mono and not is_callout(s))
    a = mdscore.analyse(md)
    have = sum(len(_SKIP.sub('', c)) for c in a.code + a.inline_code)
    return max(0, want - have)


def table_shape(md: str) -> str | None:
    """A table whose rows are mostly empty cells, or with a column empty in all but one row,
    probably has spanned or misread cells."""
    for t in mdscore.analyse(md).tables:
        body = t[1:] if len(t) > 1 else t
        ncol = max(len(r) for r in t)
        for j in range(ncol):
            filled = sum(1 for r in body if j < len(r) and r[j].strip())
            if len(body) > 2 and filled <= 1:
                return f'column {j + 1} is empty in all but {filled} row(s)'
        half = sum(1 for r in body if sum(1 for c in r if not c.strip()) > len(r) / 2)
        if half > len(body) / 3:
            return f'{half} of {len(body)} rows are more than half empty'
    return None


_WORDS: set[str] | None = None

#: Labels a shaded box sets in capitals, including a spaced-out `N O T E`.
_CALLOUT_LABELS = {'note', 'tip', 'warning', 'caution', 'important', 'danger'}


def english_word(word: str) -> bool:
    """Whether `word` is in the bundled English wordlist. A tie-breaker for line-end hyphens
    the PDF itself never prints either joined or hyphenated."""
    global _WORDS
    if _WORDS is None:
        blob = Path(__file__).with_name('en_words.txt.gz').read_bytes()
        _WORDS = set(gzip.decompress(blob).decode().splitlines())
    return word.lower() in _WORDS


def dictionary_join(left: str, right: str) -> bool:
    """The line-end hyphen is ordinary hyphenation: `left` + `right` is an English word and
    the hyphenated form is not (`read-only` and `kernel-level` stay flagged, since neither
    joined form is a word)."""
    joined = (left + right).lower()
    pair = f'{left}-{right}'.lower()
    return english_word(joined) and not english_word(pair)


def unsure_hyphens(joins: list[tuple[str, str, bool]], fonts: Fonts) -> list[str]:
    """Line-end hyphens decided without evidence: the PDF prints neither the joined nor the
    hyphenated form, and the part before the hyphen is a prefix (the PDF hyphenates it within a
    line, or it is a common one, or an acronym) or the part after it is a word of its own
    elsewhere, so the hyphen may belong to a compound (non-overlapping, POSIX-compliant).
    A joined form the dictionary knows, and the hyphenated form doesn't, is not a flag."""
    out = []
    for left, right, kept in joins:
        pair = f'{left}-{right}'.lower()
        joined = (left + right).lower()
        if pair in fonts.hyphenated or joined in fonts.joined or dictionary_join(left, right):
            continue
        prefix = left.lower() in _PREFIXES or any(h.startswith(left.lower() + '-') for h in fonts.hyphenated)
        acronym = len(left) > 1 and left.isupper()
        if prefix or acronym or (len(right) >= 2 and right.lower() in fonts.joined):
            out.append(pair if kept else joined)
    return out


def columns(rr: list[Row]) -> int:
    """How many lines of a paragraph have a gap of more than two ems between spans: text set in
    columns (a table with no table box) reads as a jumble when run together."""
    n = 0
    for r in rr:
        ink = [x for x in r if x.text.strip()]
        if any(b.bbox[0] - a.bbox[2] > 2 * a.size for a, b in zip(ink, ink[1:])):
            n += 1
    return n


def display_code(rr: list[Row], fonts: Fonts) -> bool:
    """A paragraph of one line that starts in the code font and is mostly code font, with some
    other text in it (a placeholder in italics): a code block or a sentence with inline code?"""
    if len(rr) != 1:
        return False
    ink = [x for x in rr[0] if x.text.strip()]
    if not ink or ink[0].font not in fonts.mono:
        return False
    mono = sum(len(_SKIP.sub('', x.text)) for x in ink if x.font in fonts.mono)
    total = sum(len(_SKIP.sub('', x.text)) for x in ink)
    return mono < total and mono >= 0.5 * total


def label_heading(title: str) -> bool:
    """A one-word heading in capitals (NOTE, WARNING) is more likely a box's label."""
    return bool(re.fullmatch(r'[A-Z]{3,}', title.strip()))


def sidebar_title(text: str) -> bool:
    """A short line a shaded box uses as its label: `NOTE`, a spaced-out `N O T E`, or an
    all-caps title such as `THE SCANF() FUNCTION`."""
    raw_title = re.sub(r'\s+', ' ', text).strip()
    collapsed = re.sub(r'[^A-Za-z]', '', raw_title).lower()
    if collapsed in _CALLOUT_LABELS and (raw_title.isupper() or ' ' in raw_title):
        return True
    letters = re.sub(r'[^A-Za-z]', '', raw_title)
    if not letters.isupper() or not (8 <= len(letters) <= 40) or len(raw_title) > 60:
        return False
    if raw_title.endswith('.'):
        return False
    return raw_title.startswith('THE ') or ' ' in raw_title


def heading_skips(levels: list[tuple[int, str]]) -> list[tuple[int, str]]:
    """Headings more than one level below the heading before them."""
    out = []
    prev = 1
    for lvl, title in levels:
        if lvl > prev + 1:
            out.append((lvl, title))
        prev = lvl
    return out


Pitch = dict[tuple[str, float], float]


def pitch_of(pages: list[list[Span]], fonts: Fonts) -> Pitch:
    """The code fonts' advance across the PDF, per font and size."""
    adv: dict[tuple[str, float], list[float]] = {}
    for spans in pages:
        for s in spans:
            if s.font in fonts.mono:
                adv.setdefault((s.font, round(s.size, 1)), []).extend(
                    b.ox - a.ox for a, b in zip(s.chars, s.chars[1:])
                    if a.c != ' ' and b.c != ' ' and b.ox > a.ox)
    return {k: statistics.median(v) for k, v in adv.items() if v}


def block_pitch(rr: list[Row], fonts: Fonts, pitch: Pitch) -> float:
    styles = Counter((s.font, round(s.size, 1)) for r in rr for s in r if s.font in fonts.mono
                     for c in s.chars if c.c != ' ')
    for st, _ in styles.most_common():
        if st in pitch:
            return pitch[st]
    return statistics.median(pitch.values()) if pitch else 4.25


__all__ = ['Flag', 'Pitch', 'accounting', 'block_pitch', 'check_code', 'chars', 'columns', 'dictionary_join',
           'grid_code', 'heading_skips', 'display_code', 'english_word', 'label_heading',
           'mono_outside_code', 'pitch_of', 'rendered', 'rows', 'sidebar_title', 'table_shape',
           'unsure_hyphens']
