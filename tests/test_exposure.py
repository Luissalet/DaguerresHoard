import base64
import hashlib
import io

import pytest
from PIL import Image, ImageCms

from daguerre_hoard.exposure import render


def test_visible_endpoints_and_mask(tmp_path):
    path = tmp_path / "levels.png"
    pixels = [(0, 40, 100, 255), (200, 80, 20, 128), (0, 255, 255, 250), (0, 0, 0, 0)]
    source = Image.new("RGBA", (4, 1))
    source.putdata(pixels)
    source.save(path)
    original = path.read_bytes()
    report, png = render(path, 1, previews=True, verify=True)
    before, after = report["before"], report["after"]
    assert before["visible"] == after["visible"] == 3
    assert before["low"] == {"r": 2, "g": 0, "b": 0, "any": 2}
    assert before["high"] == {"r": 0, "g": 1, "b": 1, "any": 1}
    assert after["high"] == {"r": 1, "g": 1, "b": 1, "any": 2}
    assert after["both"] == 1
    assert sum(after["histogram"]["r"]) == 3
    assert hashlib.sha256(png).hexdigest() == report["verified_png_sha256"]
    with Image.open(io.BytesIO(png)) as check:
        assert list(check.getchannel("A").getdata()) == [255, 128, 250, 0]
        assert check.getpixel((1, 0)) == (255, 111, 31, 128)
    with Image.open(io.BytesIO(base64.b64decode(report["previews"]["mask"]))) as mask:
        assert list(mask.getdata()) == [(0, 223, 255), (255, 73, 61), (239, 77, 255), (0, 0, 0)]
    assert path.read_bytes() == original


def test_orientation_profile_and_single_pixel_survives_reduction(tmp_path):
    path = tmp_path / "portrait.png"
    image = Image.new("RGB", (850, 997), (20, 30, 40))
    image.putpixel((849, 996), (255, 80, 90))
    exif = Image.Exif()
    exif[274] = 6
    profile = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    image.save(path, exif=exif, icc_profile=profile)
    report, png = render(path, 0, previews=True, verify=True)
    assert report["before"] == report["after"]
    assert report["before"]["high"]["any"] == 1
    with Image.open(io.BytesIO(png)) as check:
        assert check.size == (997, 850) and not check.getexif()
        assert check.getpixel((0, 849)) == (255, 80, 90)
    with Image.open(io.BytesIO(base64.b64decode(report["previews"]["mask"]))) as mask:
        assert mask.getpixel((0, mask.height - 1)) == (255, 73, 61)


def test_refuse_empty_animated_and_changed_inputs(tmp_path):
    path = tmp_path / "alpha.png"
    image = Image.new("RGBA", (2, 1))
    image.save(path)
    with pytest.raises(ValueError, match="visible"):
        render(path, 0, previews=False, verify=False)
    image.save(path, save_all=True, append_images=[Image.new("RGBA", (2, 1), "white")])
    with pytest.raises(ValueError, match="single still"):
        render(path, 0, previews=False, verify=False)
    with pytest.raises(ValueError, match="changed"):
        render(path, 0, previews=False, verify=True, expected="stale")
    with pytest.raises(ValueError, match="EV"):
        render(path, float("nan"), previews=False, verify=False)


def test_darker_copy_counts_new_black_pixels(tmp_path):
    path = tmp_path / "dark.png"
    image = Image.new("RGB", (3, 5), (1, 15, 60))
    image.save(path)
    report, png = render(path, -2, previews=False, verify=False)
    assert png is None and "previews" not in report
    assert report["before"]["low"]["any"] == 0
    assert report["after"]["low"] == {"r": 15, "g": 0, "b": 0, "any": 15}
