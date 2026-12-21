"""x-family.open: the Hub's own resolver turns the URIs the family memory keeps for photos, albums, production boards and places into
the pages of the Photos module that show them."""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from daguerre_hoard.api import create_app
from daguerre_hoard.embeddings import FakeEmbedder
from tests.conftest import agent_headers, make_image

ROOT = Path(__file__).resolve().parent.parent
HUB = Path(os.environ.get("HOARD_HUB_DIR") or ROOT.parent / "Hoard Hub")
PORT = 18843
PHOTO = "0123456789abcdef0123456789abcdef"
PLACE = "a" * 64

# (uri, path expected under the app's address)
CASES = [
    (f"hoard://daguerre/photo/{PHOTO}", f"/photos/?photo={PHOTO}"),
    ("hoard://daguerre/album/al_1", "/photos/?album=al_1"),
    ("hoard://daguerre/board/b_1", "/photos/?board=b_1"),
    ("hoard://daguerre/board/b_1#revision:r_1", "/photos/?board=b_1&revision=r_1"),
    ("hoard://daguerre/board-revision/b_1-r_1", "/photos/?board=b_1&revision=r_1"),
    ("hoard://daguerre/board/b_1#revision:r_1/shot:s_2", "/photos/?board=b_1&revision=r_1&shot=s_2"),
    (f"hoard://daguerre/place/{PLACE}", f"/photos/?place={PLACE}"),
]
NOT_LINKED = ["hoard://daguerre/video/v_1"]

RESOLVER = r'''
import json, sys
sys.path.insert(0, sys.argv[1])
from hoard_link.hub.open_uri import declared_patterns, resolve
data = json.loads(sys.stdin.read())
family = data["manifest"].get("x-family") or {}
patterns, errors = declared_patterns(family)
apps = [{"id": data["manifest"]["id"], "name": data["manifest"]["name"], "url": "http://app.test", "state": "running",
         "launchable": True, "family": family}]
print(json.dumps({"patterns": len(patterns), "errors": errors,
                  "results": [resolve(c[0], c[1], apps) for c in data["cases"]]}))
'''


def _manifest() -> dict:
    return json.loads((ROOT / "faustus-plugin.json").read_text(encoding="utf-8"))


def _hub_resolve(tmp_path: Path, cases: list) -> dict:
    python = next((HUB / rel for rel in (".venv/Scripts/python.exe", ".venv/bin/python", "venv/Scripts/python.exe",
                                         "venv/bin/python") if (HUB / rel).is_file()), None)
    if python is None or not (HUB / "hoard_link" / "hub" / "open_uri.py").is_file():
        pytest.skip("the Hub repository (with its venv) is not next to this one; set HOARD_HUB_DIR")
    script = tmp_path / "resolve_with_hub.py"
    script.write_text(RESOLVER, encoding="utf-8")
    out = subprocess.run([str(python), str(script), str(HUB)], input=json.dumps({"manifest": _manifest(), "cases": cases}),
                         capture_output=True, text=True, timeout=120, cwd=str(tmp_path))
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout)


def test_open_patterns_are_valid_for_the_hub(tmp_path):
    declared = _manifest()["x-family"]["open"]
    assert [entry["uri"] for entry in declared] == ["hoard://daguerre/photo/{id}", "hoard://daguerre/album/{id}",
                                                   "hoard://daguerre/board/{id}", "hoard://daguerre/board/{id}",
                                                   "hoard://daguerre/board-revision/{id}-{revision}",
                                                   "hoard://daguerre/board/{id}", "hoard://daguerre/place/{id}",
                                                   "hoard://daguerre/video/{id}"]
    answer = _hub_resolve(tmp_path, [])
    assert answer["errors"] == [] and answer["patterns"] == len(declared) == 8


def test_each_uri_opens_the_page_that_shows_it(tmp_path):
    answer = _hub_resolve(tmp_path, [[u, None] for u, _ in CASES] + [[u, None] for u in NOT_LINKED])
    results = answer["results"]
    for (uri, path), res in zip(CASES, results):
        assert res["ok"] and res["exact"], (uri, res)
        assert res["url"] == "http://app.test" + path, (uri, res["url"])
    for uri, res in zip(NOT_LINKED, results[len(CASES):]):
        assert res["exact"] is False and res["url"].rstrip("/") == "http://app.test", uri


def test_the_interface_reads_the_family_addresses():
    src = ROOT / "frontend" / "src"
    app = (src / "App.tsx").read_text(encoding="utf-8")
    assert 'new URLSearchParams(location.search).get("photo")' in app
    assert 'new URLSearchParams(location.search).get("album")' in app
    assert 'new URLSearchParams(location.search).get("board")' in app
    assert 'new URLSearchParams(location.search).get("place")' in app
    assert "initialAlbumId={linkedAlbum}" in app and "placeKey={linkedPlace}" in app
    assert "api.getAlbum(initialAlbumId)" in (src / "pages" / "AlbumsPage.tsx").read_text(encoding="utf-8")
    assert "api.photosAtPlace(placeKey, offset)" in (src / "pages" / "ExactPlace.tsx").read_text(encoding="utf-8")
    assert "/photos/api/places/by-key/${encodeURIComponent(key)}" in (src / "api.ts").read_text(encoding="utf-8")
    # The Photos interface is served under /photos/ (vite base), which is where the patterns point.
    assert "base: '/photos/'" in (ROOT / "frontend" / "vite.config.ts").read_text(encoding="utf-8")


def _place_key(city, region, country) -> str:
    """The id the family memory gives a place: SHA-256 of the (city, region, country) triple as a JSON list."""
    data = json.dumps([city, region, country], ensure_ascii=False, sort_keys=True, allow_nan=False)
    return hashlib.sha256(data.encode("utf-8")).hexdigest()


def test_a_place_key_and_an_album_id_resolve_to_what_the_pages_open(tmp_path, monkeypatch):
    from daguerre_hoard.geocode import CityMatch
    from daguerre_hoard.metadata import PhotoMetadata

    monkeypatch.setattr("daguerre_hoard.library.select_embedder", lambda settings: FakeEmbedder())
    app = create_app(data_dir=tmp_path / "data", static_dir=None, port=PORT)
    with TestClient(app, base_url=f"http://127.0.0.1:{PORT}", headers=agent_headers(app)) as client:
        photos_dir = tmp_path / "invented"
        make_image(photos_dir / "a.jpg")
        root_id = client.post("/api/roots", json={"path": str(photos_dir)}).json()["id"]
        lib = app.state.library
        monkeypatch.setattr(lib.geocoder, "lookup",
                            lambda lat, lon: CityMatch(city="Barrio Inventado", region="Villaficticia", country="Nowhereland", distance_km=0))
        monkeypatch.setattr(
            "daguerre_hoard.library.extract_metadata",
            lambda path: PhotoMetadata(
                width=10, height=10, taken_at="2020-01-01T00:00:00", date_source="exif", make=None, model=None,
                lens=None, f_number=None, exposure_time=None, iso=None, focal_length=None, orientation=1,
                gps_lat=1.0, gps_lon=2.0,
            ),
        )
        job_id = client.post("/api/scan", json={"root_id": root_id}).json()["job_id"]
        deadline = time.time() + 10
        while client.get(f"/api/jobs/{job_id}").json()["status"] not in ("done", "error"):
            assert time.time() < deadline, "the scan did not finish"
            time.sleep(0.02)

        key = _place_key("Barrio Inventado", "Villaficticia", "Nowhereland")
        place = client.get(f"/api/places/by-key/{key}")
        assert place.status_code == 200, place.text
        assert place.json() == {"key": key, "city": "Barrio Inventado", "region": "Villaficticia", "country": "Nowhereland",
                                "label": "Barrio Inventado, Villaficticia, Nowhereland", "open": "Villaficticia", "count": 1}
        # `open` is the group the Places page lists and filters by.
        assert client.get("/api/places").json()["countries"]["Nowhereland"][0]["city"] == "Villaficticia"
        assert len(client.get("/api/photos", params={"place": place.json()["open"]}).json()["results"]) == 1
        assert client.get(f"/api/places/by-key/{'b' * 64}").status_code == 404
        assert client.get("/api/places/by-key/not-a-key").status_code == 404

        photo_id = client.get("/api/photos").json()["results"][0]["id"]
        assert client.get(f"/api/photos/{photo_id}").json()["id"] == photo_id
        made = client.post("/api/albums", json={"name": "Invented album", "photo_ids": [photo_id]})
        assert made.status_code == 200, made.text
        album_id = made.json()["id"]
        assert client.get(f"/api/albums/{album_id}").json()["name"] == "Invented album"


def test_place_page_matches_the_exact_triple_and_paginates(library, tmp_path):
    from tests.test_library import _index_sync

    folder = tmp_path / "synthetic"
    for name in ("a", "b", "c", "d"):
        make_image(folder / f"{name}.jpg")
    _index_sync(library, folder)
    first, second, sibling, country_only = [item["id"] for item in library.list_photos()["results"]]
    for photo_id, city in ((first, "Harbor"), (second, " Harbor "), (sibling, "Canal"), (country_only, None)):
        library.conn.execute("UPDATE photos SET city = ?, region = ?, country = ? WHERE id = ?",
                             (city, "Fictional City", "Testland", photo_id))
    library.conn.commit()

    key = _place_key("Harbor", "Fictional City", "Testland")
    page = library.photos_at_place(key, limit=1)
    more = library.photos_at_place(key, limit=1, offset=page["next_offset"])
    assert page["count"] == 2 and more["next_offset"] is None
    assert {item["id"] for item in page["results"] + more["results"]} == {first, second}

    exact_country = library.photos_at_place(_place_key(None, None, "Testland"))
    assert [item["id"] for item in exact_country["results"]] == [country_only]
