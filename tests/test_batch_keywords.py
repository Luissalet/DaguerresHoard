from tests.conftest import make_image
from tests.test_library import _index_sync


def test_add_keywords_merges_existing_words_and_keeps_photos_searchable(library, tmp_path):
    folder = tmp_path / "synthetic"
    make_image(folder / "first.jpg")
    make_image(folder / "second.jpg")
    _index_sync(library, folder)
    first, second = [photo["id"] for photo in library.list_photos()["results"]]
    library.set_edits(first, {"rating": 5, "keywords": ["Costa", "Invierno"]})
    result = library.add_photo_keywords([first, second, first, "a" * 32], ["COSTA", "Amanecer"])
    assert result == {"updated": [first, second], "partial": [], "failed": ["a" * 32]}
    assert library.get_edits(first)["keywords"] == ["Costa", "Invierno", "Amanecer"]
    assert library.get_edits(first)["rating"] == 5
    assert {photo["id"] for photo in library.search("", {"text": "amanecer"})["results"]} == {first, second}
