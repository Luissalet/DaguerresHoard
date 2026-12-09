from tests.conftest import make_image
from tests.test_library import _index_sync


def test_rating_search_selects_favorites_unrated_and_rejected_photos(library, tmp_path):
    folder = tmp_path / "synthetic"
    for name in ("harbor", "street", "bridge", "hill"):
        make_image(folder / f"{name}.jpg")
    _index_sync(library, folder)
    favorite, good, unrated, rejected = [item["id"] for item in library.list_photos()["results"]]
    library.rate_photos([favorite], 5)
    library.rate_photos([good], 3)
    library.rate_photos([rejected], -1)

    for value, expected in (("4", favorite), ("unrated", unrated), ("rejected", rejected)):
        result = library.search("", {"rating": value})
        assert [item["id"] for item in result["results"]] == [expected]
