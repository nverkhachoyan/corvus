from helpers import span

from pdf_extract import rules
from pdf_extract.glyphs import BOLD, ITALIC


def test_mono_font_by_glyph_advance():
    mono = [span('int main(void) { return 0; }' * 3, font='Mono', adv=4.25, size=8.5)]
    body = [span('The quick brown fox jumps', font='Body')]
    for k, c in enumerate(body[0].chars):
        c.ox += k * k * 0.1  # proportional: advances vary
    assert rules.mono_fonts([mono + body]) == {'Mono'}


def test_heading_levels_rank_size_weight_slant_and_tie():
    styles = {('Futura-Bold', 12.0): BOLD, ('Futura-Oblique', 12.0): BOLD | ITALIC,
              ('Futura-Bold', 10.0): BOLD, ('Other-Bold', 10.0): BOLD}
    levels = rules.heading_levels(styles)
    assert levels[('Futura-Bold', 12.0)] == 2
    assert levels[('Futura-Oblique', 12.0)] == 3
    assert levels[('Futura-Bold', 10.0)] == levels[('Other-Bold', 10.0)] == 4


def test_hyphen_vocab_and_keep():
    hy, joined = rules.hyphen_vocab(['a well-known fact', 'the filesystem is'])
    assert rules.keeps_hyphen('well', 'known', hy, joined)
    assert not rules.keeps_hyphen('file', 'system', hy, joined)


def test_printed_pages_from_footers_with_blank_and_unnumbered():
    pages = rules.printed_pages([None] * 4, [None, 248, None, 250], [False, False, True, False])
    assert [p.printed for p in pages] == [247, 248, None, 250]
    assert [p.basis for p in pages][0] == 'inferred from the sequence'


def test_printed_page_off_the_sequence_is_a_conflict():
    pages = rules.printed_pages([None] * 4, [10, 11, 15, 13], [False] * 4)
    assert [p.printed for p in pages] == [10, 11, 12, 13]
    assert pages[2].basis == 'conflict: prints 15'


def test_printed_pages_prefer_labels():
    pages = rules.printed_pages(['10', '11'], [None, None], [False, False])
    assert [p.printed for p in pages] == [10, 11]


def test_body_lefts_by_parity():
    lines = [(0, 'Body', 120.0)] * 3 + [(1, 'Body', 80.0)] * 3 + [(1, 'Code', 60.0)] * 5
    assert rules.body_lefts(lines, 'Body') == {0: 120.0, 1: 80.0}


def test_boxes_cut_on_one_line_are_merged():
    from pdf_extract.layout import Box, merge_same_line
    a = Box('code', (120, 100, 300, 110), 0.9, 'code')
    b = Box('code', (310, 100, 420, 110), 0.8, 'code')
    c = Box('code', (120, 130, 300, 140), 0.9, 'code')
    out = merge_same_line([a, b, c])
    assert [x.bbox for x in out] == [(120, 100, 420, 110), (120, 130, 300, 140)]
