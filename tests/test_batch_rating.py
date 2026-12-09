from tests.conftest import make_image
from tests.test_library import _index_sync


def test_batch_rating_reports_missing_photos_and_preserves_edits(library, tmp_path):
    originals = tmp_path / "originals"
    sources = [make_image(originals / name) for name in ("harbor.jpg", "ridge.jpg")]
    original_bytes = [source.read_bytes() for source in sources]
    _index_sync(library, originals)
    first, second = [photo["id"] for photo in library.list_photos()["results"]]
    library.set_edits(first, {"label": "Blue"})
    missing = "a" * 32

    result = library.rate_photos([first, missing, second, first], 4)

    assert result == {"updated": [first, second], "failed": [missing]}
    assert library.get_edits(first)["label"] == "Blue"
    assert [library.get_edits(photo)["rating"] for photo in (first, second)] == [4, 4]
    library.rate_photos([second], None)
    assert library.get_edits(second)["rating"] is None
    assert [source.read_bytes() for source in sources] == original_bytes
