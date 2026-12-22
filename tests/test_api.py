from __future__ import annotations

import json
import time

import pytest
from PIL import Image
from fastapi.testclient import TestClient

from daguerre_hoard.api import create_app
from daguerre_hoard.embeddings import FakeEmbedder
from tests.conftest import make_image, agent_headers

PORT = 18841


@pytest.fixture()
def client(tmp_path, monkeypatch):
    # Force the fake embedder so tests never try to download CLIP.
    monkeypatch.setattr("daguerre_hoard.library.select_embedder", lambda settings: FakeEmbedder())
    app = create_app(data_dir=tmp_path / "data", static_dir=None, port=PORT)
    with TestClient(app, base_url=f"http://127.0.0.1:{PORT}", headers=agent_headers(app)) as c:
        yield c


def _wait_job(client, job_id, timeout=10.0):
    start = time.time()
    while time.time() - start < timeout:
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["status"] in ("done", "error"):
            return job
        time.sleep(0.02)
    raise TimeoutError("job did not finish")


def test_exposure_download_is_bound_to_original(client, tmp_path):
    import hashlib
    import io
    from tests.test_library import _index_sync

    lib = client.app.state.library
    root = tmp_path / "source"
    path = root / "photo.jpg"
    make_image(path)
    original = path.read_bytes()
    _index_sync(lib, root)
    photo_id = lib.list_photos()["results"][0]["id"]
    endpoint = f"/api/photos/{photo_id}/exposure"
    assert client.get(endpoint + "?ev=2.1").status_code == 400
    ev = .412345637
    result = client.get(endpoint, params={"ev": ev, "verify": True}).json()
    agent = client.post("/api/agent/photos_exposure", json={
        "photo_id": photo_id, "ev": ev, "verify": True,
    })
    assert agent.json() == result and "previews" not in result
    url = result["download_url"].removeprefix("/photos")
    response = client.get(url)
    assert response.status_code == 200 and Image.open(io.BytesIO(response.content)).format == "PNG"
    assert hashlib.sha256(response.content).hexdigest() == result["verified_png_sha256"]
    assert path.read_bytes() == original
    assert client.get(url.replace(result["source_sha256"], "0" * 64)).status_code == 400


def test_framing_uses_retained_photo_and_keeps_versioned_original(client, tmp_path):
    import io
    import zipfile
    from pathlib import Path

    from PIL import ImageOps
    from tests.test_library import _index_sync

    lib = client.app.state.library
    root = tmp_path / "frames"
    make_image(root / "other.jpg")
    image = Image.new("RGB", (800, 1600), "blue")
    image.paste("red", (0, 0, 800, 200))
    exif = Image.Exif()
    exif[274] = 6
    path = root / "rotated.jpg"
    image.save(path, exif=exif)
    original = path.read_bytes()
    _index_sync(lib, root)
    ids = {Path(row["path"]).name: row["id"] for row in lib.list_photos()["results"]}
    board = lib.create_production_board("Scenes", [ids["rotated.jpg"], ids["other.jpg"]])
    key = board["shots"][0]["key"]
    ref = {"board_id": board["id"], "key": key}
    route = f"/api/production/{board['id']}/shots/{key}"
    args = {"revision": board["revision"], "subject": [.875, 0, 1, 1]}
    report = client.post(route + "/framing", json=args).raise_for_status().json()
    assert client.post("/api/agent/photos_production_framing", json={**ref, **args}).json() == report
    assert report["choices"][-1]["subject"]["lost_pct"] == 0
    assert lib.get_production_board(board["id"]) == board
    cropped = client.post("/api/agent/photos_production_set_frame",
                          json={**ref, **args, "format": "9:16"}).raise_for_status().json()
    shot = cropped["shots"][0]
    assert "framing" not in cropped["shots"][1]
    assert shot["framing"]["box"] == [1150, 0, 1600, 800]
    assert lib.compare_production_versions(board["id"], board["revision"])["changes"][0]["kinds"] == ["framing"]
    assert client.post(route + "/frame", json={**args, "format": "1:1"}).status_code == 400
    assert client.get(route + "/frame.png", params={"revision": board["revision"]}).status_code == 404
    png = client.get(shot["frame_url"].removeprefix("/photos")).raise_for_status().content
    upright = ImageOps.exif_transpose(Image.open(io.BytesIO(original)))
    assert Image.open(io.BytesIO(png)).tobytes() == upright.crop((1150, 0, 1600, 800)).tobytes()
    assert client.get(shot["original_url"].removeprefix("/photos")).content == original == path.read_bytes()
    package = lib.export_production_board(board["id"])
    with zipfile.ZipFile(io.BytesIO(client.get(package["archive_url"].removeprefix("/photos")).content)) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        assert archive.read(manifest["shots"][0]["file"]) == original
        assert archive.read(manifest["shots"][0]["frame_file"]) == png
        assert "frame_file" not in manifest["shots"][1]
    cleared = client.post(route + "/frame", json={"revision": cropped["revision"], "format": "original"})
    assert cleared.raise_for_status().json() == board
    restored = lib.restore_production_shot(board["id"], key, cropped["revision"])
    assert restored["shots"][0]["framing"] == shot["framing"]
    changed = lib.update_production_shot(board["id"], key, photo_id=ids["other.jpg"])
    assert "framing" not in changed["shots"][0]
    assert client.get(shot["frame_url"].removeprefix("/photos")).content == png


def test_production_picks_are_optional_and_keep_ratings(client, tmp_path):
    folder = tmp_path / "candidates"
    for name in ("first", "second", "third"):
        make_image(folder / f"{name}.jpg", color=(205, 25, 30))
    root = client.post("/api/roots", json={"path": str(folder)}).json()
    _wait_job(client, client.post("/api/scan", json={"root_id": root["id"]}).json()["job_id"])
    lib = client.app.state.library
    ids = [row["id"] for row in lib.list_photos()["results"]]
    lib.set_edits(ids[0], {"rating": -1})
    lib.set_edits(ids[1], {"rating": 5})
    original = [lib.get_edits(i) for i in ids]
    payload = {"photo_ids": ids}
    ui = client.post("/api/production-picks", json=payload)
    assert ui.status_code == 200 and ui.json()["photo_ids"] == [ids[1]]
    assert client.post("/api/agent/photos_production_picks", json=payload).json() == ui.json()
    assert [lib.get_edits(i) for i in ids] == original
    assert lib.list_production_boards() == []
    assert client.post("/api/production-picks", json={"photo_ids": [ids[0], ids[0]]}).status_code == 400
    assert client.post("/api/production-picks", json={"photo_ids": [ids[0]]}).json()["photo_ids"] == []
    manual = client.post("/api/production", json={"title": "Sequence", "photo_ids": ids}).json()
    assert len(manual["shots"]) == len(ids)


def test_health(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["service"] == "daguerres-hoard"
    assert body["name"] == "Daguerre's Hoard"
    assert body["status"] == "ok"


def test_selection_export_ui_and_agent_share_real_downloads(client, tmp_path):
    folder = tmp_path / "selection-originals"
    original = make_image(folder / "export-demo.jpg", color=(25, 150, 210))
    before = original.read_bytes()
    root = client.post("/api/roots", json={"path": str(folder)}).json()
    job = client.post("/api/scan", json={"root_id": root["id"]}).json()
    assert _wait_job(client, job["job_id"])["status"] == "done"
    photo = client.get("/api/photos").json()["results"][0]
    body = {"ids": [photo["id"]], "title": "Selection export demo"}
    ui = client.post("/api/photos/export", json=body)
    assert ui.status_code == 200, ui.text
    exported = ui.json()
    assert exported["returned"] == 1 and exported["complete"]
    agent = client.post("/api/agent/photos_export", json=body)
    assert agent.status_code == 200 and agent.json()["id"] == exported["id"]
    prefix = f"/api/exports/{exported['id']}"
    gallery = client.get(prefix + "/gallery.html")
    sheet = client.get(prefix + "/contact-sheet.jpg")
    manifest = client.get(prefix + "/manifest.json")
    assert gallery.status_code == sheet.status_code == manifest.status_code == 200
    assert "data:image/jpeg;base64," in gallery.text
    assert manifest.json()["photos"][0]["id"] == photo["id"]
    assert sheet.content.startswith(b"\xff\xd8")
    assert original.read_bytes() == before


def test_reference_matching_ui_and_agent_share_outputs_preserve_originals(client, tmp_path):
    from tests.test_reference_matching import series
    lib = client.app.state.library
    paths, ids, _, _ = series(lib, tmp_path)
    before = [p.read_bytes() for p in paths]
    args = {'reference_id': ids[0], 'ids': [ids[1]], 'strength': 1}
    ui = client.post('/api/photos/match-reference', json=args)
    assert ui.status_code == 200, ui.text
    assert not any(x['tool'] == 'photos_match_reference' for x in lib.recent_agent_calls())
    agent = client.post('/api/agent/photos_match_reference', json=args)
    assert agent.status_code == 200, agent.text
    out = agent.json()
    assert client.get(out['photos'][0]['output_url']).headers['content-type'] == 'image/png'
    assert client.get(out['manifest_url']).json() == out
    assert client.get('/api/reference-matches/' + out['id'] + '/daguerre.db').status_code == 404
    assert any(x['tool'] == 'photos_match_reference' for x in lib.recent_agent_calls())
    assert [p.read_bytes() for p in paths] == before


def test_craft_engine_discovery_and_artifact_routes_are_confined(client, tmp_path):
    status = client.get("/api/craft/status")
    assert status.status_code == 200
    assert set(status.json()["engines"]) == {"layers", "develop", "photocraft", "lightcraft"}
    assert client.get("/api/craft/artifacts/../daguerre.db").status_code in (404, 400)

    artifact_id = "a" * 32
    path = tmp_path / "data" / "craft-workspace" / "exports" / f"{artifact_id}.png"
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (8, 8), "red").save(path)
    served = client.get(f"/api/craft/artifacts/{artifact_id}.png")
    assert served.status_code == 200 and served.headers["content-type"] == "image/png"
    assert client.get(f"/api/craft/artifacts/{artifact_id}.db").status_code == 404


def test_the_filters_of_a_search_count_as_the_tool_publishes_them(client, tmp_path):
    for name in ("uno", "dos"):
        path = make_image(tmp_path / name / f"{name}.jpg")
        root = client.post("/api/roots", json={"path": str(path.parent)}).json()
        _wait_job(client, client.post("/api/scan", json={"root_id": root["id"]}).json()["job_id"])
    for arguments in ({"text": "uno"}, {"root_id": 1}, {"query": "red", "text": "uno"}, {"filters": {"text": "uno"}}):
        answer = client.post("/api/agent/call", json={"name": "photos_search", "arguments": arguments, "caller": "t"})
        assert answer.status_code == 200, answer.text
        found = answer.json()
        assert [p["path"].rsplit("uno", 1)[-1] for p in (found.get("result") or found)["results"]] == [".jpg"], arguments


def test_agent_export_serves_real_artifacts_and_is_audited(client, tmp_path):
    path = make_image(tmp_path / "export-originals" / "red.jpg")
    root = client.post("/api/roots", json={"path": str(path.parent)}).json()
    _wait_job(client, client.post("/api/scan", json={"root_id": root["id"]}).json()["job_id"])
    photo = client.post("/api/agent/photos_search", json={"query": "red"}).json()["results"][0]
    out = client.post("/api/agent/photos_export", json={"ids": [photo["id"]], "title": "Local collection"})
    assert out.status_code == 200, out.text
    export = out.json()
    gallery = client.get(f"/api/exports/{export['id']}/gallery.html")
    assert gallery.status_code == 200 and "data:image/jpeg;base64" in gallery.text
    manifest = client.get(f"/api/exports/{export['id']}/manifest.json").json()
    assert manifest["photos"][0]["path"] == str(path.resolve())
    assert "photos_export" in {x["tool"] for x in client.get("/api/agent-calls").json()}
    assert client.get(f"/api/exports/{export['id']}/daguerre.db").status_code == 404


def test_compositor_preflight_http_and_agent_routes(client, tmp_path):
    from tests.test_compositor import make_comp
    source = tmp_path / "source.comp"
    manifest = make_comp(source)
    body = {"source_path": str(source), "preflight_only": True}
    assert client.post("/api/craft/import-compositor", json=body).json()["status"] == "ready"
    result = client.post("/api/agent/craft_import_compositor", json=body)
    assert result.status_code == 200 and result.json()["status"] == "ready"
    assert client.get("/api/agent-calls").json()[0]["tool"] == "craft_import_compositor"
    manifest["layers"][0]["adjustment"] = {"kind": "Exposure"}
    (source / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    assert client.post("/api/agent/craft_import_compositor", json={"source_path": str(source)}).json()["status"] == "blocked"
    artifact_id = "b" * 32
    receipt = tmp_path / "data" / "craft-workspace" / "exports" / f"{artifact_id}.json"
    receipt.parent.mkdir(parents=True, exist_ok=True)
    receipt.write_text('{"status":"imported"}', encoding="utf-8")
    assert client.get(f"/api/craft/artifacts/{artifact_id}.json").json()["status"] == "imported"


@pytest.mark.craft_integration
def test_craft_http_routes_run_native_photo_workflows_without_mutating_root(client, tmp_path):
    import hashlib, os
    from pathlib import Path
    if os.environ.get('DAGUERRE_NATIVE_TESTS') != '1': pytest.skip('enable real incorporated engine HTTP integration')
    status = client.get('/api/craft/status').json()['engines']
    assert status['photocraft']['available'] and status['lightcraft']['available']
    original = make_image(tmp_path / 'craft-originals' / 'source.png', color=(49, 92, 126))
    before = hashlib.sha256(original.read_bytes()).hexdigest()
    root = client.post('/api/roots', json={'path': str(original.parent)}).json()
    job = client.post('/api/scan', json={'root_id': root['id']}).json()['job_id']; _wait_job(client, job)
    photo = client.post('/api/agent/photos_search', json={'query': 'synthetic'}).json()['results'][0]
    layered = client.post('/api/craft/from-photo', json={'photo_id': photo['id']})
    assert layered.status_code == 200, layered.text
    assert Path(layered.json()['native_path']).is_file() and Path(layered.json()['preview_path']).is_file()
    developed = client.post('/api/craft/develop', json={'photo_id': photo['id'], 'exposure': 0.7})
    assert developed.status_code == 200, developed.text
    assert Path(developed.json()['output_path']).is_file() and developed.json()['original_modified'] is False
    assert hashlib.sha256(original.read_bytes()).hexdigest() == before

def test_guard_rejects_bad_host(client):
    resp = client.get("/api/health", headers={"host": "evil.example.com"})
    assert resp.status_code == 403
    assert resp.json() == {"error": "Only local access is allowed."}   # the shared guard's envelope


def test_guard_checks_the_port_and_opens_lan_names_from_the_environment(tmp_path, monkeypatch):
    monkeypatch.setenv("DAGUERRE_ALLOWED_HOSTS", "photos.lan, *.ts.net")
    monkeypatch.setattr("daguerre_hoard.library.select_embedder", lambda settings: FakeEmbedder())
    app = create_app(data_dir=tmp_path / "data", static_dir=None, port=PORT)
    with TestClient(app, base_url=f"http://127.0.0.1:{PORT}") as c:
        assert c.get("/api/health", headers={"host": "photos.lan"}).status_code == 200
        assert c.get("/api/health", headers={"host": "nas.tailnet-1.ts.net"}).status_code == 200
        assert c.get("/api/health", headers={"host": "127.0.0.1:9"}).status_code == 403     # another port
        assert c.get("/api/health", headers={"host": "evil.example.com"}).status_code == 403


def test_guard_refuses_being_embedded_in_a_frame_of_another_site(client):
    frame = {"sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe"}
    assert client.get("/api/library", headers=frame).status_code == 403
    nav = {"sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document"}
    assert client.get("/api/library", headers=nav).status_code == 200


def test_guard_rejects_cross_site_write(client):
    resp = client.post(
        "/api/albums",
        json={"name": "x", "photo_ids": []},
        headers={"sec-fetch-site": "cross-site"},
    )
    assert resp.status_code == 403
    assert resp.json()["error"] == "Cross-site requests are not allowed."


def test_guard_rejects_cross_origin_write(client):
    resp = client.post(
        "/api/albums",
        json={"name": "x", "photo_ids": []},
        headers={"origin": "http://evil.example.com"},
    )
    assert resp.status_code == 403


def test_guard_allows_same_origin_write(client):
    resp = client.post(
        "/api/albums",
        json={"name": "x", "photo_ids": []},
        headers={"origin": f"http://127.0.0.1:{PORT}"},
    )
    assert resp.status_code == 200


def test_plain_get_navigation_always_works(client):
    # A top-level navigation from "any browser tab" (cross-site, mode navigate) must never be blocked; a cross-site
    # fetch() of the same URL is (the shared guard's stricter rule); requests without Fetch Metadata pass.
    nav = {"sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document"}
    assert client.get("/api/health", headers=nav).status_code == 200
    assert client.get("/api/health", headers={"sec-fetch-site": "cross-site", "sec-fetch-mode": "cors"}).status_code == 403
    assert client.get("/api/health").status_code == 200


def test_add_root_rejects_relative_path(client):
    resp = client.post("/api/roots", json={"path": "relative/path"})
    assert resp.status_code == 400
    assert resp.json()["error"] == "invalid_argument"


def test_index_and_agent_search_flow(client, tmp_path):
    photos_dir = tmp_path / "srcphotos"
    make_image(photos_dir / "red.jpg", color=(220, 30, 30))
    make_image(photos_dir / "green.jpg", color=(30, 200, 30))

    root_resp = client.post("/api/roots", json={"path": str(photos_dir)})
    assert root_resp.status_code == 200
    root_id = root_resp.json()["id"]

    scan_resp = client.post("/api/scan", json={"root_id": root_id})
    job = _wait_job(client, scan_resp.json()["job_id"])
    assert job["status"] == "done"

    lib_resp = client.get("/api/library")
    assert lib_resp.json()["photo_count"] == 2

    search_resp = client.post(
        "/api/agent/photos_search",
        json={"query": "a red square", "limit": 5, "contact_sheet": True},
    )
    assert search_resp.status_code == 200
    body = search_resp.json()
    assert body["returned"] >= 1
    assert body["results"][0]["path"].endswith("red.jpg")
    assert body["contact_sheet_jpeg_base64"]

    photo_id = body["results"][0]["id"]
    describe_resp = client.post("/api/agent/photos_describe", json={"photo_id": photo_id, "caption": False})
    assert describe_resp.status_code == 200
    assert describe_resp.json()["id"] == photo_id

    thumb_resp = client.get(f"/api/photos/{photo_id}/thumbnail")
    assert thumb_resp.status_code == 200
    assert thumb_resp.headers["content-type"] == "image/webp"

    album_resp = client.post("/api/agent/photos_album", json={"name": "Reds", "photo_ids": [photo_id]})
    assert album_resp.status_code == 200
    assert album_resp.json()["photos"][0]["id"] == photo_id

    calls = client.get("/api/agent-calls").json()
    tools_called = {c["tool"] for c in calls}
    assert "photos_search" in tools_called
    assert "photos_describe" in tools_called
    assert "photos_album" in tools_called

    # A4 (live report): agent results carried a relative `thumbnail_url`
    # (~60 characters) no agent can use; UI routes still need it.
    assert "thumbnail_url" not in json.dumps(search_resp.json())
    assert "thumbnail_url" not in json.dumps(describe_resp.json())
    assert "thumbnail_url" not in json.dumps(album_resp.json())
    ui_search_resp = client.post("/api/search", json={"query": "a red square", "limit": 5})
    assert "thumbnail_url" in json.dumps(ui_search_resp.json())


def test_agent_search_has_no_bare_count_and_ui_search_gets_note_codes(client, tmp_path):
    # B2 (re-walk): `count` (every ranked photo) was kept next to
    # `returned`/`indexed_total`, so a default agent search still said
    # count=262 -- the number a model quoted as "I found 87 photos".
    # A9 (re-walk): the UI showed the agent's English notes verbatim in
    # the Spanish UI; it now gets stable codes to translate instead.
    photos_dir = tmp_path / "srcphotos"
    make_image(photos_dir / "red.jpg", color=(220, 30, 30))
    make_image(photos_dir / "green.jpg", color=(30, 200, 30))
    root_id = client.post("/api/roots", json={"path": str(photos_dir)}).json()["id"]
    _wait_job(client, client.post("/api/scan", json={"root_id": root_id}).json()["job_id"])

    agent = client.post("/api/agent/photos_search", json={"query": "a red square", "limit": 1}).json()
    assert "count" not in agent
    assert agent["returned"] == 1 and agent["indexed_total"] == 2
    assert "note_codes" not in agent and agent["note"]
    similar = client.post("/api/agent/photos_similar", json={"photo_id": agent["results"][0]["id"]}).json()
    assert "count" not in similar and "note_codes" not in similar

    ui = client.post("/api/search", json={"query": "a cat", "limit": 5}).json()
    assert "fallback_model" in ui["note_codes"]
    assert "no_colour_word" in ui["note_codes"]


def test_agent_duplicates_are_summarised_for_a_small_context(client, tmp_path):
    # A4 (live report): photos_duplicates(kind="near") at the default
    # limit=10 returned ~8.6k tokens because every member of every group
    # carried its full record (width, height, thumbnail_url, ...).
    import shutil

    photos_dir = tmp_path / "photos"
    original = make_image(photos_dir / "a.jpg", color=(200, 20, 20))
    shutil.copy(original, photos_dir / "b.jpg")
    shutil.copy(original, photos_dir / "c.jpg")
    root_id = client.post("/api/roots", json={"path": str(photos_dir)}).json()["id"]
    job_id = client.post("/api/scan", json={"root_id": root_id}).json()["job_id"]
    _wait_job(client, job_id)

    agent_resp = client.post("/api/agent/photos_duplicates", json={"kind": "exact", "limit": 5})
    assert agent_resp.status_code == 200
    group = agent_resp.json()["groups"][0]
    assert "keeper_path" in group and "photos" not in group
    assert "photo_ids" not in group  # only on request
    assert group["count"] == 3
    assert len(group["other_paths"]) <= 3

    with_ids = client.post(
        "/api/agent/photos_duplicates", json={"kind": "exact", "limit": 5, "include_ids": True}
    ).json()["groups"][0]
    assert len(with_ids["photo_ids"]) == 3

    ui_resp = client.post("/api/duplicates", json={"kind": "exact", "limit": 5}).json()["groups"][0]
    assert "photos" in ui_resp and len(ui_resp["photos"]) == 3  # UI keeps full detail for rendering

    # A3 (re-walk): near groups can join different photos; the agent is
    # told the total is an upper bound, exact groups need no such caveat.
    near = client.post("/api/agent/photos_duplicates", json={"kind": "near"}).json()
    assert "upper bound" in near["note"]
    assert "note" not in agent_resp.json()


def test_owner_removes_a_photo_from_an_album_and_keeps_the_file(client, tmp_path):
    # A6 (live report): the album view could only delete the whole album;
    # the UI's "Select photos" -> "Remove N photos" goes through this route.
    photos_dir = tmp_path / "albumphotos"
    first = make_image(photos_dir / "a.jpg", color=(200, 20, 20))
    make_image(photos_dir / "b.jpg", color=(20, 200, 20))
    root_id = client.post("/api/roots", json={"path": str(photos_dir)}).json()["id"]
    _wait_job(client, client.post("/api/scan", json={"root_id": root_id}).json()["job_id"])
    ids = [p["id"] for p in client.get("/api/photos").json()["results"]]
    album = client.post("/api/albums", json={"name": "Rodaje", "photo_ids": ids}).json()
    assert album["photo_count"] == 2

    after = client.post(f"/api/albums/{album['id']}/remove", json={"photo_ids": [ids[0]]}).json()
    assert after["photo_count"] == 1
    assert first.exists() and (photos_dir / "b.jpg").exists()  # only the album entry goes
    assert client.get("/api/photos").json()["count"] == 2


def test_places_endpoint_groups_by_country_and_city(client, tmp_path, monkeypatch):
    from daguerre_hoard.geocode import CityMatch

    photos_dir = tmp_path / "geophotos"
    make_image(photos_dir / "a.jpg")
    root_id = client.post("/api/roots", json={"path": str(photos_dir)}).json()["id"]

    app = client.app
    lib = app.state.library
    monkeypatch.setattr(lib.geocoder, "lookup", lambda lat, lon: CityMatch(city="Madrid", region=None, country="Spain", distance_km=0))
    from daguerre_hoard.metadata import PhotoMetadata

    monkeypatch.setattr(
        "daguerre_hoard.library.extract_metadata",
        lambda path: PhotoMetadata(
            width=10, height=10, taken_at="2020-01-01T00:00:00", date_source="exif", make=None, model=None,
            lens=None, f_number=None, exposure_time=None, iso=None, focal_length=None, orientation=1,
            gps_lat=40.4, gps_lon=-3.7,
        ),
    )
    job_id = client.post("/api/scan", json={"root_id": root_id}).json()["job_id"]
    _wait_job(client, job_id)

    places = client.get("/api/places").json()
    assert "Spain" in places["countries"]
    assert places["countries"]["Spain"][0]["city"] == "Madrid"


def test_agent_describe_not_found_returns_404(client):
    resp = client.post("/api/agent/photos_describe", json={"photo_id": "0" * 32})
    assert resp.status_code == 404
    assert resp.json()["error"] == "not_found"


def test_agent_add_folder_rejects_relative_path(client):
    resp = client.post("/api/agent/photos_add_folder", json={"path": "not/absolute"})
    assert resp.status_code == 400
    assert resp.json()["error"] == "invalid_argument"


def test_no_ui_page_when_frontend_not_built(tmp_path, monkeypatch):
    monkeypatch.setattr("daguerre_hoard.library.select_embedder", lambda settings: FakeEmbedder())
    app = create_app(data_dir=tmp_path / "data2", static_dir=None, port=PORT)
    with TestClient(app, base_url=f"http://127.0.0.1:{PORT}", headers=agent_headers(app)) as c:
        resp = c.get("/")
        assert resp.status_code == 200
        assert "npm run build" in resp.text


def test_album_related_resolves_the_title_from_the_album(client, monkeypatch):
    from daguerre_hoard.hoard_link import fam_related

    album = client.post("/api/albums", json={"name": "Lunar Harbor"}).json()
    uri = f"hoard://daguerre/album/{album['id']}"
    captured = []
    def related(**request):
        captured.append(request)
        return {"ok": True, "items": []}

    monkeypatch.setattr(fam_related, "related", related)
    result = client.get("/api/family/related", params={"uri": uri, "title": "Ignored title"})
    assert result.json() == {"ok": True, "items": []}
    assert captured == [{"uri": uri, "title": "Lunar Harbor", "scope": {"sphere": "personal"},
                         "exclude_app": "daguerre", "timeout_s": 4}]
    assert client.get("/api/family/uri-links.js").status_code == 200


def test_photo_related_uses_indexed_metadata_and_preserves_a_result_fragment(client, tmp_path, monkeypatch):
    from daguerre_hoard.hoard_link import fam_related
    from tests.test_library import _index_sync

    source = make_image(tmp_path / "synthetic" / "lunar_harbor.jpg")
    library = client.app.state.library
    _index_sync(library, source.parent)
    photo_id = library.list_photos()["results"][0]["id"]
    library.set_photo_caption(photo_id, "Harbor crane")
    library.set_edits(photo_id, {"keywords": ["Moon survey"]})

    def related(**request):
        assert request["title"] == "lunar harbor"
        assert request["text"] == "Harbor crane Moon survey"
        assert request["uri"] == f"hoard://daguerre/photo/{photo_id}"
        return {"ok": True, "items": [{"uri": "hoard://fixture/document/sample", "locator": "page:3"}]}

    monkeypatch.setattr(fam_related, "related", related)
    result = client.get("/api/family/related", params={"uri": f"hoard://daguerre/photo/{photo_id}"})
    assert result.json()["items"][0]["uri"] == "hoard://fixture/document/sample#page%3A3"


def test_save_album_order_keeps_members_and_leaves_existing_cover(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-order"
    for index in range(3):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    ids = [row["id"] for row in library.list_photos()["results"]]
    album = library.album("Sample sequence", ids)
    album_id = album["id"]
    original = [row["id"] for row in album["photos"]]
    client.put(f"/api/albums/{album_id}/cover", json={"photo_id": original[0]}).raise_for_status()

    result = client.put(f"/api/albums/{album_id}/order", json={"photo_ids": [original[-1], "0" * 32]}).raise_for_status().json()

    assert [row["id"] for row in result["photos"]] == [original[-1], *original[:-1]]
    assert result["cover_photo_id"] == original[0]
    assert client.get(f"/api/albums/{album_id}").json() == result


def test_publish_photo_sends_searchable_text_and_stable_address(client, tmp_path, monkeypatch):
    from daguerre_hoard.hoard_link import fam_know
    from tests.test_library import _index_sync

    source = make_image(tmp_path / "synthetic-publication" / "sample_harbor.jpg")
    library = client.app.state.library
    _index_sync(library, source.parent)
    photo_id = library.list_photos()["results"][0]["id"]
    library.set_photo_caption(photo_id, "Harbor crane")
    library.set_edits(photo_id, {"keywords": ["Moon survey"]})
    uri = f"hoard://daguerre/photo/{photo_id}"
    sent = []

    def remember(item, **options):
        sent.append(item)
        return {"ok": False, "queued": True}

    monkeypatch.setattr(fam_know, "remember", remember)
    result = client.post(f"/api/photos/{photo_id}/publication").raise_for_status().json()

    assert result == {"uri": uri, "ok": False, "queued": True}
    assert sent == [{
        "uri": uri, "title": "sample harbor", "text": "Harbor crane Moon survey",
        "scope": {"sphere": "personal"}, "by_app": "daguerre", "kind": "entity",
        "source": {"uri": uri, "record_type": "photos"}, "meta": {"entity_type": "photo"},
    }]


def test_rename_album_keeps_address_cover_and_photos(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    source = make_image(tmp_path / "synthetic-rename" / "sample.jpg")
    _index_sync(library, source.parent)
    photo_id = library.list_photos()["results"][0]["id"]
    album_id = library.album("Sample trip", [photo_id])["id"]
    route = f"/api/albums/{album_id}"
    client.put(route + "/cover", json={"photo_id": photo_id}).raise_for_status()
    before = library.album_reference(album_id)

    result = client.patch(route, json={"name": "  Sample   excursion  "}).raise_for_status().json()

    assert result["id"] == album_id
    assert result["name"] == "Sample excursion"
    assert result["cover_photo_id"] == photo_id
    assert [row["id"] for row in result["photos"]] == [photo_id]
    assert library.album_reference(album_id)["uri"] == before["uri"]
    assert client.get("/api/albums", params={"q": "excursion"}).json()[0]["id"] == album_id


def test_duplicate_album_retains_order_and_has_independent_membership(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-copy"
    for index in range(2):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    ids = [row["id"] for row in library.list_photos()["results"]]
    source_id = library.album("Sample folio", ids)["id"]
    library.set_album_cover(source_id, ids[1])
    library.set_album_order(source_id, ids)

    copy = client.post(f"/api/albums/{source_id}/copy", json={"name": "Sample variant"}).raise_for_status().json()

    assert copy["id"] != source_id
    assert copy["cover_photo_id"] == ids[1]
    assert [row["id"] for row in copy["photos"]] == ids
    library.remove_from_album(copy["id"], [ids[0]])
    assert [row["id"] for row in library.get_album(source_id)["photos"]] == ids


def test_import_document_appends_pages_and_keeps_source_links(client, tmp_path, monkeypatch):
    from pathlib import Path

    from daguerre_hoard.hoard_link import fam_docs
    from tests.test_library import _index_sync

    library = client.app.state.library
    original = make_image(tmp_path / "synthetic-album" / "sample.jpg")
    _index_sync(library, original.parent)
    photo_id = library.list_photos()["results"][0]["id"]
    existing = library.album("Sample folio", [photo_id])
    album_id = existing["id"]

    def render(document_id, **options):
        pages = [make_image(tmp_path / "rendered" / f"{document_id}_p{n}.png", fmt="PNG") for n in (1, 2)]
        return {"ok": True, "paths": [str(path) for path in reversed(pages)], "pages": 2}

    monkeypatch.setattr(fam_docs, "pdf_to_images", render)
    addresses = ["hoard://kafka/document/sample-one", "hoard://kafka/document/sample-two"]
    for uri in [*addresses, addresses[0]]:
        receipt = client.post("/api/albums/document-import", json={
            "uri": uri, "album_id": album_id,
        }).raise_for_status().json()
        job = _wait_job(client, receipt["job_id"])
        assert job["stats"]["album_id"] == album_id

    result = client.get(f"/api/albums/{album_id}").raise_for_status().json()
    assert [row["uri"] for row in result["source_documents"]] == addresses
    assert result["photos"][0]["id"] == photo_id
    assert [Path(row["path"]).name for row in result["photos"][1:]] == [
        "page-00000001.png", "page-00000002.png", "page-00000001.png", "page-00000002.png",
    ]


def test_photo_list_pages_inside_the_selected_root(client, tmp_path):
    from pathlib import Path

    from tests.test_library import _index_sync

    library = client.app.state.library
    trip = tmp_path / "synthetic-trip"
    other_trip = tmp_path / "synthetic-trip-extra"
    make_image(trip / "first.jpg")
    make_image(trip / "second.jpg")
    make_image(other_trip / "third.jpg")
    _index_sync(library, trip)
    _index_sync(library, other_trip)
    root = next(root for root in library.list_roots() if Path(root["path"]) == trip)
    params = {"root_id": root["id"], "limit": 1}

    first = client.get("/api/photos", params=params).raise_for_status().json()
    second = client.get("/api/photos", params={**params, "offset": first["next_offset"]}).raise_for_status().json()

    assert {Path(row["path"]).name for row in first["results"] + second["results"]} == {"first.jpg", "second.jpg"}
    assert second["next_offset"] is None


def test_production_board_retains_order_originals_and_prior_shot_revision(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-board"
    for index in range(3):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    ids = [row["id"] for row in library.list_photos()["results"]]
    library.set_photo_caption(ids[1], "Sample caption")
    original = client.post("/api/production", json={"title": "Sample board", "photo_ids": [ids[2], ids[1], ids[0]]}).raise_for_status().json()
    path = f"/api/production/{original['id']}"
    shot = original["shots"][1]

    assert shot["caption"] == "Sample caption"
    photo = library.get_production_board(original["id"])["shots"][1]
    assert photo["source"]["uri"].endswith(ids[1])
    preview = client.get(shot["preview_url"].removeprefix("/photos")).raise_for_status().content
    result = client.patch(path + "/shots/" + shot["key"], json={"photo_id": ids[0]}).raise_for_status().json()

    assert result["revision"] != original["revision"]
    assert result["shots"][0] == {**original["shots"][0], "preview_url": result["shots"][0]["preview_url"],
                                  "original_url": original["shots"][0]["original_url"].replace(original["revision"], result["revision"]),
                                  "ref": result["shots"][0]["ref"]}
    assert result["shots"][1]["key"] == shot["key"]
    assert result["shots"][1]["source"]["uri"].endswith(ids[0])
    assert client.get(path, params={"revision": original["revision"]}).json() == original
    assert client.get(shot["preview_url"].removeprefix("/photos")).content == preview


def test_stills_delivery_preserves_order_and_replays_its_album_receipt(client, tmp_path, monkeypatch):
    from hashlib import sha256

    from daguerre_hoard.production_delivery import family

    files = [make_image(tmp_path / f"synthetic-still-{index}.jpg") for index in (1, 2)]
    frames = [{
        "source": {"uri": "hoard://prospero/production/sample", "locator": f"time:{index}", "revision": "r1"},
        "at_ms": index * 100,
        "image": {"file": {"uri": f"hoard://atlas/file/{index}", "revision": "a1"}, "mime": "image/jpeg",
                  "sha256": sha256(path.read_bytes()).hexdigest(), "size_bytes": path.stat().st_size},
    } for index, path in enumerate(files, 1)]
    envelope = {"v": 1, "request_id": "sample-receive", "flow_id": "sample-flow",
                "origin": frames[0]["source"], "scope": {"sphere": "personal"},
                "project": {"uri": "hoard://atlas/project/sample", "revision": "p1"},
                "payload": {"album_title": "Sample stills", "frames": frames[::-1]}}

    def atlas(app, tool, args):
        path = files[int(args["file_id"]) - 1]
        assert app == "atlas"
        result = {"filename": path.name} if tool == "atlas_file_download" else {"file": {"revision": "a1", "path": str(path)}}
        return {"ok": True, "result": result}

    monkeypatch.setattr(family, "call", atlas)
    route = "/api/family/stills"
    first = client.post(route, json=envelope).raise_for_status().json()
    if first["status"] == "pending":
        _wait_job(client, first["job_id"])
    receipt = client.get("/api/stills-delivery", params={"request_id": envelope["request_id"]}).json()

    assert receipt["status"] == "done"
    assert client.post(route, json=envelope).json() == receipt
    updated = {**envelope, "flow_id": "different"}
    assert client.post(route, json=updated).json()["code"] == "request_mismatch"
    album_id = receipt["result"]["uri"].rsplit("/", 1)[-1]
    album = client.get(f"/api/albums/{album_id}").raise_for_status().json()
    assert [frame["at_ms"] for frame in album["frames"]] == [200, 100]
    assert [frame["source"]["locator"] for frame in album["frames"]] == ["time:2", "time:1"]
    assert album["still_delivery"] == receipt and receipt["details"]["origin"] == envelope["origin"]
    board = client.post("/api/production", json={"title": "Sample board", "album_id": album_id,
        "photo_ids": [frame["photo_id"] for frame in album["frames"]]}).raise_for_status().json()
    assert board["source_project"] == envelope["project"]
    assert len(client.get("/api/albums").json()) == 1


def test_production_sends_keep_confirmed_uses_when_a_shot_is_replaced(client, tmp_path, monkeypatch):
    from base64 import b64decode
    from hashlib import sha256

    from daguerre_hoard.production_delivery import family
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-send"
    for index in range(4):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    ids = [row["id"] for row in library.list_photos()["results"]]
    board = library.create_production_board("Sample delivery", [ids[2], ids[1], ids[0]])
    calls = []

    def fixture(app, tool, args):
        if tool == "atlas_file_upload":
            assert app == "atlas" and len(b64decode(args["data"])) == args["size"]
            digest = sha256(b64decode(args["data"])).hexdigest()
            return {"ok": True, "result": {"file": {"uri": "hoard://atlas/file/" + digest, "revision": digest}}}
        calls.append((app, tool, args))
        if app == "seurat":
            return {"ok": True, "result": {"status": "pending", "request_id": args["request_id"], "job_id": "sample-job"}}
        ref = {"uri": f"hoard://{app}/sample/result", "locator": "slice:2", "revision": "r3"}
        details = {"uses": [{"position": 2, "label": "Sample shot", "ref": ref}]} if app == "prospero" else {}
        return {"ok": True, "result": {"status": "done", "request_id": args["request_id"],
                                       "result": ref, "outputs": [], "details": details}}

    monkeypatch.setattr(family, "call", fixture)
    shared = {"project": {"uri": "hoard://atlas/project/sample", "revision": "p1"}, "scope": {"sphere": "personal"}}
    path = f"/api/production/{board['id']}"
    old_shot = board["shots"][1]
    with_style = {**shared, "target": "prospero", "style": old_shot["ref"]}
    result = client.post(path + "/send", json=with_style).raise_for_status().json()
    assert client.post(path + "/send", json=with_style).json() == result
    assert len(calls) == 1
    assert [shot["source"] for shot in calls[0][2]["payload"]["shots"]] == [shot["source"] for shot in board["shots"]]
    assert calls[0][2]["origin"] == board["ref"]
    assert calls[0][2]["payload"]["style"] == old_shot["ref"]

    replacement = library.update_production_shot(board["id"], old_shot["key"], photo_id=ids[3])
    design = {"uri": "hoard://vitruvius/project/sample", "revision": "d1"}
    design_receipt = client.post(path + "/send", json={
        **shared, "target": "vitruvius", "design_project": design,
    }).raise_for_status().json()
    client.post(path + "/send", json={**shared, "target": "seurat", "poses": ["A", "B", "C"]}).raise_for_status()
    assert [tool for _, tool, _ in calls] == ["production_from_board", "design_from_references", "voxel_reference_set"]
    assert calls[1][2]["payload"]["origins"][1] == replacement["shots"][1]["source"]
    assert calls[2][2]["payload"]["poses"] == ["A", "B", "C"]

    history = client.get(path + "/revisions").raise_for_status().json()
    assert history[0]["ref"]["revision"] == replacement["revision"]
    assert history[0]["deliveries"] == [
        {"target": "seurat", "status": "pending"},
        {"target": "vitruvius", "status": "done", "result": design_receipt["result"]},
    ]
    assert history[1]["ref"]["revision"] == board["revision"]
    assert history[1]["deliveries"] == [{"target": "prospero", "status": "done", "result": result["result"]}]

    original_use = client.get(path + "/deliveries").raise_for_status().json()[-1]
    assert original_use["receipt"]["result"] == result["result"]
    assert original_use["style"] == old_shot["ref"]
    assert original_use["revision"] == board["revision"]
    assert original_use["shots"][1]["source"] == old_shot["source"]
    assert original_use["shots"][1]["key"] == replacement["shots"][1]["key"]
    assert [shot["ref"] for shot in original_use["shots"]] == [shot["ref"] for shot in board["shots"]]
    uses = client.get(f"/api/photos/{ids[1]}/production-uses").raise_for_status().json()
    assert len(uses["boards"]) == len(uses["deliveries"]) == 1
    assert uses["boards"][0]["current"] is False and uses["boards"][0]["shot"] == old_shot["ref"]
    assert uses["deliveries"][0]["destination"] == result["result"]
    assert uses["deliveries"][0]["shot"] == old_shot["ref"]
    shot_route = path + "/shots/" + old_shot["key"] + "/deliveries"
    destinations = client.get(shot_route).raise_for_status().json()
    assert destinations == [{
        "target": "prospero", "request_id": result["request_id"], "destination": result["result"],
        "label": "Sample shot", "shot": old_shot["ref"], "source": old_shot["source"], "photo_replaced": True,
    }]
    archived = client.get(shot_route, params={"revision": board["revision"]}).raise_for_status().json()
    assert archived == [{**destinations[0], "photo_replaced": False}]

    def pending(app, tool, args):
        if tool == "production_from_board":
            calls.append((app, tool, args))
            return {"ok": True, "result": {"status": "pending", "request_id": args["request_id"], "job_id": "later-job"}}
        return fixture(app, tool, args)

    monkeypatch.setattr(family, "call", pending)
    client.post(path + "/send", json={
        **shared, "target": "prospero", "revision": board["revision"], "frame_rate": 30,
    }).raise_for_status()
    history = client.get(path + "/revisions").raise_for_status().json()
    assert history[1]["deliveries"] == [{"target": "prospero", "status": "pending", "result": result["result"]}]
    client.post(path + "/deliveries/" + result["request_id"] + "/resend").raise_for_status()
    assert calls[-1][2]["origin"] == replacement["ref"]
    assert calls[-1][2]["payload"]["style"] == old_shot["ref"]
    assert client.get(path + "/deliveries").raise_for_status().json()[0]["style"] == old_shot["ref"]


def test_append_production_photos_preserves_prior_revision_and_shot_order(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-append"
    for index in range(3):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    ids = [row["id"] for row in library.list_photos()["results"]]
    library.set_photo_caption(ids[2], "Sample caption")
    original = library.create_production_board("Sample board", [ids[1]])
    route = f"/api/production/{original['id']}"
    updated = client.post(route + "/shots", json={"photo_ids": [ids[2], ids[0]]}).raise_for_status().json()

    assert updated["revision"] != original["revision"]
    assert updated["shots"][0]["key"] == original["shots"][0]["key"]
    assert [shot["source"]["uri"].rsplit("/", 1)[1] for shot in updated["shots"]] == [ids[1], ids[2], ids[0]]
    assert updated["shots"][1]["caption"] == "Sample caption"
    assert client.get(route, params={"revision": original["revision"]}).json() == original


def test_append_board_shots_keeps_the_saved_order_and_independent_keys(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-merge"
    for index in range(3):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    photos = [row["id"] for row in library.list_photos()["results"]]
    source = library.create_production_board("Source board", photos)
    keys = [shot["key"] for shot in source["shots"]]
    source = library.update_production_shot(source["id"], keys[0], caption="Saved caption", duration_ms=1500)
    changed = library.reorder_production_shots(source["id"], keys[::-1])
    target = library.copy_production_board(source["id"], source["revision"], "Target board", [keys[0]])
    route = f"/api/production/{target['id']}"
    result = client.post(route + "/shots/from-board", json={
        "source_id": source["id"], "source_revision": source["revision"], "shot_keys": [keys[2], keys[0]],
    }).raise_for_status().json()

    assert result["shots"][0]["key"] == keys[0]
    copied = result["shots"][1:]
    assert result["appended_shot_keys"] == [shot["key"] for shot in copied]
    assert set(result["appended_shot_keys"]).isdisjoint(keys)
    assert [shot["source"] for shot in copied] == [source["shots"][index]["source"] for index in (0, 2)]
    assert copied[0]["caption"] == "Saved caption" and copied[0]["duration_ms"] == 1500
    assert client.get(copied[0]["original_url"].removeprefix("/photos")).status_code == 200
    assert client.get(route, params={"revision": target["revision"]}).raise_for_status().json() == target
    assert library.get_production_board(source["id"]) == changed


def test_retry_delivery_reuses_original_revision_request_and_destination_options(client, tmp_path, monkeypatch):
    from hashlib import sha256

    from daguerre_hoard.production_delivery import family
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-retry"
    first_photo = make_image(folder / "first.jpg")
    make_image(folder / "second.jpg")
    _index_sync(library, folder)
    ids = {row["path"]: row["id"] for row in library.list_photos()["results"]}
    board = library.create_production_board("Retry board", [ids[str(first_photo)], ids[str(folder / "second.jpg")]])
    selected = board["shots"][0]["key"]
    envelopes = []
    queries = []
    uploads = []
    ref = {"uri": "hoard://prospero/production/sample", "locator": "shot:1", "revision": "confirmed"}

    def fixture(app, tool, args):
        if tool == "atlas_file_upload":
            uploads.append(args["upload_id"])
            return {"ok": True, "result": {"file": {"uri": "hoard://atlas/file/sample", "revision": str(len(uploads))}}}
        if tool == "family_delivery_get":
            queries.append(args["request_id"])
            return {"ok": True, "result": {"status": "missing", **args}}
        envelopes.append(args)
        if len(envelopes) == 1:
            return {"ok": False}
        return {"ok": True, "result": {"status": "done", "request_id": args["request_id"], "result": ref}}

    monkeypatch.setattr(family, "call", fixture)
    route = f"/api/production/{board['id']}"
    settings = {"target": "prospero", "project": {"uri": "hoard://atlas/project/sample", "revision": "p1"},
                "scope": {"sphere": "personal"}, "frame_rate": 30, "shot_keys": [selected]}
    first = client.post(route + "/send", json=settings).raise_for_status().json()
    assert first["status"] == "failed"
    library.update_production_shot(board["id"], board["shots"][0]["key"], photo_id=ids[str(folder / "second.jpg")])
    retry_url = route + "/deliveries/" + first["request_id"] + "/retry"

    result = client.post(retry_url).raise_for_status().json()

    assert result["result"] == ref and result["request_id"] == first["request_id"]
    assert queries == [first["request_id"]] and envelopes[0] == envelopes[1]
    assert len(uploads) == 1
    assert [shot["key"] for shot in envelopes[1]["payload"]["shots"]] == [selected]
    receipt = client.get(route + "/deliveries").raise_for_status().json()[0]
    assert [shot["ref"] for shot in receipt["shots"]] == [board["shots"][0]["ref"]]
    assert envelopes[1]["origin"] == board["ref"] and envelopes[1]["payload"]["frame_rate"] == 30
    assert envelopes[1]["payload"]["shots"][0]["image"]["sha256"] == sha256(first_photo.read_bytes()).hexdigest()
    assert client.post(retry_url).json() == result and len(envelopes) == 2


def test_production_revision_links_pin_the_shot_and_its_original(client, tmp_path):
    from urllib.parse import urlsplit

    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-pinned-shot"
    make_image(folder / "first.jpg")
    make_image(folder / "second.jpg")
    _index_sync(library, folder)
    ids = [row["id"] for row in library.list_photos()["results"]]
    before = library.create_production_board("Pinned board", [ids[0]])
    first = before["shots"][0]
    after = library.update_production_shot(before["id"], first["key"], photo_id=ids[1])
    route = f"/api/production/{before['id']}"

    revisions = client.get(route + "/revisions").raise_for_status().json()
    assert [row["ref"] for row in revisions] == [after["revision_ref"], before["revision_ref"]]
    assert [row["current"] for row in revisions] == [True, False]
    stored = client.get(route, params={"revision": before["revision"]}).raise_for_status().json()["shots"][0]
    assert stored["source"]["uri"].endswith(ids[0])
    assert stored["ref"] == first["ref"]
    assert stored["ref"]["locator"] == f"revision:{before['revision']}/shot:{first['key']}"
    expected_uri = urlsplit(first["ref"]["uri"])
    assert expected_uri.path == f"/board/{before['id']}"


def test_production_reorder_keeps_shot_details_and_prior_revision(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-order"
    for index in range(3):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    ids = [row["id"] for row in library.list_photos()["results"]]
    library.set_photo_caption(ids[2], "Sample caption")
    original = library.create_production_board("Order board", ids)
    route = f"/api/production/{original['id']}"
    keys = [shot["key"] for shot in original["shots"]]
    result = client.put(route + "/order", json={"keys": [keys[2], keys[2], keys[0]]}).raise_for_status().json()

    assert result["revision"] != original["revision"]
    assert [shot["key"] for shot in result["shots"]] == [keys[2], keys[0], keys[1]]
    assert result["shots"][0]["caption"] == "Sample caption"
    assert result["shots"][0]["source"] == original["shots"][2]["source"]
    assert client.get(route, params={"revision": original["revision"]}).json() == original


def test_production_from_stills_keeps_the_media_reference_separate_from_photo_bytes(client, tmp_path, monkeypatch):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-board-source"
    make_image(folder / "frame.jpg")
    make_image(folder / "other.jpg")
    _index_sync(library, folder)
    ids = {row["path"]: row["id"] for row in library.list_photos()["results"]}
    frame_id, other_id = ids[str(folder / "frame.jpg")], ids[str(folder / "other.jpg")]
    album_id = library.album("Frame sample", [frame_id])["id"]
    source_ref = {"uri": "hoard://prospero/production/sample", "locator": "time:2", "revision": "video-revision"}
    with library.conn as conn:
        conn.execute("INSERT INTO album_frames(album_id, photo_id, frame) VALUES (?, ?, ?)",
                     (album_id, frame_id, json.dumps({"source": source_ref, "at_ms": 2000})))
    created = client.post("/api/production", json={"title": "Sample", "photo_ids": [frame_id],
                                                   "album_id": album_id}).raise_for_status().json()
    shot = created["shots"][0]
    assert shot["frame_origin"] == {"source": source_ref, "at_ms": 2000}

    def atlas(shot, project_id):
        return {"sha256": shot["source"]["revision"]}

    monkeypatch.setattr(library, "_upload_shot", atlas)
    settings = {"project": {"uri": "hoard://atlas/project/sample"}, "frame_rate": 24}
    review = library._read_production_board(created["id"])["shots"]
    sent = library._production_payload("prospero", review, settings)["shots"][0]
    assert sent["source"] == source_ref
    assert sent["image"]["sha256"] == shot["source"]["revision"]
    assert library._production_payload("vitruvius", review, {**settings, "design_project": source_ref})["origins"] == [source_ref]
    library.update_production_shot(created["id"], shot["key"], caption="The written line")
    changed = library.update_production_shot(created["id"], shot["key"], photo_id=other_id)
    assert "frame_origin" not in changed["shots"][0]
    assert changed["shots"][0]["caption"] == "The written line"


def test_production_remove_shots_keeps_their_history_and_new_additions(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-cut"
    for index in range(3):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    ids = [row["id"] for row in library.list_photos()["results"]]
    original = library.create_production_board("Cut board", ids[:2])
    added = library.append_production_photos(original["id"], ids[2:])
    first, removed, new = [shot["key"] for shot in added["shots"]]
    route = f"/api/production/{original['id']}"
    result = client.put(route + "/order", json={"keys": [first], "remove_keys": [removed]})

    assert [shot["key"] for shot in result.raise_for_status().json()["shots"]] == [first, new]
    assert client.get(route, params={"revision": original["revision"]}).json() == original
    assert client.get(original["shots"][1]["preview_url"].removeprefix("/photos")).status_code == 200


def test_copy_production_from_retained_revision_is_independent(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-copy"
    for index in range(3):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    ids = [row["id"] for row in library.list_photos()["results"]]
    board = library.create_production_board("Original board", ids)
    key = board["shots"][0]["key"]
    saved = library.update_production_shot(board["id"], key, caption="Saved caption", duration_ms=1500)
    current = library.reorder_production_shots(board["id"], [], [key])
    for image in folder.glob("*.jpg"):
        image.unlink()

    copy = client.post(f"/api/production/{board['id']}/copy", json={
        "title": "Editable copy", "revision": saved["revision"],
    }).raise_for_status().json()
    assert copy["id"] != board["id"] and copy["title"] == "Editable copy"
    assert copy["revision"] == saved["revision"]
    assert [(shot["source"], shot["caption"], shot["duration_ms"]) for shot in copy["shots"]] == [
        (shot["source"], shot["caption"], shot["duration_ms"]) for shot in saved["shots"]
    ]
    assert client.get(copy["shots"][0]["preview_url"].removeprefix("/photos")).status_code == 200
    library.update_production_shot(copy["id"], key, caption="New copy caption")
    assert library.get_production_board(board["id"]) == current

    last = saved["shots"][-1]
    selection = client.post(f"/api/production/{board['id']}/copy", json={
        "title": "Editable selection", "revision": saved["revision"], "shot_keys": [last["key"], key],
    }).raise_for_status().json()
    assert selection["id"] not in (board["id"], copy["id"])
    assert [shot["key"] for shot in selection["shots"]] == [key, last["key"]]
    assert selection["shots"][0]["caption"] == "Saved caption"
    assert selection["shots"][0]["duration_ms"] == 1500
    assert selection["shots"][0]["source"] == saved["shots"][0]["source"]
    assert client.get(selection["shots"][0]["original_url"].removeprefix("/photos")).status_code == 200


def test_set_production_shot_durations_writes_one_revision_for_the_selection(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-timing"
    for index in range(3):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    photos = [row["id"] for row in library.list_photos()["results"]]
    original = library.create_production_board("Sample timing", photos)
    route = f"/api/production/{original['id']}"
    keys = [shot["key"] for shot in original["shots"]]
    changed = client.patch(route + "/duration", json={
        "duration_ms": 1250, "shot_keys": [keys[2], keys[0]],
    }).raise_for_status().json()

    assert [shot["key"] for shot in changed["shots"]] == keys
    assert [shot["source"] for shot in changed["shots"]] == [shot["source"] for shot in original["shots"]]
    assert [shot["duration_ms"] for shot in changed["shots"]] == [1250, 2000, 1250]
    assert [shot["start_ms"] for shot in changed["shots"]] == [0, 1250, 3250]
    assert changed["total_duration_ms"] == 4500
    history = client.get(route + "/revisions").raise_for_status().json()
    assert [item["duration_ms"] for item in history] == [4500, 6000]
    assert client.get(route, params={"revision": original["revision"]}).raise_for_status().json() == original


def test_set_production_shot_captions_updates_only_changed_shots_in_one_revision(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-captions"
    for index in range(3):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    photos = [row["id"] for row in library.list_photos()["results"]]
    for index, photo in enumerate(photos):
        library.set_photo_caption(photo, f"Original {index}")
    original = library.create_production_board("Sample captions", photos)
    route = f"/api/production/{original['id']}"
    first, middle, last = original["shots"]
    changed = client.patch(route + "/captions", json={
        "captions": {first["key"]: "  Opening  ", last["key"]: ""},
    }).raise_for_status().json()
    assert [shot["caption"] for shot in changed["shots"]] == ["Opening", middle["caption"], ""]
    for before, after in zip(original["shots"], changed["shots"], strict=True):
        assert (after["key"], after["source"], after["duration_ms"]) == (
            before["key"], before["source"], before["duration_ms"],
        )
    assert len(client.get(route + "/revisions").raise_for_status().json()) == 2
    assert client.get(route, params={"revision": original["revision"]}).raise_for_status().json() == original


def test_production_export_packages_a_saved_revision_with_original_bytes(client, tmp_path):
    from io import BytesIO
    from pathlib import Path
    from zipfile import ZipFile

    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-package"
    for index in range(2):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    photos = library.list_photos()["results"]
    board = library.create_production_board("Package board", [photo["id"] for photo in reversed(photos)])
    key = board["shots"][0]["key"]
    saved = library.update_production_shot(board["id"], key, caption="Sample caption", duration_ms=3500)
    library.reorder_production_shots(board["id"], [], [key])
    route = f"/api/production/{board['id']}/export"
    response = client.post(route, params={"revision": saved["revision"]}).raise_for_status().json()
    download = client.get(response["archive_url"].removeprefix("/photos")).raise_for_status()

    assert "attachment" in download.headers["Content-Disposition"]
    with ZipFile(BytesIO(download.content)) as package:
        manifest = json.loads(package.read("manifest.json"))
        assert manifest["board"] == saved["revision_ref"]
        assert [shot["ref"] for shot in manifest["shots"]] == [shot["ref"] for shot in saved["shots"]]
        assert manifest["shots"][0]["caption"] == "Sample caption"
        assert manifest["shots"][0]["duration_ms"] == 3500
        for shot, photo in zip(manifest["shots"], reversed(photos), strict=True):
            assert package.read(shot["file"]) == Path(photo["path"]).read_bytes()
    assert client.post(route, params={"revision": saved["revision"]}).json() == response


def test_production_list_filters_titles_and_uses_the_current_cover(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-boards"
    for index in range(2):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    ids = [row["id"] for row in library.list_photos()["results"]]
    board = library.create_production_board("Selección de prueba", ids)
    library.create_production_board("Other board", ids)
    library.update_production_shot(board["id"], board["shots"][0]["key"], duration_ms=1750)
    current = library.reorder_production_shots(board["id"], [board["shots"][1]["key"]])

    found = client.get("/api/production", params={"q": " SELECCION "}).raise_for_status().json()
    assert len(found) == 1 and found[0]["id"] == board["id"]
    assert found[0]["shot_count"] == 2 and found[0]["cover_url"] == current["shots"][0]["preview_url"]
    assert found[0]["duration_ms"] == current["total_duration_ms"] == 3750
    assert client.get(found[0]["cover_url"].removeprefix("/photos")).status_code == 200
    assert client.get("/api/production", params={"q": "missing"}).json() == []


def test_production_publish_saves_the_exact_zip_as_an_atlas_file(client, tmp_path, monkeypatch):
    from base64 import b64decode
    from io import BytesIO
    from zipfile import ZipFile

    from daguerre_hoard.production_delivery import family
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-publication"
    make_image(folder / "sample.jpg")
    _index_sync(library, folder)
    board = library.create_production_board("Package publication", [library.list_photos()["results"][0]["id"]])
    key = board["shots"][0]["key"]
    archived = library.update_production_shot(board["id"], key, caption="Archive caption")
    library.update_production_shot(board["id"], key, caption="New caption")
    ref = {"uri": "hoard://atlas/file/sample", "revision": "confirmed"}
    contents = bytearray()

    def upload(app, tool, args):
        assert (app, tool) == ("atlas", "atlas_file_upload") and args["project_id"] == "sample"
        assert args["offset"] == len(contents)
        contents.extend(b64decode(args["data"]))
        return {"ok": True, "result": {"file": ref} if len(contents) == args["size"] else {}}

    monkeypatch.setattr(family, "call", upload)
    route = f"/api/production/{board['id']}"
    settings = {"target": "atlas", "project": {"uri": "hoard://atlas/project/sample", "revision": "p1"},
                "scope": {"sphere": "personal"}, "revision": archived["revision"]}
    result = client.post(route + "/send", json=settings).raise_for_status().json()
    assert result["status"] == "done" and result["result"] == ref
    assert client.post(route + "/send", json=settings).json() == result
    deliveries = client.get(route + "/deliveries").raise_for_status().json()
    assert len(deliveries) == 1 and deliveries[0]["shots"][0]["ref"] == archived["shots"][0]["ref"]
    with ZipFile(BytesIO(contents)) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        assert manifest["board"] == archived["revision_ref"] and manifest["shots"][0]["caption"] == "Archive caption"


def test_production_duration_is_calculated_for_the_opened_revision(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-duration"
    for index in range(2):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    board = library.create_production_board("Timed board", [photo["id"] for photo in library.list_photos()["results"]])
    key = board["shots"][0]["key"]
    saved = library.update_production_shot(board["id"], key, duration_ms=2750)
    library.reorder_production_shots(board["id"], [], [key])
    route = f"/api/production/{board['id']}"
    current = client.get(route).raise_for_status().json()
    previous = client.get(route, params={"revision": saved["revision"]}).raise_for_status().json()
    assert current["total_duration_ms"] == 2000 and previous["total_duration_ms"] == 4750
    assert [(shot["start_ms"], shot["end_ms"]) for shot in previous["shots"]] == [(0, 2750), (2750, 4750)]
    assert [(shot["start_ms"], shot["end_ms"]) for shot in current["shots"]] == [(0, 2000)]


def test_production_comparison_links_each_changed_shot_to_its_revision(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-versions"
    for index in range(4):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    ids = [row["id"] for row in library.list_photos()["results"]]
    before = library.create_production_board("Compared board", ids[:3])
    board_id = before["id"]
    first, second, third = [shot["key"] for shot in before["shots"]]
    library.update_production_shot(board_id, second, photo_id=ids[3], caption="Revised caption", duration_ms=2750)
    library.reorder_production_shots(board_id, [second, first], [third])
    after = library.append_production_photos(board_id, ids[1:2])
    response = client.get(f"/api/production/{board_id}/compare", params={"revision": before["revision"]})
    changes = {row["key"]: row for row in response.raise_for_status().json()["changes"]}

    assert changes[first]["kinds"] == ["moved"] and changes[third]["kinds"] == ["removed"]
    assert changes[second]["kinds"] == ["moved", "photo", "caption", "duration"]
    assert changes[second]["before"]["ref"] == before["shots"][1]["ref"]
    assert changes[second]["after"]["ref"] == after["shots"][0]["ref"]
    assert changes[after["shots"][2]["key"]]["kinds"] == ["added"]


def test_production_publication_pins_the_revision_and_its_order(client, tmp_path, monkeypatch):
    from daguerre_hoard.hoard_link import fam_know
    from daguerre_hoard.production_delivery import family
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-board-memory"
    for index in range(2):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    ids = [row["id"] for row in library.list_photos()["results"]]
    board = library.create_production_board("Memory board", ids)
    board_id = board["id"]
    first, second = [shot["key"] for shot in board["shots"]]
    library.update_production_shot(board_id, first, caption="First source")
    library.update_production_shot(board_id, second, caption="Second source")
    saved = library.reorder_production_shots(board_id, [second, first])
    calls = []

    def remember(item, *, idempotency_key, timeout_s):
        calls.append((item, idempotency_key))
        return {"ok": True}

    destination = {"uri": "hoard://prospero/production/sample", "locator": "part:2", "revision": "confirmed"}

    def relay(app, tool, args):
        if app == "atlas":
            return {"ok": True, "result": {"file": {"uri": "hoard://atlas/file/sample", "revision": "image"}}}
        assert (app, tool) == ("prospero", "production_from_board")
        return {"ok": True, "result": {"status": "done", "request_id": args["request_id"], "result": destination}}

    monkeypatch.setattr(family, "call", relay)
    monkeypatch.setattr(fam_know, "remember", remember)
    route = f"/api/production/{board_id}/publication"
    initial = client.post(route, params={"revision": saved["revision"]}).raise_for_status().json()
    assert initial["delivery_count"] == 0
    client.post(f"/api/production/{board_id}/send", json={
        "target": "prospero", "revision": saved["revision"],
        "project": {"uri": "hoard://atlas/project/sample", "revision": "project"}, "scope": {"sphere": "personal"},
    }).raise_for_status()
    later = library.reorder_production_shots(board_id, [], [second])
    first = client.post(route, params={"revision": saved["revision"]}).raise_for_status().json()
    second = client.post(route, params={"revision": saved["revision"]}).raise_for_status().json()

    assert first == second and first["ok"] and first["delivery_count"] == 1
    assert first["uri"] == f"hoard://daguerre/board-revision/{board_id}-{saved['revision']}"
    assert initial["uri"] == first["uri"]
    assert calls[0][1] != calls[1][1] and calls[1] == calls[2]
    item = calls[1][0]
    assert item["uri"] == first["uri"] and item["title"] == "Memory board"
    assert item["text"].splitlines() == ["1. Second source", "2. First source",
                                        "Prospero · hoard://prospero/production/sample#part%3A2"]
    assert item["meta"]["deliveries"] == [{"target": "prospero", "ref": destination}]
    assert item["source"]["locator"] == saved["revision_ref"]["locator"]
    assert client.post(route, params={"revision": later["revision"]}).raise_for_status().json()["delivery_count"] == 0


def test_production_restore_reuses_original_and_leaves_other_shots_in_order(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-restore"
    for index in range(4):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    ids = [row["id"] for row in library.list_photos()["results"]]
    board = library.create_production_board("Restored board", ids[:3])
    board_id = board["id"]
    first, middle, last = [shot["key"] for shot in board["shots"]]
    saved = library.update_production_shot(board_id, middle, caption="Original take", duration_ms=2750)
    library.update_production_shot(board_id, middle, photo_id=ids[3], duration_ms=1000)
    library.reorder_production_shots(board_id, [last, middle, first])
    route = f"/api/production/{board_id}/shots/{middle}/restore"
    restored = client.post(route, json={"revision": saved["revision"]}).raise_for_status().json()
    assert [shot["key"] for shot in restored["shots"]] == [last, middle, first]
    assert restored["shots"][1]["source"] == saved["shots"][1]["source"]
    assert restored["shots"][1]["caption"] == "Original take"
    assert restored["shots"][1]["duration_ms"] == 2750
    library.reorder_production_shots(board_id, [last, first], [middle])
    reinserted = client.post(route, json={"revision": saved["revision"]}).raise_for_status().json()
    assert [shot["key"] for shot in reinserted["shots"]] == [last, middle, first]
    assert restored["revision"] == reinserted["revision"]


def test_production_related_reads_captions_of_the_exact_revision(client, tmp_path, monkeypatch):
    from daguerre_hoard.hoard_link import fam_related
    from daguerre_hoard.production_delivery import family
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-board-related"
    make_image(folder / "sample.jpg")
    _index_sync(library, folder)
    photo = library.list_photos()["results"][0]
    board = library.create_production_board("Related board", [photo["id"]])
    key = board["shots"][0]["key"]
    saved = library.update_production_shot(board["id"], key, caption="Boreal garden")
    current = library.update_production_shot(board["id"], key, caption="Later scene")
    captured = {}

    def related(**arguments):
        captured.update(arguments)
        return {"ok": True, "items": [{"uri": "hoard://prospero/production/sample", "locator": "time:2"}]}

    monkeypatch.setattr(fam_related, "related", related)
    response = client.get("/api/family/related", params={"uri": saved["revision_uri"]}).raise_for_status().json()
    assert captured["title"] == "Related board" and captured["text"] == "Boreal garden"
    assert captured["uri"] == saved["revision_uri"] and captured["exclude_app"] == "daguerre"
    assert response["items"][0]["uri"] == "hoard://prospero/production/sample#time%3A2"

    destination = {"uri": "hoard://prospero/production/confirmed", "revision": "confirmed", "locator": "time:2"}

    def relay(app, tool, args):
        if app == "atlas":
            return {"ok": True, "result": {"file": {"uri": "hoard://atlas/file/sample", "revision": "image"}}}
        assert (app, tool) == ("prospero", "production_from_board")
        return {"ok": True, "result": {"status": "done", "request_id": args["request_id"], "result": destination}}

    monkeypatch.setattr(family, "call", relay)
    client.post(f"/api/production/{board['id']}/send", json={
        "target": "prospero", "revision": saved["revision"],
        "project": {"uri": "hoard://atlas/project/sample", "revision": "sample"}, "scope": {"sphere": "personal"},
    }).raise_for_status()
    monkeypatch.setattr(fam_related, "related", lambda **args: {"ok": False, "reason": "timeout"})
    response = client.get("/api/family/related", params={"uri": saved["revision_uri"]}).raise_for_status().json()
    assert response["ok"] is False
    assert response["confirmed_deliveries"] == [{"target": "prospero", "ref": destination}]
    response = client.get("/api/family/related", params={"uri": current["revision_uri"]}).raise_for_status().json()
    assert response["confirmed_deliveries"] == []


def test_production_restore_revision_makes_the_saved_composition_current(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-restore-board"
    for index in range(3):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    board = library.create_production_board("Restored composition", [row["id"] for row in library.list_photos()["results"]])
    board_id = board["id"]
    first, middle, last = [shot["key"] for shot in board["shots"]]
    saved = library.update_production_shot(board_id, middle, caption="Source caption", duration_ms=3800)
    later = library.reorder_production_shots(board_id, [last, first], [middle])
    route = f"/api/production/{board_id}"
    recovered = client.post(route + "/restore", json={"revision": saved["revision"]}).raise_for_status().json()
    assert recovered == saved == client.get(route).raise_for_status().json()
    assert client.get(route, params={"revision": later["revision"]}).raise_for_status().json() == later
    history = client.get(route + "/revisions").raise_for_status().json()
    assert [entry["ref"] for entry in history if entry["current"]] == [saved["revision_ref"]]


def test_production_resend_uses_the_new_order_and_existing_poses(client, tmp_path, monkeypatch):
    from daguerre_hoard.production_delivery import family
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-resend-board"
    for index in range(3):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    board = library.create_production_board("Repeated delivery", [row["id"] for row in library.list_photos()["results"]])
    board_id = board["id"]
    first, middle, last = board["shots"]
    received = []

    def relay(app, tool, args):
        if app == "atlas":
            return {"ok": True, "result": {"file": {"uri": "hoard://atlas/file/sample", "revision": "r1"}}}
        assert (app, tool) == ("seurat", "voxel_reference_set")
        received.append(args)
        return {"ok": True, "result": {"status": "done", "request_id": args["request_id"],
                                       "result": {"uri": "hoard://seurat/model/sample", "revision": str(len(received))}}}

    monkeypatch.setattr(family, "call", relay)
    route = f"/api/production/{board_id}"
    original = client.post(route + "/send", json={
        "target": "seurat", "project": {"uri": "hoard://atlas/project/sample", "revision": "p1"},
        "scope": {"sphere": "personal"}, "unit": "cm", "poses": ["Left", "Close"],
        "shot_keys": [first["key"], middle["key"]],
    }).raise_for_status().json()
    current = library.reorder_production_shots(board_id, [last["key"], middle["key"], first["key"]])
    resend = route + "/deliveries/" + original["request_id"] + "/resend"
    updated = client.post(resend).raise_for_status().json()
    assert updated["request_id"] != original["request_id"] and updated["status"] == "done"
    assert received[1]["project"] == received[0]["project"] and received[1]["scope"] == received[0]["scope"]
    assert received[1]["origin"] == current["ref"] and received[1]["payload"]["unit"] == "cm"
    assert received[1]["payload"]["poses"] == [last["name"], "Close", "Left"]
    assert client.post(resend).json() == updated and len(received) == 2
    assert client.get(route + "/deliveries").raise_for_status().json()[-1]["receipt"] == original


def test_production_download_gets_the_original_bytes_of_the_requested_revision(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-shot-download"
    source = make_image(folder / "older.jpg")
    replacement = make_image(folder / "newer.jpg", color=(43, 62, 92))
    original_bytes = source.read_bytes()
    _index_sync(library, folder)
    ids = {row["path"]: row["id"] for row in library.list_photos()["results"]}
    board = library.create_production_board("Download board", [ids[str(source)]])
    key = board["shots"][0]["key"]
    current = library.update_production_shot(board["id"], key, photo_id=ids[str(replacement)])
    source.unlink()
    url = board["shots"][0]["original_url"].removeprefix("/photos")
    download = client.get(url).raise_for_status()
    assert download.content == original_bytes
    assert "older.jpg" in download.headers["Content-Disposition"]
    assert client.get(current["shots"][0]["original_url"].removeprefix("/photos")).content == replacement.read_bytes()


def test_production_duplicate_shot_inserts_an_independently_editable_copy(client, tmp_path):
    from tests.test_library import _index_sync

    library = client.app.state.library
    folder = tmp_path / "synthetic-duplicate-shot"
    for index in range(2):
        make_image(folder / f"sample-{index}.jpg")
    _index_sync(library, folder)
    board = library.create_production_board("Repeated shot", [row["id"] for row in library.list_photos()["results"]])
    original, next_shot = [shot["key"] for shot in board["shots"]]
    saved = library.update_production_shot(board["id"], original, caption="Source caption", duration_ms=2750)
    route = f"/api/production/{board['id']}/shots/"
    created = client.post(route + original + "/copy").raise_for_status().json()
    copied = created["copied_shot_key"]
    assert copied != original and [shot["key"] for shot in created["shots"]] == [original, copied, next_shot]
    assert created["shots"][1]["source"] == saved["shots"][0]["source"]
    assert created["shots"][1]["caption"] == "Source caption" and created["shots"][1]["duration_ms"] == 2750
    edited = client.patch(route + copied, json={"caption": "Updated copy"}).raise_for_status().json()
    assert edited["shots"][0]["caption"] == "Source caption" and edited["shots"][1]["caption"] == "Updated copy"
