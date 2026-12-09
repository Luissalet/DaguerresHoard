from pathlib import Path

from tests.conftest import make_image
from tests.test_library import _index_sync


def test_literal_search_matches_filename_caption_and_keyword_without_rank(library, tmp_path):
    folder = tmp_path / "synthetic"
    for name in ("Árbol + luz.jpg", "harbor.jpg", "canal.jpg"):
        make_image(folder / name)
    _index_sync(library, folder)
    ids = {Path(photo["path"]).stem: photo["id"] for photo in library.list_photos()["results"]}
    library._store_caption(ids["harbor"], "Niebla de mañana")
    library.set_edits(ids["canal"], {"keywords": ["Vía rápida"]})

    for query, stem in (("ÁRBOL +", "Árbol + luz"), ("DE MAÑANA", "harbor"), ("VÍA RÁPIDA", "canal")):
        result = library.search("", {"text": query})
        assert result["mode"] == "filtered_listing"
        assert [photo["id"] for photo in result["results"]] == [ids[stem]]
    assert not library.search("", {"text": "synthetic"})["results"]
