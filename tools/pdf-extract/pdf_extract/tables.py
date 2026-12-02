"""Tables from glyph positions inside a layout table box.

Columns: where the table draws cell backgrounds or rules, their left and right edges; otherwise
the vertical gutters no glyph of any line crosses. Rows: a printed line starts a new row when its
leading is wider than the leading inside a cell. The first row is the header. Each cell's lines
are set as prose, so emphasis, inline code and line-end hyphens come out as in a paragraph.
"""

from __future__ import annotations

import statistics

from .glyphs import Char, Span
from .text import Fonts, Row, prose

Rect = tuple[float, float, float, float]


def _split(s: Span, cuts: list[float]) -> list[Span]:
    """A span cut where it crosses a column boundary."""
    inside = [c for c in cuts if s.bbox[0] < c < s.bbox[2]]
    if not inside:
        return [s]
    out: list[Span] = []
    groups: list[list[Char]] = [[] for _ in range(len(inside) + 1)]
    for c in s.chars:
        groups[sum(1 for x in inside if (c.x0 + c.x1) / 2 > x)].append(c)
    for g in groups:
        ink = [c for c in g if c.c != ' ']
        if ink:
            out.append(Span(''.join(c.c for c in g), s.font, s.size, s.flags,
                            (min(c.x0 for c in ink), s.bbox[1], max(c.x1 for c in ink), s.bbox[3]),
                            (ink[0].ox, s.origin[1]), g))
    return out


def gutters(rr: list[Row], box: Rect, em: float) -> list[float]:
    """Column boundaries at the middle of each vertical band no glyph covers, at least 0.6 em
    wide, between the first and the last glyph."""
    chars = [c for r in rr for s in r for c in s.chars if c.c != ' ']
    if not chars:
        return []
    lo, hi = min(c.x0 for c in chars), max(c.x1 for c in chars)
    res = 0.5
    cover = [0] * (int((hi - lo) / res) + 2)
    for c in chars:
        for k in range(int((c.x0 - lo) / res), int((c.x1 - lo) / res) + 1):
            cover[k] += 1
    cuts: list[float] = []
    k = 0
    while k < len(cover):
        if cover[k] == 0:
            j = k
            while j < len(cover) and cover[j] == 0:
                j += 1
            if (j - k) * res >= 0.6 * em and k > 0 and j < len(cover):
                cuts.append(lo + (k + j) / 2 * res)
            k = j
        else:
            k += 1
    return cuts


def rect_columns(rects: list[Rect], box: Rect) -> list[float]:
    """Column boundaries from cell rectangles drawn inside the box: x edges that at least two
    rectangles share, inside the box."""
    edges: list[float] = []
    for x0, _, x1, _ in rects:
        edges += [x0, x1]
    edges.sort()
    groups: list[list[float]] = []
    for x in edges:
        if groups and x - groups[-1][-1] <= 2:
            groups[-1].append(x)
        else:
            groups.append([x])
    inner = [statistics.mean(g) for g in groups if len(g) >= 2]
    return [x for x in inner if box[0] + 4 < x < box[2] - 4]


def table_markdown(rr: list[Row], fonts: Fonts, box: Rect | None = None,
                   rects: list[Rect] | None = None) -> str | None:
    lines = [[s for s in r if s.text.strip()] for r in rr]
    lines = [r for r in lines if r]
    if len(lines) < 2:
        return None
    em = statistics.median(s.size for r in lines for s in r)
    bounds = box or (min(s.bbox[0] for r in lines for s in r), 0.0,
                     max(s.bbox[2] for r in lines for s in r), 0.0)
    cuts = rect_columns(rects or [], bounds) or gutters(lines, bounds, em)
    if not cuts:
        return None
    ncol = len(cuts) + 1

    def col_of(s: Span) -> int:
        return sum(1 for x in cuts if (s.bbox[0] + s.bbox[2]) / 2 > x)

    # Rows: a line that follows the one above at the leading inside a cell carries on its row.
    ys = [min(s.origin[1] for s in r) for r in lines]
    gaps = [b - a for a, b in zip(ys, ys[1:])]
    row_gap = sorted(gaps)[int(len(gaps) * 0.75)] if gaps else 0
    table: list[list[list[Row]]] = []
    for k, r in enumerate(lines):
        cells: list[list[Span]] = [[] for _ in range(ncol)]
        for s in r:
            for part in _split(s, cuts):
                cells[col_of(part)].append(part)
        new_row = k == 0 or gaps[k - 1] > row_gap * 0.85
        if new_row:
            table.append([[c] if c else [] for c in cells])
        else:
            for j, c in enumerate(cells):
                if c:
                    table[-1][j].append(c)
    # A column empty in every row but one is a stray piece of a neighbour.
    filled = [sum(1 for row in table if row[j]) for j in range(ncol)]
    if len(table) < 2 or sum(1 for f in filled if f > 1) < 2:
        return None
    out = []
    for k, row in enumerate(table):
        texts = [prose(cell, fonts).replace('|', '\\|') if cell else '' for cell in row]
        out.append('|' + '|'.join(texts) + '|')
        if k == 0:
            out.append('|' + '|'.join('---' for _ in range(ncol)) + '|')
    return '\n'.join(out)
