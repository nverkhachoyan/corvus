from pdf_extract import wording


def words(text: str, y: float = 100.0, x: float = 72.0) -> list[wording.Word]:
    """One printed line of words, 30 pt apart."""
    return [(x + 30 * k, y - 8, x + 30 * k + 25, y, w) for k, w in enumerate(text.split())]


PAGE = '<a id="book-page-12"></a>\n\nThe file sys-\ntem is *simple*.\n\n```c\nint  x;\n```\n'
PDF = words('The file system is simple.') + words('int x;', y=130)


def test_layout_changes_pass():
    # Joining a line-end hyphen, rejoining a paragraph, indenting code.
    new = '<a id="book-page-12"></a>\n\nThe filesystem is *simple*.\n\n```c\n    int  x;\n```\n'
    v = wording.check(PAGE, new, PDF, 0.48)
    assert v.ok and v.changed, v.reasons
    assert wording.check(PAGE, PAGE, PDF, 0.48).changed is False


def test_added_or_removed_words_fail():
    v = wording.check(PAGE, PAGE.replace('simple', 'very simple'), PDF, 0.48)
    assert not v.ok and v.reasons[0].startswith('characters added')
    v = wording.check(PAGE, PAGE.replace('The file', 'The'), PDF, 0.48)
    assert not v.ok and 'characters removed' in v.reasons[0]


def test_code_keeps_its_inner_spacing_unless_the_grid_was_flagged():
    respaced = PAGE.replace('int  x;', 'int x;')
    v = wording.check(PAGE, respaced, PDF, 0.48)
    assert v.reasons == ['spacing changed inside 1 code line(s)']
    assert wording.check(PAGE, respaced, PDF, 0.48, spacing_free=True).ok


def test_anchor_lines_and_images_stay():
    v = wording.check(PAGE, PAGE.replace('<a id="book-page-12"></a>\n\n', ''), PDF, 0.48)
    assert v.reasons == ['anchor or page lines changed']


def test_order_inside_a_block_follows_the_extractor_or_the_pdf():
    swapped = PAGE.replace('The file sys-\ntem is *simple*.', 'is *simple*. The file sys-\ntem')
    v = wording.check(PAGE, swapped, PDF, 0.48)
    assert not v.ok and 'order changed' in v.reasons[0]


def test_markup_characters_move_only_toward_the_pdf():
    # Turning emphasis into literal stars adds two `*` the PDF doesn't print.
    v = wording.check(PAGE, PAGE.replace('*simple*', '\\*simple\\*'), PDF, 0.48)
    assert not v.ok and "'*' count" in v.reasons[-1]


def test_text_may_go_into_a_figure_box_that_holds_it():
    page = '<a id="book-page-12"></a>\n\nDisk\n\nPlatter\n\nFigure 6-1: A disk\n'
    pdf = words('Disk', y=200) + words('Platter', y=220) + words('Figure 6-1: A disk', y=300)
    # Pixels at 150 dpi: the box covers y 180-230 pt.
    box = 'FIGURE: 100 375 600 480'
    new = f'<a id="book-page-12"></a>\n\n{box}\n\nFigure 6-1: A disk\n'
    v = wording.check(page, new, pdf, 72 / 150)
    assert v.ok, v.reasons
    assert v.figures and round(v.figures[0][1]) == 180
    # A box that misses the words doesn't excuse removing them.
    v = wording.check(page, new.replace(box, 'FIGURE: 100 700 600 760'), pdf, 72 / 150)
    assert not v.ok


def test_a_captioned_image_cannot_be_dropped():
    page = PAGE + '\n![Figure 6-1: A disk](../assets/ch01/fig.png)\n'
    v = wording.check(page, PAGE, PDF, 0.48)
    assert not v.ok and 'image links changed' in v.reasons


def test_an_uncaptioned_crop_may_become_the_words_in_its_box():
    crop = '![Figure on page 12](../assets/ch01/page-012.png)'
    page = f'<a id="book-page-12"></a>\n\n{crop}\n'
    pdf = words('The scanf function reads input.')
    crops = [('assets/ch01/page-012.png', (70.0, 80.0, 500.0, 120.0))]
    new = '<a id="book-page-12"></a>\n\nThe scanf function reads input.\n'
    v = wording.check(page, new, pdf, 0.48, crops=crops)
    assert v.ok, v.reasons
    # A box that misses those words does not excuse adding them.
    missed = [('assets/ch01/page-012.png', (70.0, 200.0, 500.0, 240.0))]
    v = wording.check(page, new, pdf, 0.48, crops=missed)
    assert not v.ok and v.reasons[0].startswith('characters added')


def test_page_markdown_finds_one_page():
    md = ('# T\n\n<a id="book-page-1"></a>\n<!-- source: x.pdf | chapter-pdf-page: 1 | full-pdf-page: 5 | book-page: 1 -->\n'
          '\nOne.\n\n<a id="book-page-2"></a>\n<!-- source: x.pdf | chapter-pdf-page: 2 | full-pdf-page: 6 | book-page: 2 -->\n'
          '\nTwo.\n')
    a, b = wording.page_markdown(md, 5)
    assert md[a:b] == '\nOne.\n\n'
    a, b = wording.page_markdown(md, 6)
    assert md[a:b] == '\nTwo.\n'
    assert wording.page_markdown(md, 7) is None
