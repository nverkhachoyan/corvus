import pytest

from pdf_extract.extract import Chapter, chapter_list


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
