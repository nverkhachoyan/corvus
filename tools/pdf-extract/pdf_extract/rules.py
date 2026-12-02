"""Rules worked out from each PDF, never written for one book (ADR-0016). Each comes from a
measurement of the PDF itself: which font is the code font, how heading styles rank, where body
text starts, which hyphens are part of words, and how PDF pages map to printed pages.
"""

from __future__ import annotations

import collections
import re
from dataclasses import dataclass

from .glyphs import BOLD, ITALIC, Span

Style = tuple[str, float]


def mono_fonts(pages: list[list[Span]]) -> set[str]:
    """Fonts whose glyph advances, divided by size, are (almost) all one width: at least 50
    pairs of neighbouring glyphs and more than 90% of them the same."""
    adv: dict[str, collections.Counter[float]] = collections.defaultdict(collections.Counter)
    for spans in pages:
        for s in spans:
            prev = None
            for c in s.chars:
                if c.c == ' ' or not s.size:
                    prev = None
                    continue
                if prev is not None:
                    w = round((c.ox - prev.ox) / s.size, 2)
                    if w > 0:
                        adv[s.font][w] += 1
                prev = c
    return {f for f, c in adv.items()
            if sum(c.values()) >= 50 and c.most_common(1)[0][1] / sum(c.values()) > 0.9}


def style_of(spans: list[Span]) -> Style | None:
    """The style most of the text is set in: font and size."""
    c: collections.Counter[Style] = collections.Counter()
    for s in spans:
        if s.text.strip():
            c[(s.font, round(s.size, 1))] += len(s.text)
    return c.most_common(1)[0][0] if c else None


def _weight(font: str, flags: int) -> int:
    if re.search('Black|Heavy', font):
        return 2
    return 1 if flags & BOLD or re.search('Bold|Demi|Semi', font) else 0


def heading_levels(styles: dict[Style, int]) -> dict[Style, int]:
    """Heading styles ranked by size, then weight, then upright over italic, from `##` down.
    Styles that tie share a level: one style is always one level. `styles` maps each style to
    its span flags."""
    def key(st: Style) -> tuple[float, int, int]:
        flags = styles[st]
        return (-st[1], -_weight(st[0], flags), 1 if flags & ITALIC else 0)
    ranks = sorted({key(st) for st in styles})
    return {st: min(6, 2 + ranks.index(key(st))) for st in styles}


def body_font(pages: list[list[Span]], mono: set[str]) -> str:
    fonts: collections.Counter[str] = collections.Counter()
    for spans in pages:
        for s in spans:
            fonts[s.font] += len(s.text.strip())
    return next((f for f, _ in fonts.most_common() if f not in mono), '')


def body_lefts(lines: list[tuple[int, str, float]], body: str) -> dict[int, float]:
    """The body text's left edge on even and odd pages: the most common left x of lines set in
    the body font. `lines` holds (page number, first span's font, its left x)."""
    out = {}
    for parity in (0, 1):
        c = collections.Counter(round(x, 1) for n, f, x in lines if n % 2 == parity and f == body)
        if not c:
            c = collections.Counter(round(x, 1) for n, f, x in lines if f == body)
        out[parity] = c.most_common(1)[0][0] if c else 72.0
    return out


def hyphen_vocab(texts: list[str]) -> tuple[set[str], set[str]]:
    """Hyphenated words seen within a line, and words seen whole, across the PDF."""
    hy: set[str] = set()
    joined: set[str] = set()
    for text in texts:
        broken = False
        for line in text.split('\n'):
            for m in re.finditer(r'\b([A-Za-z]+)-([A-Za-z]+)\b', line):
                hy.add((m.group(1) + '-' + m.group(2)).lower())
            words = re.findall(r'[A-Za-z]+', line)
            # The halves of a word broken at a line end aren't words.
            if broken and words:
                words = words[1:]
            broken = bool(re.search(r'[A-Za-z]-$', line.rstrip()))
            if broken and words:
                words = words[:-1]
            for w in words:
                joined.add(w.lower())
    return hy, joined


def keeps_hyphen(left: str, right: str, hyphenated: set[str], joined: set[str]) -> bool:
    """At a line end, `left-` + `right`: keep the hyphen when the PDF hyphenates that pair
    within a line and never prints it joined."""
    pair = (left + '-' + right).lower()
    return pair in hyphenated and pair.replace('-', '') not in joined


@dataclass
class PageNumber:
    #: The printed page, or None for a blank page.
    printed: int | None
    visible: bool
    blank: bool
    basis: str


def printed_pages(labels: list[str | None], footers: list[int | None],
                  blanks: list[bool]) -> list[PageNumber]:
    """Printed page numbers: from `/PageLabels` when every page has a numeric label, else from
    the numbers printed in headers and footers, fitted to the PDF's pages (the most common
    offset), with unnumbered pages and blanks inferred from it."""
    n = len(blanks)
    if labels and all(lab is not None and lab.isdigit() for lab in labels):
        return [PageNumber(int(lab), True, b, 'page label')  # type: ignore[arg-type]
                for lab, b in zip(labels, blanks)]
    offsets = collections.Counter(f - i for i, f in enumerate(footers) if f is not None)
    start = offsets.most_common(1)[0][0] if offsets else 1
    out = []
    for i in range(n):
        f = footers[i]
        if f is not None and f - i == start:
            out.append(PageNumber(f, True, blanks[i], 'printed number'))
        elif f is not None:
            # A printed number off the sequence: a missing or extra page, or a misread footer.
            out.append(PageNumber(start + i, False, blanks[i], f'conflict: prints {f}'))
        elif blanks[i]:
            out.append(PageNumber(None, False, True, 'blank page'))
        else:
            out.append(PageNumber(start + i, False, False, 'inferred from the sequence'))
    return out
