"""Markdown as blocks, for scoring and checking: prose, headings, code, tables and images.

Ported from the research's score.py. Parsing with markdown-it means markup isn't text: what is
compared is what a reader sees.
"""

from __future__ import annotations

import html
import re
import textwrap
from collections import Counter
from dataclasses import dataclass, field
from html.parser import HTMLParser

from markdown_it import MarkdownIt

MD = MarkdownIt('commonmark').enable('table')

WORD = re.compile(r'\w+', re.U)
HTML_TAG = re.compile(r'<[^>]+>')


class _TableHTML(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.tables: list[list[list[str]]] = []
        self.cell: list[str] | None = None
        self.row: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == 'table':
            self.tables.append([])
        elif tag == 'tr' and self.tables:
            self.row = []
            self.tables[-1].append(self.row)
        elif tag in ('td', 'th') and self.row is not None:
            self.cell = []

    def handle_endtag(self, tag: str) -> None:
        if tag in ('td', 'th') and self.cell is not None and self.row is not None:
            self.row.append(''.join(self.cell))
            self.cell = None

    def handle_data(self, data: str) -> None:
        if self.cell is not None:
            self.cell.append(data)


@dataclass
class Analysis:
    code: list[str] = field(default_factory=list)
    tables: list[list[list[str]]] = field(default_factory=list)
    headings: list[tuple[int, str]] = field(default_factory=list)
    images: int = 0
    prose: list[str] = field(default_factory=list)
    inline_code: list[str] = field(default_factory=list)
    #: Every piece of text in document order: prose, headings, cells and code.
    seq: list[str] = field(default_factory=list)


def _plain_inline(tok) -> tuple[str, list[str]]:
    out: list[str] = []
    codes: list[str] = []
    for c in tok.children or []:
        if c.type in ('text', 'code_inline'):
            out.append(c.content)
            if c.type == 'code_inline':
                codes.append(c.content)
        elif c.type in ('softbreak', 'hardbreak', 'image'):
            out.append(' ')
        elif c.type == 'html_inline' and c.content.lower().startswith('<br'):
            out.append(' ')
    return ''.join(out), codes


def analyse(md_text: str) -> Analysis:
    toks = MD.parse(md_text)
    res = Analysis()
    row: list[str] | None = None
    table: list[list[str]] | None = None
    i = 0
    while i < len(toks):
        t = toks[i]
        if t.type in ('fence', 'code_block'):
            res.code.append(t.content)
            res.seq.append(t.content)
        elif t.type == 'heading_open':
            text, codes = _plain_inline(toks[i + 1])
            res.headings.append((int(t.tag[1]), text))
            res.seq.append(text)
            res.inline_code += codes
            i += 2
        elif t.type == 'table_open':
            table = []
        elif t.type == 'tr_open':
            row = []
        elif t.type == 'inline' and row is not None:
            text, codes = _plain_inline(t)
            row.append(text)
            res.seq.append(text)
            res.inline_code += codes
        elif t.type == 'tr_close':
            if table is not None and row is not None:
                table.append(row)
            row = None
        elif t.type == 'table_close':
            if table is not None:
                res.tables.append(table)
            table = None
        elif t.type == 'inline':
            text, codes = _plain_inline(t)
            res.images += sum(1 for c in (t.children or []) if c.type == 'image')
            res.prose.append(text)
            res.seq.append(text)
            res.inline_code += codes
            if '<table' in t.content.lower():
                p = _TableHTML()
                p.feed(t.content)
                res.tables += p.tables
                res.prose[-1] = HTML_TAG.sub(' ', t.content)
                res.seq[-1] = res.prose[-1]
        elif t.type == 'html_block':
            c = t.content
            if '<table' in c.lower():
                p = _TableHTML()
                p.feed(c)
                res.tables += p.tables
            res.images += len(re.findall(r'<img\b', c, re.I))
            if not c.lstrip().startswith('<!--') and not c.lstrip().startswith('<a id='):
                res.prose.append(html.unescape(HTML_TAG.sub(' ', c)))
                res.seq.append(res.prose[-1])
        i += 1
    return res


def words(s: str) -> list[str]:
    return [w.lower() for w in WORD.findall(s)]


def all_words(a: Analysis) -> list[str]:
    return [w for piece in a.seq for w in words(piece)]


def bag_scores(ref: list[str], cand: list[str]) -> tuple[float, float]:
    rc, cc = Counter(ref), Counter(cand)
    hit = sum((rc & cc).values())
    return hit / max(1, sum(rc.values())), hit / max(1, sum(cc.values()))


def norm_code(block: str) -> str:
    """A code block dedented, with trailing spaces and blank edges trimmed."""
    d = textwrap.dedent(block.rstrip('\n'))
    return '\n'.join(line.rstrip() for line in d.split('\n')).strip('\n')


def norm_cell(s: str) -> str:
    s = re.sub(r'[`*_]', '', s)
    return re.sub(r'\s+', ' ', s).strip().lower()


def norm_heading(s: str) -> str:
    s = re.sub(r'[`*_#]', '', s)
    return re.sub(r'\s+', ' ', s).strip().lower()


def table_cells(t: list[list[str]]) -> Counter[str]:
    return Counter(norm_cell(c) for r in t for c in r if norm_cell(c))


def table_match(ref: list[list[str]], cands: list[list[list[str]]]) -> tuple[float, bool, int]:
    """The best cell F1 of a reference table among candidates, whether that one has the same
    shape, and its index (-1 for none)."""
    rcells = table_cells(ref)
    best, shape, at = 0.0, False, -1
    for k, ct in enumerate(cands):
        ccells = table_cells(ct)
        hit = sum((rcells & ccells).values())
        if not hit:
            continue
        p, r = hit / max(1, sum(ccells.values())), hit / max(1, sum(rcells.values()))
        f = 2 * p * r / (p + r)
        if f > best:
            best, at = f, k
            shape = len(ct) == len(ref) and all(len(a) == len(b) for a, b in zip(ct, ref))
    return best, shape, at
