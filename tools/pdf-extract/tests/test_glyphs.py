from pdf_extract.glyphs import effective_size
from pdf_extract.glyphs import BOLD
from pdf_extract import rules


def test_effective_size_uses_the_text_matrix_when_the_font_size_is_a_point():
    # Chapter 2 of the textbook reports every glyph as 1 pt and scales it with the text matrix.
    assert effective_size(1.0, 10.1, 15.94) == 15.94
    assert effective_size(1.0, 6.5, 9.96) == 9.96


def test_effective_size_leaves_an_ordinary_font_size_alone():
    assert effective_size(8.47, 4.3, 1.0) == 8.47
    assert effective_size(11.0, 7.5, None) == 11.0


def test_effective_size_falls_back_to_the_glyph_box():
    assert effective_size(1.0, 14.0, None) == round(14.0 / 0.7, 2)


def test_matrix_scaled_headings_outrank_body_and_split_levels():
    # What ch02 looks like once sizes are the rendered ones: two heading sizes, not one level-6 pile.
    heading = effective_size(1.0, 10.0, 15.94)
    sub = effective_size(1.0, 8.0, 11.95)
    levels = rules.heading_levels({('Futura-Bold', heading): BOLD, ('Futura-Bold', sub): BOLD})
    assert levels[('Futura-Bold', heading)] == 2
    assert levels[('Futura-Bold', sub)] == 3
