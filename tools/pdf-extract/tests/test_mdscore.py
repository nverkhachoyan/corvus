from pdf_extract import mdscore


def test_analyse_finds_blocks():
    md = '# T\n\n## Sec\n\nSome `code` here.\n\n```c\nint x;\n```\n\n|a|b|\n|-|-|\n|1|2|\n\n![cap](x.png)\n'
    a = mdscore.analyse(md)
    assert a.headings == [(1, 'T'), (2, 'Sec')]
    assert a.code == ['int x;\n']
    assert a.tables == [[['a', 'b'], ['1', '2']]]
    assert a.images == 1
    assert a.inline_code == ['code']


def test_anchor_lines_are_not_text():
    a = mdscore.analyse('<a id="x"></a>\n\nWords.\n')
    assert mdscore.all_words(a) == ['words']


def test_norm_code_dedents_and_trims():
    assert mdscore.norm_code('    a  \n      b\n\n') == 'a\n  b'


def test_table_match_shape_and_f1():
    ref = [['a', 'b'], ['1', '2']]
    f1, shape, at = mdscore.table_match(ref, [[['x']], [['a', 'b'], ['1', '`2`']]])
    assert (round(f1, 3), shape, at) == (1.0, True, 1)
    f1, shape, at = mdscore.table_match(ref, [[['a b'], ['1 2']]])
    assert (f1, shape, at) == (0.0, False, -1)


def test_bag_scores():
    assert mdscore.bag_scores(['a', 'b'], ['a', 'c', 'd']) == (0.5, 1 / 3)
