from pdf_extract import donetest

PAGE = '<!-- source: x.pdf | chapter-pdf-page: {n} | full-pdf-page: {n} | book-page: {p} -->'


def chapter(body1: str, body2: str) -> str:
    return (
        '# Chapter 1: T\n\n> note\n\n## Contents\n\n- [A](#a) — p. 10\n\n'
        f'<a id="book-page-10"></a>\n{PAGE.format(n=1, p=10)}\n\n<a id="a"></a>\n\n## A\n\n{body1}\n\n'
        f'<a id="book-page-11"></a>\n{PAGE.format(n=2, p=11)}\n\n{body2}\n'
    )


REF = chapter('Text here.\n\n```c\nint x;\n```', 'More *text*.\n\n*Source margin label: Bar.*')


def test_identical_passes():
    rep = donetest.run(REF, REF, [])
    assert all(b['pass'] for b in rep.bars.values()), rep.bars


def test_inexact_code_needs_a_flag():
    cand = chapter('Text here.\n\n```c\nint  x;\n```', 'More *text*.\n\nBar')
    rep = donetest.run(cand, REF, [])
    assert not rep.bars['code']['pass']
    assert [d['kind'] for d in rep.differences] == ['code']
    rep = donetest.run(cand, REF, [donetest.Flag(1, 'code-second-extraction', 'int  x;')])
    assert rep.bars['code']['pass'] and rep.bars['flagged']['pass']


def test_heading_level_and_words():
    cand = chapter('### Text here.', 'More text. Extra. Bar')
    rep = donetest.run(cand, REF, [])
    kinds = {d['kind'] for d in rep.differences}
    assert {'heading', 'words', 'code'} <= kinds
    assert not rep.bars['headings']['pass']


def test_markers_are_stripped(tmp_path):
    (tmp_path / 'original').mkdir()
    (tmp_path / 'original' / '06-x.md').write_text('<!-- b:abcdef -->\n# T\n')
    assert donetest.chapter_text(tmp_path, '06') == '# T\n'


def test_margin_labels_count_as_text_and_dingbats_match():
    assert 'Bar' in donetest.pages_of(REF)[2]
    page = donetest.pages_of(chapter('x', 'see \u2776 here'))[2]
    assert '\u2460' in page
