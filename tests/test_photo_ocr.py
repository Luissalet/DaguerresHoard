from pathlib import Path

from PIL import Image

from daguerre_hoard.hoard_link import fam_docs
from tests.conftest import make_image
from tests.test_library import _index_sync


def test_photo_ocr_sends_preview_and_returns_text_without_changing_original(library, tmp_path, monkeypatch):
    photo = make_image(tmp_path / "source" / "sign.jpg", size=(640, 480), orientation=6)
    original = photo.read_bytes()
    _index_sync(library, photo.parent)
    photo_id = library.list_photos()["results"][0]["id"]
    previews = []

    def read(preview, *, lang):
        assert lang == "en"
        preview = Path(preview)
        previews.append(preview)
        with Image.open(preview) as image:
            assert image.format == "JPEG" and image.size == (480, 640)
        return {"ok": True, "text": "Blue harbor"}

    monkeypatch.setattr(fam_docs, "ocr_image", read)
    assert library.read_photo_text(photo_id, "en") == {"ok": True, "text": "Blue harbor"}
    assert not previews[0].exists()
    assert photo.read_bytes() == original
