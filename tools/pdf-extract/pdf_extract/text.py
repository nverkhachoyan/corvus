"""Spans into Markdown: rows, prose with emphasis and inline code, and code blocks laid out on
the code font's character grid."""

from __future__ import annotations

import collections
import re
import statistics
from dataclasses import dataclass, field

from .glyphs import BOLD, ITALIC, SUP, Char, Span

Row = list[Span]


@dataclass
class Fonts:
    """What the rules found about the PDF's fonts, for the functions below."""
    mono: set[str] = field(default_factory=set)
    hyphenated: set[str] = field(default_factory=set)
    joined: set[str] = field(default_factory=set)
    #: Spans that start left of this x and aren't code are margin labels.
    margin_x: float = 0.0
    #: Line-end hyphens prose() decided since this was last cleared: (left, right, kept).
    joins: list[tuple[str, str, bool]] = field(default_factory=list)


def is_callout(s: Span) -> bool:
    """A code callout marker, such as ❶ in a dingbat font."""
    t = s.text.strip()
    return bool(t) and all('①' <= c <= '⓿' or '❶' <= c <= '➓' for c in t)


def rows(spans: list[Span]) -> list[Row]:
    """Spans grouped into printed lines by baseline, left to right. A superscript joins the line
    whose baseline is just below it."""
    main = sorted((s for s in spans if not s.flags & SUP), key=lambda s: (s.origin[1], s.origin[0]))
    out: list[Row] = []
    for s in main:
        if out and abs(s.origin[1] - out[-1][0].origin[1]) <= 1.8:
            out[-1].append(s)
        else:
            out.append([s])
    for s in spans:
        if not s.flags & SUP:
            continue
        below = [r for r in out if 0 <= r[0].origin[1] - s.origin[1] <= r[0].size]
        if below:
            min(below, key=lambda r: r[0].origin[1] - s.origin[1]).append(s)
        else:
            out.append([s])
    out.sort(key=lambda r: min(x.origin[1] for x in r if not x.flags & SUP) if any(
        not x.flags & SUP for x in r) else r[0].origin[1])
    for r in out:
        r.sort(key=lambda s: s.bbox[0])
    return out


def raw(row: Row) -> str:
    """A line's text, with a space where the glyphs leave a gap."""
    out = ''
    last: Span | None = None
    for s in row:
        if last and s.bbox[0] - last.bbox[2] > 1.2 and out and not out.endswith(' ') \
                and not s.text.startswith(' '):
            out += ' '
        out += s.text
        last = s
    return out.strip()


def untracked(row: Row) -> str | None:
    """A line set in tracked capitals (`O V E R V I EW  O F`), where the PDF puts a space between
    every letter, read by its glyph gaps instead: a gap well over the usual one between letters
    is a space between words. None when the line isn't letter-spaced."""
    tokens = raw(row).split()
    if len(tokens) < 4 or sum(len(t) == 1 for t in tokens) < 0.6 * len(tokens):
        return None
    chars = sorted((c for s in row for c in s.chars if not c.c.isspace()), key=lambda c: c.x0)
    if len(chars) < 4:
        return None
    gaps = [b.x0 - a.x1 for a, b in zip(chars, chars[1:])]
    usual = sorted(gaps)[len(gaps) // 2]
    out = chars[0].c
    for gap, c in zip(gaps, chars[1:]):
        if gap > max(2 * usual, usual + 2):
            out += ' '
        out += c.c
    return out


def is_code(row: Row, fonts: Fonts) -> bool:
    ss = [s for s in row if s.text.strip() and not is_callout(s)
          and not (s.bbox[0] < fonts.margin_x and s.font not in fonts.mono)]
    return bool(ss) and all(s.font in fonts.mono for s in ss)


def _style(s: Span, fonts: Fonts) -> str:
    if is_callout(s):
        return 'plain'
    if s.flags & SUP and s.text.strip():
        return 'sup'
    if s.font in fonts.mono:
        return 'code'
    if s.flags & ITALIC:
        return 'italic'
    if s.flags & BOLD:
        return 'bold'
    return 'plain'


def styled(row: Row, fonts: Fonts) -> list[list[str]]:
    runs: list[list[str]] = []
    last: Span | None = None
    for s in row:
        t = s.text
        style = _style(s, fonts)
        if last and s.bbox[0] - last.bbox[2] > 1.2 and runs and not runs[-1][1].endswith(' ') \
                and not t.startswith(' ') and style != 'sup':
            runs.append(['plain', ' '])
        if runs and runs[-1][0] == style:
            runs[-1][1] += t
        else:
            runs.append([style, t])
        last = s
    return runs


def _escape(t: str) -> str:
    return t.replace('\\', '\\\\').replace('*', '\\*').replace('<', '&lt;') \
        .replace('>', '&gt;').replace('`', '\\`')


_BLOCK_START = re.compile(r'^(?:([-+])(?=\s)|(\d{1,9})([.)])(?=\s)|(#{1,6})(?=\s|$))')


def escape_block_start(t: str) -> tuple[str, bool]:
    """A paragraph that begins like a list item or a heading (`- `, `+ `, `1. `, `# `) would
    render as one, so its first character is escaped. Says whether it was."""
    m = _BLOCK_START.match(t)
    if not m:
        return t, False
    if m.group(2):
        return f'{m.group(2)}\\{m.group(3)}{t[m.end():]}', True
    return f'\\{t}', True


def _code_span(t: str) -> str:
    ticks = max((len(m) for m in re.findall(r'`+', t)), default=0)
    fence = '`' * (ticks + 1)
    pad = ' ' if t.startswith('`') or t.endswith('`') else ''
    return f'{fence}{pad}{t}{pad}{fence}'


#: A URL the line ends on, which may go on at the start of the next line.
_URL_TAIL = re.compile(r'(?:https?://|www\.)\S*$')


def url_goes_on(url: str, head: str) -> bool:
    """Whether a URL that ends a line is cut off and the next line (`head`) carries on with it:
    the URL stops on a character that can't end one, or the next line starts with one that can't
    start a word (`creativecommons` / `.org/licenses`). Breaking there leaves a space in the URL,
    which no longer links."""
    if not head or head[0].isspace():
        return False
    if re.search(r'[/\-_?=&#%~:@+]$', url):
        return True
    return re.match(r'[./?#&=_~%][^\s.]', head) is not None


def prose(rr: list[Row], fonts: Fonts) -> str:
    """Lines of prose as one Markdown paragraph: line-end hyphens joined unless the PDF keeps
    that word hyphenated, URLs wrapped across lines rejoined, styles as emphasis, inline code
    and superscripts."""
    runs: list[list[str]] = []
    for row in rr:
        nxt = styled(row, fonts)
        if runs:
            last = runs[-1][1].rstrip()
            word = re.search(r'(\w+)-$', last)
            first = re.match(r'\s*(\w+)', ''.join(t for _, t in nxt)) if nxt else None
            head = ''.join(t for _, t in nxt).lstrip()
            url = _URL_TAIL.search(last)
            if url and nxt and url_goes_on(url.group(0), head):
                # A URL wrapped across lines: no space at the join, and a hyphen in it stays.
                runs[-1][1] = last
                nxt[0][1] = nxt[0][1].lstrip()
            elif word and first and not keeps_pair(word.group(1), first.group(1), fonts):
                runs[-1][1] = last[:-1]
                fonts.joins.append((word.group(1), first.group(1), False))
            elif word:
                runs[-1][1] = last
                if first:
                    fonts.joins.append((word.group(1), first.group(1), True))
            elif (last.endswith('_') or head.startswith('_')) and nxt and nxt[0][0] == runs[-1][0]:
                # An identifier wrapped at an underscore: no space at the join.
                runs[-1][1] = last
                if nxt:
                    nxt[0][1] = nxt[0][1].lstrip()
            else:
                runs.append([runs[-1][0] if nxt and nxt[0][0] == runs[-1][0] else 'plain', ' '])
        runs.extend(nxt)
    merged: list[list[str]] = []
    for style, t in runs:
        if merged and merged[-1][0] == style:
            merged[-1][1] += t
        else:
            merged.append([style, t])
    out = ''
    for style, t in merged:
        lead = ' ' if t.startswith(' ') else ''
        trail = ' ' if t.endswith(' ') else ''
        t = re.sub(' +', ' ', t.strip())
        if not t:
            out += ' '
            continue
        if style == 'code':
            t = _code_span(t)
        elif style == 'sup':
            t = '<sup>' + _escape(t) + '</sup>'
        elif style in ('italic', 'bold'):
            t = _emphasis(t, '*' if style == 'italic' else '**')
        else:
            t = _escape(t)
        out += lead + t + trail
    return re.sub(' +', ' ', out).strip()


def _emphasis(t: str, mark: str) -> str:
    """Emphasis that renders: punctuation at either end goes outside the markers, since `*`
    next to punctuation and a letter on its other side doesn't open or close."""
    m = re.fullmatch(r'([^\w*`]*)(.*?)([^\w*`]*)', t, re.S)
    if not m or not m.group(2):
        return _escape(t)
    return _escape(m.group(1)) + mark + _escape(m.group(2)) + mark + _escape(m.group(3))


def keeps_pair(left: str, right: str, fonts: Fonts) -> bool:
    pair = (left + '-' + right).lower()
    return pair in fonts.hyphenated and pair.replace('-', '') not in fonts.joined


C_LIKE = re.compile(
    r'(?m)^\s*(?:#(?:include|define|ifndef|ifdef|endif|if)\b|(?:int|char|void|ssize_t|size_t|'
    r'struct|static|typedef|return|unsigned|long|const|enum|union)\b|(?:while|if|for|switch)\s*\(|'
    r'\w+\s*\([^)]*\)\s*;\s*$)')


def language(txt: str) -> str:
    """A fence tag from the code's look: console, sh, c or text. A wrong tag is harmless."""
    if re.search(r'(?m)^\s*\$\s', txt):
        return 'console'
    if txt.startswith('#!') or re.match(r'^(gcc |make |export |cc |sudo )', txt):
        return 'sh'
    if C_LIKE.search(txt) and not re.search(r'(?m)^(NAME|SYNOPSIS|DESCRIPTION)\b', txt):
        return 'c'
    return 'text'


@dataclass
class Code:
    text: str
    fenced: str
    callouts: list[str]
    labels: list[str]
    #: The spans set as code, without labels and callouts.
    spans: list[Span] = field(default_factory=list)


def _code_line(items: list[tuple[float, float, str]], base: float, step: float) -> str:
    """One printed line of code from (left x, origin x, text) items: a code glyph each, or a
    whole span in another font. The indent is measured from the body edge in the font's advance;
    the spaces between items in the line's own advance, since a line may be set a little tighter
    or looser than the grid."""
    items.sort(key=lambda it: it[0])
    diffs = [b[1] - a[1] for a, b in zip(items, items[1:])
             if len(a[2]) == 1 and 0 < b[1] - a[1] <= step * 1.5]
    adv = statistics.median(diffs) if len(diffs) >= 3 else step
    # Indent from the glyph origin, the same x the grid reading uses. The ink's left edge
    # (a side bearing) is not on that grid, and a one-column difference becomes a flag.
    line = ' ' * max(0, round((items[0][1] - base) / step)) + items[0][2]
    for a, b in zip(items, items[1:]):
        cols = round((b[1] - a[1]) / adv) if len(a[2]) == 1 else len(a[2]) + 1
        line += ' ' * max(0, cols - len(a[2])) + b[2]
    return line.rstrip()


def make_code(rr: list[Row], fonts: Fonts, body_left: float | None = None) -> Code | None:
    """A code block on the code font's grid. Each line's indent is measured from the body edge
    (or the block's leftmost glyph, if it sets out into the margin) in the font's advance. A gap
    of more than two lines leaves a blank line. Callout markers come out of the code, and so do
    labels: spans in another font, or set in the margin in another style than the code."""
    mono = [s for r in rr for s in r if s.font in fonts.mono and s.text.strip() and not is_callout(s)]
    if not mono:
        return None
    styles = collections.Counter((s.font, round(s.size, 1)) for s in mono for _ in s.text.strip())
    code_style = styles.most_common(1)[0][0]
    edge = (body_left if body_left is not None else min(s.bbox[0] for s in mono)) - 1.5

    def is_label(s: Span) -> bool:
        same = s.font in fonts.mono and abs(s.size - code_style[1]) <= 0.2
        return s.bbox[2] < edge and not same

    code = [s for s in mono if not is_label(s) and s.font in fonts.mono]
    if not code:
        return None
    advances = [b.ox - a.ox for s in code for a, b in zip(s.chars, s.chars[1:]) if b.ox > a.ox]
    sizes = [s.size for s in code]
    step = statistics.median(advances) if advances else statistics.median(sizes) * 0.5
    left = min(c.x0 for s in code for c in s.chars if c.c != ' ')
    base = body_left if body_left is not None and body_left <= left + step / 2 else left
    size = statistics.median(sizes)
    label_rows: list[Row] = []
    callouts: list[str] = []
    out: list[str] = []
    previous: float | None = None
    for r in rr:
        y = r[0].origin[1]
        glyphs: list[tuple[float, float, str]] = []
        label: Row = []
        for s in r:
            if is_callout(s):
                callouts.append(s.text.strip())
            elif is_label(s):
                if s.text.strip():
                    label.append(s)
            elif s.font in fonts.mono:
                glyphs += [(c.x0, c.ox, c.c) for c in s.chars if c.c != ' ']
            elif s.text.strip():
                # Text in another font among the code, such as --snip--, stays in place.
                glyphs.append((s.bbox[0], s.origin[0], s.text.strip()))
        if label:
            label_rows.append(label)
        if glyphs:
            if previous is not None and y - previous > size * 2.1:
                out.append('')
            out.append(_code_line(glyphs, base, step))
            previous = y
    txt = '\n'.join(out).strip('\n')
    if not txt.strip():
        return None
    fence = '`' * max(3, max((len(v) for v in re.findall(r'`+', txt)), default=0) + 1)
    labels = [prose(label_rows, fonts)] if label_rows else []
    return Code(txt, f'{fence}{language(txt)}\n{txt}\n{fence}', callouts, labels,
                [s for r in rr for s in r if not is_callout(s) and not is_label(s)])
