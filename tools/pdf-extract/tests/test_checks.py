from helpers import span

from pdf_extract import checks
from pdf_extract.glyphs import ITALIC
from pdf_extract.text import Fonts, prose, rows


def fonts(**kw) -> Fonts:
    return Fonts(mono={'Mono'}, **kw)


def mono(text: str, x: float = 100.0, y: float = 100.0) -> object:
    return span(text, x=x, y=y, font='Mono', adv=5.0)


def test_accounting_finds_glyphs_the_markdown_drops_or_adds():
    spans = [span('A list of things ')]
    assert checks.accounting(spans, 'A list of things') == (checks.Counter(), checks.Counter())
    missing, extra = checks.accounting(spans, 'A list of thing')
    assert missing == checks.Counter('s') and not extra
    # Emphasis markers aren't glyphs; escaped ones are.
    assert checks.accounting(spans, 'A *list* of things') == (checks.Counter(), checks.Counter())
    assert checks.accounting(spans, 'A list* of things')[1] == checks.Counter('*')


def test_accounting_takes_list_markers_as_markup():
    assert checks.accounting([span('• first item')], '- first item') == (checks.Counter(), checks.Counter())
    assert checks.accounting([span('2. second')], '2. second') == (checks.Counter(), checks.Counter())


def test_check_code_compares_with_pdfium_text_and_a_grid_reading():
    rr = rows([mono('if (x)', y=100), mono('return;', x=120, y=112)])
    pitch = {('Mono', 10.0): 5.0}
    good = '```c\nif (x)\n    return;\n```'
    assert checks.check_code(rr, good, fonts(), pitch, 'if (x)\nreturn;') is None
    assert 'PDFium' in checks.check_code(rr, good, fonts(), pitch, 'if (y)\nreturn;')
    bad = '```c\nif (x)\n  return;\n```'
    assert 'spacing' in checks.check_code(rr, bad, fonts(), pitch, 'if (x) return;')


def test_mono_outside_code_counts_code_font_shown_as_prose():
    spans = [span('call '), mono('stat()', x=130)]
    assert checks.mono_outside_code(spans, 'call `stat()`', fonts()) == 0
    assert checks.mono_outside_code(spans, 'call stat()', fonts()) == 6


def test_table_shape_flags_mostly_empty_columns():
    ok = '|a|b|\n|---|---|\n|1|2|\n|3|4|\n|5|6|'
    assert checks.table_shape(ok) is None
    spanned = '|a|b|c|\n|---|---|---|\n|1|2||\n|3|4||\n|5|6|x|'
    assert 'column 3' in checks.table_shape(spanned)


def test_a_dictionary_word_is_not_an_unsure_hyphen():
    f = fonts(joined={'only', 'level', 'try'})
    joins = [('co', 'herent', False), ('coun', 'try', False), ('read', 'only', False),
             ('kernel', 'level', False), ('re', 'sembles', False), ('re', 'quiring', False)]
    assert checks.unsure_hyphens(joins, f) == ['readonly', 'kernellevel']


def test_sidebar_titles_are_labels_not_sentences():
    assert checks.sidebar_title('NOTE') and checks.sidebar_title('N O T E')
    assert checks.sidebar_title('THE SCANF() FUNCTION')
    assert not checks.sidebar_title('The scanf() function reads input.')
    assert not checks.sidebar_title('INTRODUCTION')


def test_unsure_hyphens_need_a_compound_reading():
    f = fonts(hyphenated={'non-blocking'}, joined={'overlapping', 'filesystem', 'bit'})
    joins = [('file', 'system', False), ('devel', 'opers', False), ('non', 'overlapping', False),
             ('POSIX', 'compliant', False), ('multiple', 'bit', False)]
    # nonoverlapping is a dictionary word, so the line-end hyphen is ordinary hyphenation.
    assert checks.unsure_hyphens(joins, f) == ['posixcompliant', 'multiplebit']


def test_heading_skips():
    assert checks.heading_skips([(2, 'A'), (3, 'B'), (2, 'C'), (4, 'D')]) == [(4, 'D')]


def test_label_heading_and_display_code_and_columns():
    assert checks.label_heading('NOTE') and not checks.label_heading('Notes on Files')
    line = [mono('$ stty [-]'), span('switch', x=160, flags=ITALIC)]
    assert checks.display_code([line], fonts())
    assert not checks.display_code([[mono('$ ls -l')]], fonts())
    table = [[mono('ls', y=y), span('list files', x=200, y=y)] for y in (100, 112, 124)]
    assert checks.columns(table) == 3
    assert checks.columns([[span('one line of words')]]) == 0


def test_emphasis_keeps_punctuation_outside_the_markers():
    row = [span('run with ', flags=ITALIC), span('tty.c', x=150), span(', which fills', x=175, flags=ITALIC)]
    assert prose([row], fonts()) == '*run with* tty.c, *which fills*'
