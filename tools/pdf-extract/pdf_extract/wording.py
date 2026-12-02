"""The wording check for an agent's edit of a page (ADR-0016): layout may change, wording may not.

Ported from the research's llm_eval.py. Both versions are parsed as Markdown, so markup isn't
text, and compared without whitespace:

- the page's anchor and comment lines and its image links are all kept, in order;
- the non-space characters are the same multiset. Inside each block they keep the extractor's
  order, or the PDF's own order (prose: the PDF's text order; code: every line is text from one
  printed line, read left to right). A hyphen between letters may come or go (line-end
  hyphenation), and so may spaces (glued or split words); control characters and table rules
  aren't text;
- the characters that can be markup or text (* _ ` | \\) may change only toward the count the
  PDF page itself has;
- characters may go only into a figure box (`FIGURE: x0 y0 x1 y1`, pixels of the page image),
  and only those the PDF has inside that box;
- a code line keeps the spaces between its words, unless the extractor flagged the page's code
  grid: the extractor sets them from the font's pitch, which a page image can't beat. Its
  indent may change.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, field

from . import mdscore

FIGURE = re.compile(r'^FIGURE:\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$', re.M)
KEEP = re.compile(r'^(?:<a id=.*|<!--.*)$', re.M)
IMAGE = re.compile(r'!\[[^\]]*\]\([^)]*\)')
#: An uncaptioned crop the extractor made of a box. Its prose may replace it.
UNCATEGORIZED_CROP = re.compile(r'^!\[Figure on page \d+\]\([^)]+\)$')
AMBIG = '*_`|\\'

#: A word of the PDF page: its box in points and its text.
Word = tuple[float, float, float, float, str]
Box = tuple[float, float, float, float]
#: An uncaptioned figure crop: its asset path inside the book, and its box in points.
Crop = tuple[str, Box]


@dataclass
class Verdict:
    ok: bool
    reasons: list[str] = field(default_factory=list)
    #: The figure boxes the edit asks for, in points.
    figures: list[Box] = field(default_factory=list)
    changed: bool = False


def norm(s: str) -> str:
    """Text as the check compares it: no spaces or control characters, no table rules, no
    hyphen between letters, none of the characters that can be markup."""
    s = ''.join(c for c in s if not c.isspace() and not unicodedata.category(c).startswith('C'))
    s = re.sub(r'-{3,}', '', s)
    s = re.sub(r'(?<=\w)-(?=\w)', '', s)
    return ''.join(c for c in s if c not in AMBIG)


def pieces(md: str) -> list[str]:
    return [p for p in (norm(x) for x in mdscore.analyse(md).seq) if p]


def ambig_counts(md: str) -> Counter[str]:
    return Counter(c for c in ''.join(mdscore.analyse(md).seq) if c in AMBIG)


def pdf_order(words: list[Word]) -> tuple[str, list[str]]:
    """The PDF's text in its own order, and its printed lines (words on one baseline, by x)."""
    stream = norm(''.join(w[4] for w in words))
    rows: list[tuple[float, list[Word]]] = []
    for w in sorted(words, key=lambda w: (w[3], w[0])):
        if rows and abs(rows[-1][0] - w[3]) < 1.5:
            rows[-1][1].append(w)
        else:
            rows.append((w[3], [w]))
    lines = [norm(''.join(x[4] for x in sorted(r[1], key=lambda x: x[0]))) for r in rows]
    return stream, [line for line in lines if line]


def inner_spacing(line: str) -> tuple[str, str]:
    """A code line as the spacing rule compares it: its text, and the line without its indent."""
    stripped = line.strip()
    return norm(stripped), stripped


def _asset(target: str) -> str:
    """`../assets/ch01/page.png` → `assets/ch01/page.png`."""
    path = target.replace('\\', '/')
    while path.startswith('../') or path.startswith('./'):
        path = path[3:] if path.startswith('../') else path[2:]
    return path.lstrip('/')


def _dropped_crops(old: str, new: str) -> tuple[str | None, list[str]]:
    """Image links may only lose uncaptioned figure crops. Returns an error, or the asset
    paths that were dropped."""
    old_images, new_images = Counter(IMAGE.findall(old)), Counter(IMAGE.findall(new))
    if new_images - old_images:
        return 'image links changed', []
    dropped = list((old_images - new_images).elements())
    if any(UNCATEGORIZED_CROP.match(img) is None for img in dropped):
        return 'image links changed', []
    paths = []
    for img in dropped:
        target = re.search(r'\(([^)\s]+)', img)
        if target:
            paths.append(_asset(target.group(1)))
    return None, paths


def _in_box(word: Word, box: Box) -> bool:
    x0, y0, x1, y1 = box
    return x0 <= (word[0] + word[2]) / 2 <= x1 and y0 <= (word[1] + word[3]) / 2 <= y1


def check(old: str, new: str, words: list[Word], scale: float, spacing_free: bool = False,
          crops: list[Crop] | None = None) -> Verdict:
    """Whether `new` may replace `old`, the extracted Markdown of a page whose words the PDF
    gives. `scale` is points per pixel of the page image the agent saw. `spacing_free` lets code
    lines change their inner spacing (the page's code grid was flagged). `crops` are uncaptioned
    figure crops on the page: dropping one may put the PDF's own text from that box in its place."""
    v = Verdict(ok=True, changed=new.strip() != old.strip())
    if KEEP.findall(old) != KEEP.findall(new):
        v.reasons.append('anchor or page lines changed')
    image_error, dropped = _dropped_crops(old, new)
    if image_error:
        v.reasons.append(image_error)

    allowed: Counter[str] = Counter()
    for m in FIGURE.finditer(new):
        x0, y0, x1, y1 = (int(g) * scale for g in m.groups())
        v.figures.append((x0, y0, x1, y1))
        for word in words:
            if _in_box(word, (x0, y0, x1, y1)):
                allowed.update(norm(word[4]))
    rescued: Counter[str] = Counter()
    for path, box in crops or []:
        if path not in dropped and not any(path.endswith(p) or p.endswith(path) for p in dropped):
            continue
        for word in words:
            if _in_box(word, box):
                rescued.update(norm(word[4]))
    body = FIGURE.sub('', new)

    po, pn = pieces(old), pieces(body)
    so, sn = (re.sub(r'(?<=\w)-(?=\w)', '', ''.join(x)) for x in (po, pn))
    if so != sn:
        missing, extra = Counter(so) - Counter(sn), Counter(sn) - Counter(so)
        extra -= rescued
        if extra:
            v.reasons.append(f"characters added: {''.join(sorted(extra.elements()))[:40]!r}")
        if missing - allowed:
            v.reasons.append(f"characters removed: {''.join(sorted((missing - allowed).elements()))[:40]!r}")
        if not extra and not missing:
            stream, lines = pdf_order(words)
            code = mdscore.analyse(body).code
            code_lines = {norm(c): [norm(x) for x in c.split('\n') if norm(x)] for c in code}
            broken = [p for p in pn if p not in so and p not in stream
                      and not (p in code_lines and all(any(x in line for line in lines)
                                                       for x in code_lines[p]))]
            if broken:
                v.reasons.append(f'order changed inside {len(broken)} block(s), not as the PDF has it')

    if not spacing_free:
        spaced: dict[str, set[str]] = {}
        for block in mdscore.analyse(old).code:
            for line in block.split('\n'):
                key, kept = inner_spacing(line)
                if key:
                    spaced.setdefault(key, set()).add(kept)
        moved = 0
        for block in mdscore.analyse(body).code:
            for line in block.split('\n'):
                key, text = inner_spacing(line)
                if key in spaced and text not in spaced[key]:
                    moved += 1
        if moved:
            v.reasons.append(f'spacing changed inside {moved} code line(s)')

    pdf_ambig = Counter(c for c in ''.join(w[4] for w in words) if c in AMBIG)
    ao, an = ambig_counts(old), ambig_counts(body)
    for c in AMBIG:
        toward = abs(an[c] - pdf_ambig[c]) <= abs(ao[c] - pdf_ambig[c])
        if not toward and not (v.figures and an[c] < ao[c]):
            v.reasons.append(f'{c!r} count {ao[c]}→{an[c]} (the PDF page has {pdf_ambig[c]})')
    v.ok = not v.reasons
    return v


def page_markdown(chapter_md: str, pdf_page: int) -> tuple[int, int] | None:
    """Where one PDF page's Markdown is in a chapter: from after its page comment to the next
    page's anchor (or the end), as offsets."""
    marks = list(re.finditer(r'^<!-- source: .*?full-pdf-page: (\d+) .*?-->\n', chapter_md, re.M))
    for k, m in enumerate(marks):
        if int(m.group(1)) == pdf_page:
            end = len(chapter_md)
            if k + 1 < len(marks):
                nxt = marks[k + 1].start()
                anchor = chapter_md.rfind('\n<a id=', m.end(), nxt)
                one_line = anchor >= 0 and '\n' not in chapter_md[anchor + 1:nxt - 1]
                end = anchor + 1 if one_line else nxt
            return m.end(), end
    return None

