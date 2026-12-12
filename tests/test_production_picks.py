from __future__ import annotations

from types import SimpleNamespace

import pytest
from PIL import Image, ImageDraw, ImageFilter

from daguerre_hoard.production_picks import suggest
from daguerre_hoard.library import ValidationError
from daguerre_hoard.thumbnails import thumb_path


def test_select_sharp_shot_and_keep_order(tmp_path):
    sharp = Image.new("RGB", (480, 320), "#214b62")
    draw = ImageDraw.Draw(sharp)
    for x in range(35, 430, 20):
        draw.line((x, 20, x + 24, 300), fill="#c6d9c0", width=4)
    other = Image.new("RGB", (480, 320), "#214b62")
    ImageDraw.Draw(other).ellipse((80, 40, 300, 260), fill="#c6d9c0")
    blurred = sharp.filter(ImageFilter.GaussianBlur(radius=1.6))
    for key, image in zip(["aa", "bb", "cc", "dd", "ee", "ff"], [blurred, sharp, other, sharp, blurred, sharp]):
        file = thumb_path(tmp_path, key)
        file.parent.mkdir(parents=True, exist_ok=True)
        image.save(file, quality=80)
    ratings = {"ee": 5, "ff": -1}
    lib = SimpleNamespace(
        settings=SimpleNamespace(thumbs_dir=tmp_path),
        _resolve_photo=lambda key, _: {"id": key, "video_id": None},
        _load_edits=lambda key: {"rating": ratings.get(key)},
    )
    result = suggest(lib, ["aa", "bb", "cc", "dd", "ee", "ff", "missing"])
    assert result["photo_ids"] == ["bb", "cc", "ee", "missing"]
    assert [len(g) for g in result["groups"]] == [2, 1, 3, 1]
    assert result["groups"][0][1]["reason"] == "quality"
    assert result["groups"][2][1]["reason"] == "rating"
    assert result["groups"][2][2]["reason"] == "rejected"
    assert result["groups"][3][0]["reason"] == "unmeasured"
    with pytest.raises(ValidationError):
        suggest(lib, [str(i) for i in range(251)])
