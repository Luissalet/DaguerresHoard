from tests.conftest import make_image
from tests.test_library import _index_sync


def test_album_cover_is_used_in_the_grid_and_falls_back_when_removed(library, tmp_path):
    folder = tmp_path / "synthetic"
    make_image(folder / "first.jpg")
    make_image(folder / "cover.jpg")
    _index_sync(library, folder)
    first, cover = [photo["id"] for photo in library.list_photos()["results"]]
    album_id = library.album("Harbor gallery", [first, cover])["id"]
    assert library.set_album_cover(album_id, cover)["cover_photo_id"] == cover
    assert library.list_albums()[0]["cover_thumbnail_url"] == f"/api/photos/{cover}/thumbnail"
    library.set_album_cover(album_id, None)
    assert library.list_albums()[0]["cover_thumbnail_url"] == f"/api/photos/{first}/thumbnail"
    library.set_album_cover(album_id, cover)
    assert "cover_photo_id" not in library.remove_from_album(album_id, [cover])
    assert library.list_albums()[0]["cover_thumbnail_url"] == f"/api/photos/{first}/thumbnail"
