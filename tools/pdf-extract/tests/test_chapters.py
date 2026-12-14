import pytest

from pdf_extract.extract import (
    Chapter,
    chapter_list,
    display_chapter_title,
    humanize_slug,
    resolve_chapter_title,
    slugify,
)


def test_chapters_in_page_order_with_gaps():
    got = chapter_list([{'number': '02', 'title': 'Two', 'first': 31, 'last': 58},
                        {'number': '01', 'title': ' One ', 'first': 4, 'last': 30}], 87)
    assert got == [Chapter('01', 'One', 3, 29), Chapter('02', 'Two', 30, 57)]


def test_a_title_is_optional():
    assert chapter_list([{'number': '01', 'first': 1, 'last': 1}], 1) == [Chapter('01', '', 0, 0)]


@pytest.mark.parametrize('items, message', [
    ([], 'no chapters'),
    ([{'number': '1', 'first': 1, 'last': 2}], 'two digits'),
    ([{'number': '01', 'first': 0, 'last': 2}], 'outside 1-10'),
    ([{'number': '01', 'first': 5, 'last': 4}], 'outside 1-10'),
    ([{'number': '01', 'first': 9, 'last': 11}], 'outside 1-10'),
    ([{'number': '01', 'first': 'x', 'last': 2}], 'needs a number'),
    ([{'first': 1, 'last': 2}], 'needs a number'),
    ([{'number': '01', 'first': 1, 'last': 2}, {'number': '01', 'first': 3, 'last': 4}], 'repeat'),
    ([{'number': '01', 'first': 1, 'last': 5}, {'number': '02', 'first': 5, 'last': 6}], 'overlap'),
])
def test_bad_lists_are_refused(items, message):
    with pytest.raises(ValueError, match=message):
        chapter_list(items, 10)


@pytest.mark.parametrize('title, slug', [
    ('Café', 'cafe'),
    ('Résumé naïf', 'resume-naif'),
    ('The `stat()` Call', 'the-stat-call'),
])
def test_slugs_fold_accents(title, slug):
    assert slugify(title) == slug


def test_slug_bookmarks_read_as_titles():
    assert humanize_slug('01-core-concepts') == 'Core Concepts'
    assert humanize_slug('02-fundamentals-of-system-programming') == 'Fundamentals of System Programming'
    assert humanize_slug('04-low-level-file-i-o') == 'Low Level File I/O'
    assert humanize_slug('05-file-i-o-and-login-accounting') == 'File I/O and Login Accounting'
    assert humanize_slug('20-appendix-a-creating-libraries') == 'Appendix A: Creating Libraries'
    assert humanize_slug('21-appendix-b-unicode-and-utf-8') == 'Appendix B: Unicode and UTF-8'


def test_a_slug_yields_to_the_opener_display_title():
    assert resolve_chapter_title('01-core-concepts', 'Core Concepts') == 'Core Concepts'
    assert resolve_chapter_title('01-core-concepts', None) == 'Core Concepts'
    assert resolve_chapter_title('', 'From the page') == 'From the page'
    assert resolve_chapter_title('Already Human', 'Ignored') == 'Already Human'


def test_a_display_title_in_capitals_reads_as_a_chapter_title():
    assert display_chapter_title('6 OVERVIEW OF FILESYSTEMS AND FILES', '06') == \
        'Chapter 6: Overview of Filesystems and Files'
    assert display_chapter_title('FILE I/O AND LOGIN ACCOUNTING') == 'File I/O and Login Accounting'
    assert display_chapter_title('Core Concepts') == 'Core Concepts'
    assert resolve_chapter_title('06-overview-of-filesystems-and-files',
                                 '6 OVERVIEW OF FILES', '06') == 'Chapter 6: Overview of Files'
    # An older reading of the same capitals, letter by letter, yields to the display title.
    assert resolve_chapter_title('6 OV E R V I EW O F F I L E S', '6 OVERVIEW OF FILES', '06') == \
        'Chapter 6: Overview of Files'
