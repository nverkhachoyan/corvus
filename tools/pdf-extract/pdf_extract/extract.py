"""A PDF into a transcription folder, in the layout `corvus book add` reads.

    <out>/chapters/NN-<slug>.md   one per chapter, `# title` first, `##` sections
    <out>/assets/chNN/*.png       figure crops
    <out>/extract.json            every block's page, box and rule; every excluded span and why

The extractor writes the book's text and no words of its own, except a short source note in
each chapter's front matter.
"""

from __future__ import annotations

import collections
import ctypes
import hashlib
import json
import re
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import pypdfium2 as pdfium
import pypdfium2.raw as raw

from . import checks, rules, tables
from .glyphs import Span, page_spans
from .layout import Box, Heron, area, intersect
from .text import (
    Fonts,
    Row,
    escape_block_start,
    is_callout,
    is_code,
    make_code,
    prose,
    raw as raw_text,
    rows,
    untracked,
)

VERSION = '0.1.0'


@dataclass
class Chapter:
    number: str
    title: str
    #: 0-based PDF page indexes, first and last inclusive.
    first: int
    last: int


@dataclass
class Page:
    index: int
    spans: list[Span]
    boxes: list[Box]
    assigned: dict[int, list[Span]] = field(default_factory=dict)


@dataclass
class Part:
    kind: str
    page: int
    box: Box | None
    rule: str
    md: str = ''
    rows: list[Row] = field(default_factory=list)
    #: The glyphs it was made from.
    spans: list[Span] = field(default_factory=list)
    flags: list[checks.Flag] = field(default_factory=list)
    line: int = 0


def slugify(title: str) -> str:
    folded = ''.join(c for c in unicodedata.normalize('NFKD', title) if not unicodedata.combining(c))
    return re.sub(r'[^a-z0-9]+', '-', folded.lower().replace('`', '')).strip('-')


_SLUG_TITLE = re.compile(r'^\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$')
_SMALL_WORDS = {'a', 'an', 'the', 'of', 'and', 'or', 'in', 'on', 'for', 'to', 'with', 'from'}


def looks_like_slug(title: str) -> bool:
    """An outline bookmark copied from a filename, such as `01-core-concepts`, or a blank one."""
    text = title.strip()
    return text == '' or _SLUG_TITLE.fullmatch(text) is not None


def _title_case(text: str) -> str:
    out = []
    for i, word in enumerate(text.split()):
        if word.upper() in ('I/O', 'UTF-8'):
            out.append(word.upper())
        elif word in ('I/O', 'UTF-8'):
            out.append(word)
        elif i > 0 and word.lower() in _SMALL_WORDS:
            out.append(word.lower())
        else:
            out.append(word[:1].upper() + word[1:])
    return ' '.join(out)


def humanize_slug(title: str) -> str:
    """`01-core-concepts` → `Core Concepts`; `20-appendix-a-creating-libraries` →
    `Appendix A: Creating Libraries`."""
    rest = re.sub(r'^\d{2}-', '', title.strip().lower())
    if not rest:
        return ''
    rest = re.sub(r'(?<![a-z0-9])i-o(?![a-z0-9])', 'I/O', rest)
    parts = rest.split('-')
    tokens: list[str] = []
    i = 0
    while i < len(parts):
        if parts[i] == 'utf' and i + 1 < len(parts) and parts[i + 1] == '8':
            tokens.append('UTF-8')
            i += 2
        else:
            tokens.append(parts[i])
            i += 1
    if tokens and tokens[0] == 'appendix' and len(tokens) >= 2 and re.fullmatch(r'[a-z0-9]{1,2}', tokens[1]):
        letter = tokens[1].upper()
        tail = tokens[2:]
        return f'Appendix {letter}: {_title_case(" ".join(tail))}' if tail else f'Appendix {letter}'
    return _title_case(' '.join(tokens))


def display_chapter_title(shown: str, number: str | None = None) -> str:
    """An opener page's display title as a chapter title: set in capitals, it is read in title
    case; a leading chapter number becomes `Chapter N: …` (`6 OVERVIEW OF FILES` →
    `Chapter 6: Overview of Files`)."""
    text = re.sub(r'\s+', ' ', shown).strip()
    if text and not re.search(r'[a-z]', text):
        text = _title_case(text.lower())
    m = re.match(r'(\d{1,3})\s+(\S.*)$', text)
    if m and (number is None or int(m.group(1)) == int(number)):
        return f'Chapter {int(m.group(1))}: {m.group(2)}'
    return text


def letter_spaced(title: str) -> bool:
    """A title read with a space between its letters (`6 OV E R V I EW O F`): an older
    extraction's reading of tracked capitals, which the display title replaces."""
    tokens = title.split()
    return len(tokens) >= 4 and sum(len(t) == 1 for t in tokens) >= 0.6 * len(tokens)


def resolve_chapter_title(outline: str, display: str | None, number: str | None = None) -> str:
    """A chapter's title: the outline's, unless that is a filename slug or blank, in which case
    the opener page's display title, or the slug read as words."""
    outline = outline.strip()
    shown = display_chapter_title(display, number) if display else ''
    if looks_like_slug(outline) or (shown and letter_spaced(outline)):
        if shown:
            return shown
        return humanize_slug(outline) if outline else ''
    return outline


def document_meta(pdf: pdfium.PdfDocument) -> tuple[str | None, str | None]:
    """The PDF's Title and Author, when the document info sets them."""
    meta = pdf.get_metadata_dict() or {}

    def clean(key: str) -> str | None:
        value = str(meta.get(key) or '').strip()
        return value or None

    return clean('Title'), clean('Author')


def outline_chapters(pdf: pdfium.PdfDocument) -> list[Chapter]:
    """Chapters from the PDF's outline: each top-level entry runs to the next one. A title that
    says "Chapter N" (or "Appendix X") gives the number; otherwise entries are numbered in order.
    A bookmark that is a filename slug is read as words."""
    entries = []
    for b in pdf.get_toc():
        if b.level != 0:
            continue
        dest = b.get_dest()
        index = dest.get_index() if dest is not None else None
        if index is not None:
            title = b.get_title().strip()
            if looks_like_slug(title) and title:
                title = humanize_slug(title)
            entries.append((title, index))
    entries.sort(key=lambda e: e[1])
    if not entries:
        return [Chapter('01', '', 0, len(pdf) - 1)]
    out = []
    for k, (title, index) in enumerate(entries):
        last = entries[k + 1][1] - 1 if k + 1 < len(entries) else len(pdf) - 1
        m = re.match(r'(?i)chapter\s+(\d+)', title)
        number = f'{int(m.group(1)):02d}' if m else f'{k + 1:02d}'
        out.append(Chapter(number, title, index, max(index, last)))
    return out


def chapter_list(items: list[dict], page_count: int) -> list[Chapter]:
    """Chapters given as a list (`extract --chapters`): each `{number, title, first, last}` with
    1-based PDF pages. Numbers are two digits and distinct; ranges lie inside the PDF and don't
    overlap. Gaps are allowed. Returned in page order."""
    if not items:
        raise ValueError('no chapters given')
    out: list[Chapter] = []
    for k, item in enumerate(items, 1):
        try:
            number, title = str(item['number']), str(item.get('title') or '')
            first, last = int(item['first']), int(item['last'])
        except (KeyError, TypeError, ValueError):
            raise ValueError(f'chapter {k} needs a number, a first and a last page') from None
        if not re.fullmatch(r'\d{2}', number):
            raise ValueError(f'chapter {k}: the number is two digits, e.g. 06, not {number!r}')
        if not 1 <= first <= last <= page_count:
            raise ValueError(f'chapter {number}: pages {first}-{last} are outside 1-{page_count}')
        out.append(Chapter(number, title.strip(), first - 1, last - 1))
    numbers = [c.number for c in out]
    if len(set(numbers)) != len(numbers):
        raise ValueError('chapter numbers repeat')
    out.sort(key=lambda c: c.first)
    for a, b in zip(out, out[1:]):
        if b.first <= a.last:
            raise ValueError(f'chapters {a.number} and {b.number} overlap')
    return out


def page_label(pdf: pdfium.PdfDocument, index: int) -> str | None:
    n = raw.FPDF_GetPageLabel(pdf.raw, index, None, 0)
    if n <= 2:
        return None
    buf = ctypes.create_string_buffer(n)
    raw.FPDF_GetPageLabel(pdf.raw, index, buf, n)
    return buf.raw[:n - 2].decode('utf-16-le').strip() or None


def assign(page: Page) -> None:
    """Each span goes to the box it overlaps most. A span outside every box that sits on a line
    of a box, within an inch of it, joins that box (a margin label or callout). The rest, line
    by line, become text boxes of their own, which the checks flag."""
    page.assigned = {b.index: [] for b in page.boxes}
    loose: list[Span] = []
    for s in page.spans:
        best, score = None, 0.0
        a = area(s.bbox) or 1.0
        for b in page.boxes:
            grown = (b.bbox[0] - 1, b.bbox[1] - 1, b.bbox[2] + 1, b.bbox[3] + 1)
            o = intersect(s.bbox, grown) / a
            if o > score:
                best, score = b, o
        if best is not None:
            page.assigned[best.index].append(s)
        elif s.text.strip():
            loose.append(s)
    rest: list[Span] = []
    for s in loose:
        near = [(min(abs(b.bbox[0] - s.bbox[2]), abs(s.bbox[0] - b.bbox[2])), b) for b in page.boxes
                if b.cls not in ('page-footer', 'page-header')
                and any(abs(x.origin[1] - s.origin[1]) <= 1.8 for x in page.assigned[b.index])]
        near = [(d, b) for d, b in near if d <= 72]
        if not near and is_callout(s):
            near = [(abs(b.bbox[0] - s.bbox[0]), b) for b in page.boxes
                    if b.bbox[1] - 2 < s.origin[1] - 3 < b.bbox[3] + 2]
        if near:
            page.assigned[min(near, key=lambda n: n[0])[1].index].append(s)
        else:
            rest.append(s)
    groups: list[list[Row]] = []
    for r in rows(rest):
        if groups and r[0].origin[1] - groups[-1][-1][0].origin[1] < 2.5 * r[0].size:
            groups[-1].append(r)
        else:
            groups.append([r])
    if not groups:
        return
    boxes = list(page.boxes)
    extra: dict[int, list[Span]] = {}
    for g in groups:
        ss = [x for r in g for x in r]
        box = Box('text', (min(x.bbox[0] for x in ss), min(x.bbox[1] for x in ss),
                           max(x.bbox[2] for x in ss), max(x.bbox[3] for x in ss)), 0.0, 'loose glyphs')
        boxes.append(box)
        extra[id(box)] = ss
    old = {id(b): page.assigned[b.index] for b in page.boxes}
    old.update(extra)
    boxes.sort(key=lambda b: (round(b.bbox[1]), b.bbox[0]))
    for i, b in enumerate(boxes):
        b.index = i
    page.boxes = boxes
    page.assigned = {b.index: old[id(b)] for b in boxes}


class Extractor:
    def __init__(self, pdf_path: Path, heron: Heron | None = None) -> None:
        self.path = pdf_path
        self.pdf = pdfium.PdfDocument(str(pdf_path))
        self.heron = heron or Heron()
        self.pages: dict[int, Page] = {}
        self._objs: dict[int, list[tuple[int, tuple[float, float, float, float]]]] = {}
        self.pitch: checks.Pitch = {}
        self.page_flags: list[checks.Flag] = []
        self.flagged_pages: set[int] = set()
        #: Called as (phase, done, total) while a run reads pages and writes chapters.
        self.on_progress: Callable[[str, int, int], None] = lambda phase, done, total: None

    def page(self, index: int) -> Page:
        if index not in self.pages:
            p = self.pdf[index]
            page = Page(index, page_spans(p), self.heron.detect(p))
            assign(page)
            self.pages[index] = page
        return self.pages[index]

    def run(self, chapters: list[Chapter], out: Path) -> dict:
        indexes = [i for c in chapters for i in range(c.first, c.last + 1)]
        pages = []
        for k, i in enumerate(indexes, 1):
            pages.append(self.page(i))
            self.on_progress('pages', k, len(indexes))
        spans = [p.spans for p in pages]
        fonts = Fonts(mono=rules.mono_fonts(spans))
        texts = ['\n'.join(raw_text(r) for r in rows(p.spans)) for p in pages]
        fonts.hyphenated, fonts.joined = rules.hyphen_vocab(texts)
        body = rules.body_font(spans, fonts.mono)
        lines = [(p.index, r[0].font, r[0].bbox[0]) for p in pages for r in rows(p.spans) if r]
        lefts = rules.body_lefts(lines, body)
        body_style = rules.style_of([s for p in pages for s in p.spans if s.font == body])
        openers = {c.first for c in chapters}
        heading_styles: dict[rules.Style, int] = {}
        for p in pages:
            for b in p.boxes:
                if b.cls != 'section-header' or self._display_title(p, b, p.index in openers):
                    continue
                ss = p.assigned[b.index]
                st = rules.style_of(ss)
                if st and st[0] not in fonts.mono and st != body_style:
                    flags = collections.Counter(s.flags & ~1 for s in ss if (s.font, round(s.size, 1)) == st)
                    heading_styles[st] = flags.most_common(1)[0][0]
        levels = rules.heading_levels(heading_styles)
        self.pitch = checks.pitch_of(spans, fonts)
        numbers = self._page_numbers()
        record: dict = {
            'version': VERSION,
            'source': {'file': self.path.name, 'sha256': hashlib.sha256(self.path.read_bytes()).hexdigest(),
                       'pages': len(self.pdf)},
            'rules': {'code_fonts': sorted(fonts.mono), 'body_style': list(body_style or ()),
                      'body_left': {'even': lefts[0], 'odd': lefts[1]},
                      'heading_levels': [{'font': f, 'size': s, 'level': lvl}
                                         for (f, s), lvl in sorted(levels.items(), key=lambda kv: kv[1])]},
            'pages': [{'index': i, 'printed': numbers[i].printed, 'basis': numbers[i].basis,
                       'blank': numbers[i].blank} for i in indexes],
            'chapters': [],
        }
        (out / 'chapters').mkdir(parents=True, exist_ok=True)
        for k, chapter in enumerate(chapters, 1):
            record['chapters'].append(self._chapter(chapter, out, fonts, lefts, levels, numbers))
            self.on_progress('chapters', k, len(chapters))
        flags = [f for c in record['chapters'] for f in c.pop('flags')]
        for f in self.page_flags:
            ch = next(c for c in chapters if c.first <= f.page <= c.last)
            flags.append(self._flag(ch, f, None))
        for k, f in enumerate(flags, 1):
            f['id'] = f'f{k}'
        (out / 'flags.json').write_text(json.dumps({'version': 1, 'flags': flags}, ensure_ascii=False,
                                                   indent=1) + '\n')
        for i in sorted(self.flagged_pages):
            target = out / 'flags' / f'page-{i + 1:03d}.png'
            target.parent.mkdir(parents=True, exist_ok=True)
            self.pdf[i].render(scale=150 / 72).to_pil().save(target)
        record['flags'] = len(flags)
        (out / 'extract.json').write_text(json.dumps(record, ensure_ascii=False, indent=1) + '\n')
        return record

    def _display_title(self, page: Page, box: Box, opener: bool) -> bool:
        """On a chapter's first page, a heading above all of its body text is the display
        title, which becomes the `#` heading."""
        if not opener:
            return False
        body = [b for b in page.boxes if b.cls in ('text', 'list-item', 'code', 'table')]
        top = min((b.bbox[1] for b in body), default=page.boxes[-1].bbox[3] if page.boxes else 0)
        return box.bbox[3] <= top + 1

    def _page_numbers(self) -> list[rules.PageNumber]:
        labels = [page_label(self.pdf, i) for i in range(len(self.pdf))]
        footers: list[int | None] = []
        blanks: list[bool] = []
        for i in range(len(self.pdf)):
            if i in self.pages:
                p = self.pages[i]
                cands = [s.text.strip() for b in p.boxes if b.cls in ('page-footer', 'page-header')
                         for s in p.assigned[b.index] if re.fullmatch(r'\d{1,4}', s.text.strip())]
                footers.append(int(cands[-1]) if cands else None)
                blanks.append(not any(s.text.strip() for s in p.spans))
            else:
                footers.append(None)
                blanks.append(False)
        return rules.printed_pages(labels, footers, blanks)

    def _chapter(self, ch: Chapter, out: Path, fonts: Fonts, lefts: dict[int, float],
                 levels: dict[rules.Style, int], numbers: list[rules.PageNumber]) -> dict:
        assets = f'ch{ch.number}'
        headings: list[dict] = []
        anchors: collections.Counter[str] = collections.Counter()
        excluded: list[dict] = []
        blocks: list[dict] = []
        flags: list[dict] = []
        figures: list[dict] = []
        page_texts: list[tuple[int, list[Part]]] = []
        display_bits: list[str] = []
        for index in range(ch.first, ch.last + 1):
            page = self.page(index)
            self._vector_figures(page)
            left = lefts[index % 2]
            fonts.margin_x = left - 1.5
            parts: list[Part] = []
            skipped: set[int] = set()
            for b in page.boxes:
                ss = page.assigned[b.index]
                rr = rows(ss)
                text = '\n'.join(raw_text(r) for r in rr)
                cls = b.cls
                if cls == 'section-header':
                    # A display title set in tracked capitals reads by its glyph gaps.
                    text = '\n'.join(untracked(r) or raw_text(r) for r in rr)
                if cls in ('page-footer', 'page-header'):
                    skipped.add(id(b))
                    excluded.append({'page': index + 1, 'reason': f'running {cls[5:]}', 'text': text,
                                     'bbox': _r(b.bbox)})
                    continue
                if cls == 'section-header' and self._display_title(page, b, index == ch.first):
                    skipped.add(id(b))
                    shown = re.sub(r'\s+', ' ', text).strip()
                    if shown:
                        display_bits.append(shown)
                    excluded.append({'page': index + 1, 'reason': 'display title, written as the # heading',
                                     'text': text, 'bbox': _r(b.bbox)})
                    continue
                if cls == 'picture' and ss and self._shaded_prose(index, b.bbox, ss):
                    # A frame or a fill behind body text: a sidebar, not a figure.
                    cls = 'callout'
                elif cls == 'picture' and ss and not self._drawn(index, b.bbox):
                    # Nothing drawn, only text: a styled label, not a figure.
                    cls = 'text'
                if cls == 'callout':
                    md = callout_markdown(rr, fonts)
                    if md:
                        parts.append(Part('md', index, b, 'shaded sidebar', md=md, spans=ss))
                    continue
                if cls == 'picture':
                    caption = self._caption(page, b)
                    if caption is None and (index == ch.first or b.bbox[2] <= left + 20):
                        why = 'chapter opener ornament' if index == ch.first else 'margin ornament'
                        skipped.add(id(b))
                        excluded.append({'page': index + 1, 'reason': why, 'text': text, 'bbox': _r(b.bbox)})
                        continue
                    name = f'page-{index + 1:03d}-figure-{b.index}.png'
                    self._crop(index, b.bbox, out / 'assets' / assets / name)
                    alt = (caption or f'Figure on page {index + 1}').replace('[', '(').replace(']', ')')
                    parts.append(Part('md', index, b, 'layout picture',
                                      md=f'![{alt}](../assets/{assets}/{name})'))
                    figures.append({'page': index + 1, 'file': f'assets/{assets}/{name}',
                                    'bbox': _r(b.bbox), 'caption': caption})
                    if text.strip():
                        skipped.add(id(b))
                        excluded.append({'page': index + 1, 'reason': 'inside a figure', 'text': text,
                                         'bbox': _r(b.bbox)})
                    continue
                mono_rows = sum(is_code(r, fonts) for r in rr)
                if cls == 'section-header' and rr and mono_rows == len(rr):
                    cls = 'text'
                if cls == 'section-header' and rules.style_of(ss) not in levels:
                    # Set in the body's style, or otherwise not a heading style.
                    cls = 'text'
                if cls == 'table' and not (rr and mono_rows >= len(rr) / 2):
                    md = tables.table_markdown(rr, fonts, b.bbox, self._rects(index, b.bbox))
                    if md:
                        part = Part('md', index, b, 'glyph columns in a table box', md=md, spans=ss)
                        if why := checks.table_shape(md):
                            part.flags.append(checks.Flag('table', index, why))
                        parts.append(part)
                        continue
                    cls = 'text'
                groups: list[list] = []
                for row in rr:
                    kind = 'code' if is_code(row, fonts) and cls not in ('section-header', 'caption') \
                        else 'prose'
                    if groups and groups[-1][0] == kind:
                        groups[-1][1].append(row)
                    else:
                        groups.append([kind, [row]])
                for kind, gr in groups:
                    if kind == 'code':
                        parts.append(Part('code', index, b, 'code font', rows=gr))
                        continue
                    fonts.joins = []
                    t = prose(gr, fonts)
                    gspans = [s for r in gr for s in r]
                    if not t:
                        continue
                    if cls == 'section-header':
                        spans_ = [s for r in gr for s in r]
                        st = rules.style_of(spans_)
                        level = levels.get(st, 4) if st else 4
                        title = re.sub(r'\s+', ' ', ' '.join(raw_text(r) for r in gr)).strip()
                        title = re.sub(r'\b((?:[A-Z] ){2,}[A-Z])\b', lambda m: m.group(1).replace(' ', ''), title)
                        if checks.sidebar_title(title):
                            part = Part('md', index, b, 'sidebar label',
                                        md=callout_markdown(gr, fonts), spans=gspans)
                            parts.append(part)
                            continue
                        anchor = slugify(title) or 'section'
                        anchors[anchor] += 1
                        if anchors[anchor] > 1:
                            anchor += f'-{anchors[anchor]}'
                        headings.append({'title': title, 'level': level, 'page': index, 'anchor': anchor})
                        part = Part('md', index, b, f'heading style level {level}',
                                    md=f'<a id="{anchor}"></a>\n\n{"#" * level} {title}', spans=gspans)
                        if checks.label_heading(title):
                            part.flags.append(checks.Flag('heading', index, 'a one-word heading in '
                                                          'capitals: maybe a box\'s label, not a heading'))
                        parts.append(part)
                        continue
                    rule = 'layout ' + cls
                    if cls == 'list-item':
                        t = re.sub(r'^[•●▪◦‣∙·]\s*', '- ', t)
                        t = re.sub(r'^(\d+\.)\s*', r'\1 ', t)
                    t = re.sub(r'\b((?:[A-Z] ){2,}[A-Z])\b', lambda m: m.group(1).replace(' ', ''), t)
                    escaped = False
                    if cls != 'list-item':
                        t, escaped = escape_block_start(t)
                    part = Part('md', index, b, rule, md=t, spans=gspans)
                    if escaped:
                        part.flags.append(checks.Flag('layout', index, 'a paragraph that begins like '
                                                      'a list item: maybe a list, or a break the '
                                                      'page puts in the wrong place'))
                    for word in checks.unsure_hyphens(fonts.joins, fonts):
                        part.flags.append(checks.Flag('hyphen', index, f'line-end hyphen: “{word}” '
                                                      'decided without the word elsewhere in the PDF'))
                    if checks.display_code(gr, fonts):
                        part.flags.append(checks.Flag('code-font', index, 'a line of its own in the '
                                                      'code font with other text in it: maybe a code block'))
                    if len(gr) >= 3 and checks.columns(gr) >= 3:
                        part.flags.append(checks.Flag('table', index, 'text set in columns, read as '
                                                      'a paragraph: maybe a table'))
                    if b.label == 'loose glyphs':
                        part.flags.append(checks.Flag('layout', index, 'text outside every layout box'))
                    parts.append(part)
            # Code from neighbouring boxes on a page, less than two lines apart, or with the same
            # left edge and a blank line between, is one block.
            merged: list[Part] = []
            for part in parts:
                prev = merged[-1] if merged else None
                if part.kind == 'code' and prev and prev.kind == 'code' and prev.box and part.box \
                        and (part.box.bbox[1] - prev.box.bbox[3] < 18
                             or (part.box.bbox[1] - prev.box.bbox[3] < 24
                                 and abs(part.box.bbox[0] - prev.box.bbox[0]) < 3)):
                    # Regrouped by baseline, so a line split across two boxes comes back whole.
                    prev.rows = rows([x for r in prev.rows + part.rows for x in r])
                    prev.box = Box(prev.box.cls, (min(prev.box.bbox[0], part.box.bbox[0]), prev.box.bbox[1],
                                                  max(prev.box.bbox[2], part.box.bbox[2]), part.box.bbox[3]),
                                   prev.box.confidence, prev.box.label, prev.box.index)
                else:
                    merged.append(part)
            for part in merged:
                if part.kind != 'code':
                    continue
                code = make_code(part.rows, fonts, left)
                if code is None:
                    part.kind, part.md = 'md', ''
                    continue
                part.spans = [x for r in part.rows for x in r]
                md = code.fenced
                if code.callouts:
                    md += '\n\n' + ' '.join(code.callouts)
                if code.labels:
                    md += '\n\n' + ' '.join(code.labels)
                part.md = md
                if why := checks.check_code(rows(code.spans), md, fonts, self.pitch,
                                            self._text_in(index, code.spans)):
                    part.flags.append(checks.Flag('code', index, why))
            kept = [p for p in merged if p.md]
            self._check_page(page, kept, skipped, fonts)
            if numbers[index].basis.startswith('conflict'):
                flag = checks.Flag('page-number', index, f'the page {numbers[index].basis[10:]}, but its '
                                   f'place in the PDF says {numbers[index].printed}: a page missing, '
                                   'extra or out of order?')
                (kept[0].flags if kept else self.page_flags).append(flag)
            page_texts.append((index, kept))

        printed = [numbers[i].printed for i in range(ch.first, ch.last + 1) if numbers[i].printed is not None]
        display = ' '.join(display_bits).strip()
        title = resolve_chapter_title(ch.title, display or None, ch.number)
        if not title:
            title = headings[0]['title'] if headings else self.path.stem
        intro = f'# {title}\n\n'
        intro += (f'> Extracted from `{self.path.name}` by Corvus\'s PDF extractor {VERSION}.')
        if printed:
            intro += f' Printed pages {min(printed)}–{max(printed)}'
        intro += f' · PDF pages {ch.first + 1}–{ch.last + 1}.\n\n## Contents\n\n'
        intro += '\n'.join('  ' * (h['level'] - 2) + f'- [{h["title"]}](#{h["anchor"]})'
                           + (f' — p. {numbers[h["page"]].printed}' if numbers[h['page']].printed else '')
                           for h in headings if h['level'] >= 2)
        md = intro + '\n'
        line = md.count('\n')
        for index, parts in page_texts:
            n = numbers[index]
            anchor = f'book-page-{n.printed}' if n.printed is not None else f'chapter-pdf-page-{index - ch.first + 1}'
            head = (f'\n<a id="{anchor}"></a>\n<!-- source: {self.path.name} | chapter-pdf-page: '
                    f'{index - ch.first + 1} | full-pdf-page: {index + 1} | book-page: '
                    f'{n.printed if n.printed is not None else "none (blank)"} -->\n')
            md += head
            line += head.count('\n')
            for part in parts:
                md += '\n'
                line += 1
                start = line
                md += part.md + '\n'
                line += part.md.count('\n') + 1
                part.line = start
                blocks.append({'page': index + 1, 'line': start, 'end': line, 'rule': part.rule,
                               'class': part.box.cls if part.box else None,
                               'bbox': _r(part.box.bbox) if part.box else None,
                               'kind': part.kind, 'text': part.md})
                for f in part.flags:
                    flags.append(self._flag(ch, f, part))
        for lvl, skipped_title in checks.heading_skips([(h['level'], h['title']) for h in headings]):
            h = next(x for x in headings if x['title'] == skipped_title and x['level'] == lvl)
            part = next((p for i, ps in page_texts for p in ps if f'<a id="{h["anchor"]}">' in p.md), None)
            flags.append(self._flag(ch, checks.Flag('heading', h['page'], f'level {lvl} comes after a '
                                                    f'heading more than one level above it'), part))
        name = f'{ch.number}-{slugify(re.sub(r"(?i)^chapter\s+\d+\s*[:.]\s*", "", title)) or "chapter"}.md'
        (out / 'chapters' / name).write_text(md)
        return {'number': ch.number, 'title': title, 'file': f'chapters/{name}',
                'pdf_pages': [ch.first + 1, ch.last + 1],
                'printed_pages': [min(printed), max(printed)] if printed else None,
                'headings': headings, 'figures': figures, 'blocks': blocks, 'excluded': excluded,
                'flags': flags}

    def _check_page(self, page: Page, parts: list[Part], skipped: set[int], fonts: Fonts) -> None:
        """Per block: its glyphs against what its Markdown shows, and code-font text that doesn't
        show as code. Per page: glyphs in no block, captions without figures and figures without
        captions, page numbers that disagree, and pages with no text layer."""
        index = page.index
        for part in parts:
            if not part.spans:
                continue
            missing, extra = checks.accounting(part.spans, part.md)
            if missing or extra:
                part.flags.append(checks.Flag('glyphs', index, 'the Markdown doesn\'t show the block\'s '
                                              f'glyphs: missing “{checks._show(missing)}”, '
                                              f'extra “{checks._show(extra)}”'))
            if part.rule.startswith('heading'):
                continue
            if n := checks.mono_outside_code(part.spans, part.md, fonts):
                part.flags.append(checks.Flag('code-font', index, f'{n} characters set in the code font '
                                              'don\'t show as code'))
        used = {id(s) for p in parts for s in p.spans}
        used |= {id(s) for b in page.boxes if id(b) in skipped or b.cls == 'picture'
                 for s in page.assigned[b.index]}
        left = [s for s in page.spans if id(s) not in used and s.text.strip()]
        # Callouts and labels a code block moved out of the code are in its Markdown.
        shown = checks.chars(' '.join(checks.rendered(p.md) for p in parts))
        lost = [s for s in left if checks.chars(s.text) - shown]
        if lost and parts:
            near = min(parts, key=lambda p: abs((p.box.bbox[1] if p.box else 0) - lost[0].bbox[1]))
            near.flags.append(checks.Flag('glyphs', index, f'{len(lost)} span(s) on the page are in no '
                                          f'block: “{" ".join(s.text.strip() for s in lost)[:60]}”'))
        figures = [p for p in parts if p.md.startswith('![')]
        for b in page.boxes:
            if b.cls != 'caption':
                continue
            text = ' '.join(s.text for s in page.assigned[b.index]).strip()
            if re.match(r'(?i)(fig\.|figure)\s', text) and not figures:
                part = next((p for p in parts if p.box is b), None)
                if part:
                    part.flags.append(checks.Flag('figure', index, 'a figure caption with no figure on the page'))
        for p in figures:
            if '](../' in p.md and p.md.startswith('![Figure on page'):
                p.flags.append(checks.Flag('figure', index, 'a figure with no caption'))
        if not any(s.text.strip() for s in page.spans) and any(
                t != raw.FPDF_PAGEOBJ_PATH for t, _ in self._objects(index)):
            self.page_flags.append(checks.Flag('no-text', index, 'the page has images but no text layer; '
                                               'it isn\'t extracted (no OCR)'))

    def _flag(self, ch: Chapter, f: checks.Flag, part: Part | None) -> dict:
        self.flagged_pages.add(f.page)
        return {'chapter': ch.number, 'page': f.page - ch.first + 1, 'pdf_page': f.page + 1,
                'kind': f.kind, 'reason': f.reason, 'block': part.md if part else '',
                'line': part.line if part else None,
                'image': f'flags/page-{f.page + 1:03d}.png'}

    def _text_in(self, index: int, spans: list[Span]) -> str:
        """PDFium's own text of the area the spans cover."""
        if not spans:
            return ''
        p = self.pdf[index]
        h = p.get_height()
        x0, y0 = min(s.bbox[0] for s in spans), min(s.bbox[1] for s in spans)
        x1, y1 = max(s.bbox[2] for s in spans), max(s.bbox[3] for s in spans)
        return p.get_textpage().get_text_bounded(x0 - 0.5, h - y1 - 0.5, x1 + 0.5, h - y0 + 0.5)

    def _objects(self, index: int) -> list[tuple[int, tuple[float, float, float, float]]]:
        """The page's image and path objects, with their boxes (top-left origin)."""
        if index in self._objs:
            return self._objs[index]
        p = self.pdf[index]
        h = p.get_height()
        out = []
        for obj in p.get_objects(max_depth=3):
            if obj.type in (raw.FPDF_PAGEOBJ_PATH, raw.FPDF_PAGEOBJ_IMAGE, raw.FPDF_PAGEOBJ_SHADING,
                            raw.FPDF_PAGEOBJ_FORM):
                left, bottom, right, top = obj.get_bounds()
                out.append((obj.type, (left, h - top, right, h - bottom)))
        self._objs[index] = out
        return out

    def _vector_figures(self, page: Page) -> None:
        """A caption with no picture above it, over a drawing the layout model read as text or
        a table: the drawing becomes a picture. Boxes above the caption join it while they hold
        drawn paths; the crop is their union with the drawn objects between them and the
        caption."""
        objects = self._objects(page.index)
        if not objects:
            return
        pictures = [b for b in page.boxes if b.cls == 'picture']
        taken = {id(c) for p in pictures if (c := self._caption_box(page, p)) is not None}
        for cap in [b for b in page.boxes if b.cls == 'caption' and id(b) not in taken]:
            above = sorted((b for b in page.boxes if b.bbox[3] <= cap.bbox[1] + 2 and b is not cap
                            and b.cls not in ('page-footer', 'page-header', 'caption')),
                           key=lambda b: -b.bbox[3])
            says_figure = re.match(r'(?i)(fig\.|figure)\s', self._box_text(page, cap)) is not None
            joined: list[Box] = []
            for b in above:
                touching = [o for o in objects if intersect(o[1], b.bbox) > 0]
                covered = any(t != raw.FPDF_PAGEOBJ_PATH and intersect(o, b.bbox) > 0.5 * area(b.bbox)
                              for t, o in touching)
                if b.cls == 'picture' or not (len(touching) >= 3 or covered or (says_figure and b.cls == 'table')):
                    break
                joined.append(b)
            top = above[len(joined)].bbox[3] if len(joined) < len(above) else 0.0
            band = (min([cap.bbox[0]] + [b.bbox[0] for b in joined]) - 72, top,
                    max([cap.bbox[2]] + [b.bbox[2] for b in joined]) + 72, cap.bbox[1])
            drawn = [o for _, o in objects if intersect(o, band) > 0.8 * max(1.0, area(o))
                     and o[2] - o[0] < 600]
            if len(drawn) < 3 and not joined:
                continue
            parts = drawn + [b.bbox for b in joined]
            bbox = (min(p[0] for p in parts), min(p[1] for p in parts),
                    max(p[2] for p in parts), max(p[3] for p in parts))
            figure = Box('picture', bbox, 0.0, 'caption-led drawing', 0)
            spans = [x for b in joined for x in page.assigned[b.index]]
            for b in page.boxes:
                if b not in joined and b.cls != 'caption' and intersect(b.bbox, bbox) > 0.8 * (area(b.bbox) or 1):
                    joined.append(b)
                    spans += page.assigned[b.index]
            kept = [b for b in page.boxes if b not in joined] + [figure]
            old = {id(b): page.assigned[b.index] for b in page.boxes if b not in joined}
            old[id(figure)] = spans
            kept.sort(key=lambda b: (round(b.bbox[1]), b.bbox[0]))
            for i, b in enumerate(kept):
                b.index = i
            page.boxes = kept
            page.assigned = {b.index: old[id(b)] for b in kept}

    def _shaded_prose(self, index: int, bbox: tuple[float, float, float, float],
                      spans: list[Span]) -> bool:
        """A picture box that is body text in a frame or a background fill: a sidebar. An embedded
        image, a large form (a diagram), or paths that aren't the frame, keeps it a figure."""
        letters = sum(ch.isalpha() for s in spans for ch in s.text)
        if letters < 40 or not _reads_as_prose(spans):
            return False
        box_area = area(bbox) or 1.0
        inside = [(t, b) for t, b in self._objects(index)
                  if intersect(b, bbox) > 0.5 * max(1.0, area(b)) or intersect(b, bbox) > 0.5 * box_area]
        # A form XObject is a drawing (a directory tree, a diagram), not the sidebar's frame.
        if any(t == raw.FPDF_PAGEOBJ_IMAGE for t, _ in inside):
            return False
        if any(t == raw.FPDF_PAGEOBJ_FORM and (b[2] - b[0]) > 40 and (b[3] - b[1]) > 40
               for t, b in inside):
            return False
        if any(t == raw.FPDF_PAGEOBJ_SHADING and area(b) < 0.4 * box_area for t, b in inside):
            return False
        paths = [b for t, b in inside if t == raw.FPDF_PAGEOBJ_PATH]
        if len(paths) > 12:
            return False
        return all(_frame_or_fill(path, bbox) for path in paths)

    def _drawn(self, index: int, bbox: tuple[float, float, float, float]) -> bool:
        """Whether the box holds a drawing: an image, or more than a couple of paths (one or two
        are a background or a frame behind text)."""
        inside = [(t, b) for t, b in self._objects(index)
                  if intersect(b, bbox) > 0.5 * max(1.0, area(b)) or intersect(b, bbox) > 0.5 * area(bbox)]
        return any(t != raw.FPDF_PAGEOBJ_PATH for t, _ in inside) or len(inside) > 2

    def _rects(self, index: int, bbox: tuple[float, float, float, float]) -> list[tuple[float, float, float, float]]:
        """Filled cell rectangles inside a box, a few points tall at least."""
        return [b for t, b in self._objects(index) if t == raw.FPDF_PAGEOBJ_PATH
                and b[3] - b[1] > 6 and b[2] - b[0] > 6 and intersect(b, bbox) > 0.9 * area(b)]

    def _caption_box(self, page: Page, picture: Box) -> Box | None:
        """The caption box nearest below the picture, else nearest above, within 60 pt."""
        caps = [b for b in page.boxes if b.cls == 'caption']
        below = [b for b in caps if 0 <= b.bbox[1] - picture.bbox[3] + 4 < 60]
        above = [b for b in caps if 0 <= picture.bbox[1] - b.bbox[3] + 4 < 60]
        return min(below, key=lambda b: b.bbox[1] - picture.bbox[3], default=None) or \
            min(above, key=lambda b: picture.bbox[1] - b.bbox[3], default=None)

    def _box_text(self, page: Page, box: Box) -> str:
        return re.sub(r'\s+', ' ', ' '.join(raw_text(r) for r in rows(page.assigned[box.index]))).strip()

    def _caption(self, page: Page, picture: Box) -> str | None:
        pick = self._caption_box(page, picture)
        return self._box_text(page, pick) or None if pick is not None else None

    def _crop(self, index: int, bbox: tuple[float, float, float, float], target: Path) -> None:
        p = self.pdf[index]
        w, h = p.get_width(), p.get_height()
        x0, y0, x1, y1 = max(0, bbox[0] - 3), max(0, bbox[1] - 3), min(w, bbox[2] + 3), min(h, bbox[3] + 3)
        target.parent.mkdir(parents=True, exist_ok=True)
        p.render(scale=2.5, crop=(x0, h - y1, w - x1, y0)).to_pil().save(target)


def _reads_as_prose(spans: list[Span]) -> bool:
    """Body text, not a diagram's labels: a sentence, or one span long enough to be a line of prose."""
    text = re.sub(r'\s+', ' ', ' '.join(s.text for s in spans)).strip()
    words = re.findall(r"[A-Za-z']+", text)
    if len(words) >= 12 and re.search(r'[.?!](?: |$)', text):
        return True
    return any(sum(ch.isalpha() for ch in s.text) >= 40 for s in spans)


def _frame_or_fill(path: tuple[float, float, float, float],
                   box: tuple[float, float, float, float]) -> bool:
    """A path that is the box's fill or a thin edge, not a stroke of a drawing."""
    pw, ph = path[2] - path[0], path[3] - path[1]
    bw, bh = max(box[2] - box[0], 1.0), max(box[3] - box[1], 1.0)
    if pw >= 0.55 * bw and ph >= 0.55 * bh:
        return True
    return min(pw, ph) <= 8 and (pw >= 0.45 * bw or ph >= 0.45 * bh)


def callout_markdown(rr: list[Row], fonts: Fonts) -> str:
    """A shaded sidebar as a blockquote. A short all-caps title or a NOTE label is bold, not a
    heading, so it stays out of the contents."""
    chunks: list[str] = []
    buf: list[Row] = []

    def flush() -> None:
        if buf:
            text = prose(buf, fonts)
            if text:
                chunks.append(text)
            buf.clear()

    for row in rr:
        shown = re.sub(r'\s+', ' ', raw_text(row)).strip()
        if checks.sidebar_title(shown):
            flush()
            title = re.sub(r'\b((?:[A-Z] ){2,}[A-Z])\b', lambda m: m.group(1).replace(' ', ''), shown)
            chunks.append(f'**{title}**')
        else:
            buf.append(row)
    flush()
    lines: list[str] = []
    for chunk in chunks:
        for line in chunk.split('\n'):
            lines.append(f'> {line}' if line else '>')
        lines.append('>')
    if lines and lines[-1] == '>':
        lines.pop()
    return '\n'.join(lines)


def _r(b: tuple[float, float, float, float]) -> list[float]:
    return [round(v, 1) for v in b]
