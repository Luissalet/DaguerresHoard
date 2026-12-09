from tests.conftest import make_image
from tests.test_library import _index_sync


def test_manual_caption_is_searchable_and_a_delayed_model_does_not_replace_it(library, tmp_path):
    source = make_image(tmp_path / "synthetic" / "sample.jpg")
    _index_sync(library, source.parent)
    photo_id = library.list_photos()["results"][0]["id"]

    assert library.set_photo_caption(photo_id, "  Faro invernal  ")["caption"] == "Faro invernal"
    assert not library._store_caption(photo_id, "Late generated caption", generated=True)
    assert library.search("", {"text": "invernal"})["results"][0]["id"] == photo_id
    assert library.conn.execute("SELECT photo_id FROM photos_fts WHERE photos_fts MATCH ?", ("invernal",)).fetchone()[0] == photo_id

    library.set_photo_caption(photo_id, "")
    assert not library.search("", {"text": "invernal"})["results"]
    assert library.conn.execute("SELECT photo_id FROM photos_fts WHERE photos_fts MATCH ?", ("invernal",)).fetchone() is None
