from pdf_extract.glyphs import Char, Span


def span(text: str, x: float = 100.0, y: float = 100.0, font: str = 'Body', size: float = 10.0,
         adv: float = 5.0, flags: int = 0) -> Span:
    """A span laid out at a fixed advance per character, baseline at y."""
    chars = [Char(c, x + k * adv, y - size * 0.7, x + k * adv + adv * 0.9, y, x + k * adv, y)
             for k, c in enumerate(text)]
    ink = [c for c in chars if c.c != ' ']
    return Span(text, font, size, flags, (min(c.x0 for c in ink), y - size * 0.7,
                                          max(c.x1 for c in ink), y), (ink[0].ox, y), chars)
