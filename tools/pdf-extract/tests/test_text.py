from helpers import span

from pdf_extract.glyphs import ITALIC
from pdf_extract.text import (
    Fonts,
    escape_block_start,
    language,
    make_code,
    prose,
    rows,
    untracked,
    url_goes_on,
)


def fonts(**kw) -> Fonts:
    return Fonts(mono={'Mono'}, **kw)


def test_prose_joins_line_end_hyphen_unless_the_pdf_keeps_it():
    f = fonts(hyphenated={'well-known'}, joined={'filesystem'})
    rr = [[span('a file-')], [span('system and a well-', y=112)], [span('known one', y=124)]]
    assert prose(rr, f) == 'a filesystem and a well-known one'


def test_prose_styles_and_inline_code():
    row = [span('call ', x=100), span('stat()', x=125, font='Mono', adv=4.25),
           span(' now', x=151), span('please', x=175, flags=ITALIC)]
    assert prose([row], fonts()) == 'call `stat()` now *please*'


def test_identifier_wrapped_at_underscore_is_joined():
    rr = [[span('print', font='Mono', adv=4.25)], [span('_statx()', y=112, font='Mono', adv=4.25)]]
    assert prose(rr, fonts()) == '`print_statx()`'


def test_a_url_wrapped_across_lines_is_rejoined():
    rr = [[span('under CC BY-SA 4.0 (https://creativecommons')],
          [span('.org/licenses/by-sa/4.0/).', y=112)]]
    assert prose(rr, fonts()) == \
        'under CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/).'
    rr = [[span('see https://example.org/docs/')], [span('getting-started now', y=112)]]
    assert prose(rr, fonts()) == 'see https://example.org/docs/getting-started now'
    # A hyphen inside a URL is the URL's, not hyphenation.
    rr = [[span('at www.my-')], [span('site.org', y=112)]]
    assert prose(rr, fonts(joined={'mysite'})) == 'at www.my-site.org'


def test_a_url_that_ends_a_line_keeps_the_space_after_it():
    rr = [[span('see https://example.org')], [span('for more.', y=112)]]
    assert prose(rr, fonts()) == 'see https://example.org for more.'
    assert not url_goes_on('https://example.org.', 'Then')
    assert not url_goes_on('https://example.org', '... and')
    assert url_goes_on('https://example.org/a?', 'b=1')


def test_a_line_in_tracked_capitals_reads_by_its_glyph_gaps():
    # As the PDF has it: a space after every letter, wider gaps between words.
    def letters(word_starts: list[tuple[str, float]]) -> list:
        out = []
        for word, x in word_starts:
            for k, c in enumerate(word):
                out.append(span(c, x=x + k * 12.0, adv=10.0))
        return out
    row = letters([('OVERVIEW', 100.0), ('OF', 206.0), ('FILES', 240.0)])
    assert untracked(row) == 'OVERVIEW OF FILES'
    assert untracked([span('An ordinary line of text')]) is None


def test_rows_group_by_baseline():
    a, b, c = span('one', y=100), span('two', x=200, y=100.5), span('three', y=112)
    assert [[s.text for s in r] for r in rows([c, b, a])] == [['one', 'two'], ['three']]


def test_code_keeps_indent_and_inner_spaces():
    lines = [[span('int main(void)', x=120, y=100, font='Mono', size=8.5, adv=4.25)],
             [span('{', x=120, y=110, font='Mono', size=8.5, adv=4.25)],
             [span('x = 1;', x=120 + 4 * 4.25, y=120, font='Mono', size=8.5, adv=4.25)],
             [span('}', x=120, y=130, font='Mono', size=8.5, adv=4.25)]]
    code = make_code(lines, fonts(), body_left=120)
    assert code is not None
    assert code.text == 'int main(void)\n{\n    x = 1;\n}'
    assert code.fenced.startswith('```c\n')


def test_code_indent_follows_the_glyph_origin_not_its_ink():
    """A side bearing moves the ink left of the origin. The column is the origin."""
    shifted = span('int x;', x=120, y=100, font='Mono', size=8.5, adv=4.25)
    for ch in shifted.chars:
        ch.x0 += 2
        ch.x1 += 2
    lines = [[span('int main(void)', x=120, y=90, font='Mono', size=8.5, adv=4.25)], [shifted]]
    code = make_code(lines, fonts(), body_left=120)
    assert code is not None
    assert code.text == 'int main(void)\nint x;'


def test_code_margin_label_comes_out():
    lines = [[span('main()', x=80, y=100, font='Mono', size=8.1, adv=4.0),
              span('int x = 10;', x=120, y=100, font='Mono', size=8.5, adv=4.25)]]
    code = make_code(lines, fonts(), body_left=120)
    assert code is not None and code.text == 'int x = 10;' and code.labels == ['`main()`']


def test_language():
    assert language('$ ls -l') == 'console'
    assert language('#include <stdio.h>') == 'c'
    assert language('NAME\n  stat - display file status') == 'text'


def test_a_paragraph_that_begins_like_a_list_item_is_escaped():
    assert escape_block_start('- cleaning up the room') == ('\\- cleaning up the room', True)
    assert escape_block_start('1915. It was published') == ('1915\\. It was published', True)
    assert escape_block_start('# of files') == ('\\# of files', True)
    assert escape_block_start('-1 is an error') == ('-1 is an error', False)
    assert escape_block_start('A - B') == ('A - B', False)
