"""Glyphs from PDFium (pypdfium2): each character with its font, size, box and origin, grouped
into spans. Coordinates are PDF points with the origin at the top left, y growing down, as the
layout model's boxes are.
"""

from __future__ import annotations

import ctypes
import math
import re
from dataclasses import dataclass, field

import pypdfium2 as pdfium
import pypdfium2.raw as raw

#: PDF font descriptor flag for italic.
_PDF_ITALIC = 64
_ITALIC_NAME = re.compile(r'(Ital|Ita$|It$|It[A-Z-]|Obli|Slant)')
_BOLD_NAME = re.compile(r'Bold|Heavy|Black|Demi|Semi[bB]')
LIGATURES = {'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬀ': 'ff', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st'}

#: Span flags, as the rules read them.
SUP = 1
ITALIC = 2
BOLD = 16


@dataclass
class Char:
    c: str
    x0: float
    y0: float
    x1: float
    y1: float
    #: The glyph's origin: x on the baseline, and the baseline's y.
    ox: float
    oy: float


@dataclass
class Span:
    text: str
    font: str
    size: float
    flags: int
    bbox: tuple[float, float, float, float]
    origin: tuple[float, float]
    chars: list[Char] = field(default_factory=list)

    @property
    def x0(self) -> float:
        return self.bbox[0]


def clean_font(name: str) -> str:
    """`LDHGYT+Futura-Bold` → `Futura-Bold`: the subset prefix isn't part of the font."""
    return re.sub(r'^[A-Z]{6}\+', '', name)


def clean(s: str) -> str:
    for a, b in LIGATURES.items():
        s = s.replace(a, b)
    return s.replace('­', '').replace('￾', '')


def effective_size(reported: float, box_height: float, scale: float | None) -> float:
    """The size a glyph was drawn at. `FPDFText_GetFontSize` is the text-space size, and some
    PDFs leave it at 1 pt while a text matrix scales the glyph up to a heading. `scale` is that
    matrix's length; `box_height` is the glyph's rendered box, used when the matrix is missing."""
    scaled = reported * scale if scale and scale > 0 else None
    if reported <= 2.0 and scaled is not None and scaled >= 2.0:
        return round(scaled, 2)
    if box_height >= 2.0 and reported > 0 and box_height > reported * 1.8:
        if scaled is not None and scaled >= 2.0 and 0.35 * scaled <= box_height <= 1.25 * scaled:
            return round(scaled, 2)
        return round(box_height / 0.7, 2)
    return reported


def _matrix_scale(tp: object, index: int) -> float | None:
    matrix = raw.FS_MATRIX()
    if not raw.FPDFText_GetMatrix(tp, index, ctypes.byref(matrix)):
        return None
    scale = max(math.hypot(matrix.a, matrix.b), math.hypot(matrix.c, matrix.d))
    return scale if scale > 1e-3 else None


def page_chars(page: pdfium.PdfPage) -> list[tuple[Char, str, float, int]]:
    """Every character of a page in content order, with its font, size and style flags.
    Spaces PDFium generates between words are kept (their font is the previous glyph's)."""
    height = page.get_height()
    tp = page.get_textpage()
    n = tp.count_chars()
    buf = ctypes.create_string_buffer(256)
    pflags = ctypes.c_int()
    l, r, b, t = (ctypes.c_double() for _ in range(4))
    x, y = ctypes.c_double(), ctypes.c_double()
    out: list[tuple[Char, str, float, int]] = []
    last_font, last_size, last_style = '', 0.0, 0
    for i in range(n):
        code = raw.FPDFText_GetUnicode(tp, i)
        ch = chr(code) if code else ''
        if raw.FPDFText_IsHyphen(tp, i) == 1:
            # PDFium marks a line-end hyphen as U+0002; it is a printed hyphen.
            ch = '-'
        if ch in ('\r', '\n', '') or ch == '￾':
            continue
        generated = raw.FPDFText_IsGenerated(tp, i) == 1
        raw.FPDFText_GetCharOrigin(tp, i, ctypes.byref(x), ctypes.byref(y))
        if generated:
            if ch.isspace() and out:
                out.append((Char(' ', x.value, height - y.value, x.value, height - y.value,
                                 x.value, height - y.value), last_font, last_size, last_style))
            continue
        raw.FPDFText_GetCharBox(tp, i, ctypes.byref(l), ctypes.byref(r), ctypes.byref(b),
                                ctypes.byref(t))
        raw.FPDFText_GetFontInfo(tp, i, buf, 256, ctypes.byref(pflags))
        font = clean_font(buf.value.decode('utf-8', 'replace'))
        reported = raw.FPDFText_GetFontSize(tp, i)
        box_h = (t.value - b.value) if ch.strip() else 0.0
        size = effective_size(reported, box_h, _matrix_scale(tp, i))
        weight = raw.FPDFText_GetFontWeight(tp, i)
        style = 0
        if pflags.value & _PDF_ITALIC or _ITALIC_NAME.search(font):
            style |= ITALIC
        if weight >= 600 or _BOLD_NAME.search(font):
            style |= BOLD
        oy = height - y.value
        if ch.isspace():
            out.append((Char(' ', x.value, oy, x.value, oy, x.value, oy), font, size, style))
        else:
            out.append((Char(ch, l.value, height - t.value, r.value, height - b.value,
                             x.value, oy), font, size, style))
        last_font, last_size, last_style = font, size, style
    return out


def page_spans(page: pdfium.PdfPage) -> list[Span]:
    """Characters joined into spans: runs in content order of one font, size and baseline,
    without a jump backwards or a gap wider than three ems."""
    spans: list[Span] = []
    cur: list[Char] = []
    key: tuple[str, float, int] | None = None

    def flush() -> None:
        nonlocal cur
        ink = [c for c in cur if c.c != ' ']
        if ink and key is not None:
            # A trailing space stays: it says a word ends here, whatever the gap.
            text = re.sub(' +$', ' ', clean(''.join(c.c for c in cur)))
            spans.append(Span(
                text=text, font=key[0], size=key[1], flags=key[2],
                bbox=(min(c.x0 for c in ink), min(c.y0 for c in ink),
                      max(c.x1 for c in ink), max(c.y1 for c in ink)),
                origin=(ink[0].ox, ink[0].oy), chars=list(cur)))
        cur = []

    for ch, font, size, style in page_chars(page):
        k = (font, round(size, 2), style)
        if cur:
            prev = cur[-1]
            same_line = abs(ch.oy - prev.oy) < 0.5
            backwards = ch.ox < prev.ox - 0.5
            gap = ch.x0 - prev.x1
            if ch.c == ' ':
                if same_line:
                    cur.append(ch)
                continue
            if k != key or not same_line or backwards or gap > 3 * size:
                flush()
        elif ch.c == ' ':
            continue
        key = k
        cur.append(ch)
    flush()
    _mark_superscripts(spans)
    return spans


def _mark_superscripts(spans: list[Span]) -> None:
    """A span set smaller than a neighbour on its line and raised above that neighbour's baseline
    is a superscript."""
    for s in spans:
        for o in spans:
            if o is s or o.size < s.size * 1.2:
                continue
            if o.bbox[1] - 1 <= s.bbox[3] <= o.bbox[3] + 1 and s.origin[1] < o.origin[1] - 0.15 * o.size \
                    and (abs(s.bbox[0] - o.bbox[2]) < o.size or abs(o.bbox[0] - s.bbox[2]) < o.size):
                s.flags |= SUP
                break


def page_words(page: pdfium.PdfPage) -> list[tuple[float, float, float, float, str]]:
    """The page's words as (x0, y0, x1, y1, text), split at spaces, in content order."""
    words: list[tuple[float, float, float, float, str]] = []
    for s in page_spans(page):
        cur: list[Char] = []
        for c in s.chars + [Char(' ', 0, 0, 0, 0, 0, 0)]:
            if c.c == ' ':
                if cur:
                    words.append((min(x.x0 for x in cur), min(x.y0 for x in cur),
                                  max(x.x1 for x in cur), max(x.y1 for x in cur),
                                  clean(''.join(x.c for x in cur))))
                cur = []
            else:
                cur.append(c)
    return words
