from pathlib import Path

from daguerre_hoard.hoard_link import family
from tests.conftest import make_image
from tests.test_library import _index_sync


def test_file_photo_sends_the_original_and_returns_the_existing_document(library, tmp_path, monkeypatch):
    photo = make_image(tmp_path / "synthetic" / "sign.jpg")
    original = photo.read_bytes()
    _index_sync(library, photo.parent)
    photo_id = library.list_photos()["results"][0]["id"]

    def call(app, tool, arguments, *, timeout):
        assert (app, tool) == ("kafka", "doc_add_file")
        assert Path(arguments["path"]) == photo
        assert photo.read_bytes() == original
        return {"ok": True, "result": {"documents": [], "duplicate_of": "d_sample", "created": False}}

    monkeypatch.setattr(family, "call", call)
    assert library.file_photo_original(photo_id) == {
        "ok": True, "created": False, "uri": "hoard://kafka/document/d_sample",
    }
    assert photo.read_bytes() == original
