"""Captions drawn on the sheets, the PDF and the video stay inside their width."""
from PIL import Image, ImageDraw

from daguerre_hoard.renders import _lines, _load_font


def test_a_caption_without_spaces_is_broken_inside_the_width():
    draw = ImageDraw.Draw(Image.new("RGB", (10, 10)))
    font = _load_font(20)
    long = "https://example.invalid/" + "palabralarguisima" * 20
    lines = _lines(draw, f"Ver {long} fin", font, 300, 99)
    assert all(draw.textlength(line, font=font) <= 300 for line in lines)
    assert "".join(lines).replace(" ", "") == f"Ver{long}fin"
    short = _lines(draw, long, font, 300, 2)
    assert len(short) == 2 and short[-1].endswith("…") and all(draw.textlength(line, font=font) <= 300 for line in short)
    assert _lines(draw, "dos palabras", font, 300, 2) == ["dos palabras"]
