from pathlib import Path

from PIL import Image

from daguerre_hoard.hoard_link import fam_docs
from tests.conftest import make_image
from tests.test_library import _index_sync


def test_file_selection_pdf_preserves_page_order_and_originals(library, tmp_path, monkeypatch):
    folder = tmp_path / "synthetic"
    red = make_image(folder / "red.jpg", color=(230, 15, 15))
    blue = make_image(folder / "blue.jpg", color=(15, 15, 230))
    _index_sync(library, folder)
    ids = {Path(photo["path"]).stem: photo["id"] for photo in library.list_photos()["results"]}
    originals = [red.read_bytes(), blue.read_bytes()]
    used = []

    def file(images, *, page_size, margin_mm, output, file_result):
        assert file_result and page_size == "fit" and margin_mm == 0
        assert Path(output).parent == Path(images[0]).parent
        for path, channel in zip(images, (2, 0), strict=True):
            used.append(Path(path))
            with Image.open(path) as image:
                assert image.getpixel((40, 40))[channel] > 170
        return {"ok": True, "filed": [{"doc_id": "d_sample", "created": True}]}

    monkeypatch.setattr(fam_docs, "images_to_pdf", file)
    assert library.file_selection_pdf([ids["blue"], "a" * 32, ids["red"]], "Sample") == {
        "ok": True, "created": True, "pages": 2, "omitted": ["a" * 32], "uri": "hoard://kafka/document/d_sample",
    }
    assert not any(path.exists() for path in used)
    assert [red.read_bytes(), blue.read_bytes()] == originals
