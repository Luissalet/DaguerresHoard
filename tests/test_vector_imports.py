"""What the vector workshop keeps of an import, and the name of what it exports. The engine is a stand-in."""
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from daguerre_hoard.studio_native.durer.durer_hoard import api, native
from daguerre_hoard.studio_native.durer.durer_hoard.config import Settings, configure_owner


@pytest.fixture
def client(tmp_path, monkeypatch):
    def execute(project_id, path, actions, new_document=None, **_kwargs):
        if (new_document or {}).get("width") == 13:
            raise RuntimeError("Build the Dürer engine with python scripts/build_engine.py.")
        rows = []
        for action in actions:
            args = action["arguments"]
            broken = action["name"] == "open_file" and b"<svg" not in Path(args["path"]).read_bytes()
            if action["name"] == "export":
                Path(args["path"]).write_bytes(b"drawing")
            rows.append({"name": action["name"], "is_error": broken, "result": {}})
        path.write_bytes(b"native")
        return rows

    monkeypatch.setattr(api.sessions, "execute", execute)
    try:
        yield TestClient(api.create_app(Settings(tmp_path / "vector", None, None, port=80)), base_url="http://127.0.0.1")
    finally:
        configure_owner(None)


def test_a_broken_import_leaves_nothing_and_a_good_one_keeps_its_source(client):
    def send(data):
        return client.post("/api/illustrations/import?title=Dibujo", files={"file": ("a.svg", data, "image/svg+xml")})

    broken = send(b"not a drawing")
    assert broken.status_code == 422 and "could not be read" in broken.json()["detail"]
    assert client.get("/api/illustrations").json() == []
    good = send(b"<svg/>")
    assert good.status_code == 200 and Path(good.json()["source"]["path"]).read_bytes() == b"<svg/>"
    assert len(client.get("/api/illustrations").json()) == 1


def test_an_illustration_that_could_not_be_made_is_not_left_in_the_list(client):
    assert client.post("/api/illustrations", json={"title": "Sin motor", "width": 13}).status_code == 503
    assert client.get("/api/illustrations").json() == []


def test_exports_are_downloaded_under_the_name_of_the_illustration(client):
    item = client.post("/api/illustrations", json={"title": 'Peña / «dos»: *?'}).json()
    url = client.post(f"/api/illustrations/{item['id']}/export", json={"format": "svg"}).json()["url"]
    from urllib.parse import unquote
    assert unquote(client.get(url).headers["content-disposition"]).endswith("Peña - «dos».svg")
    assert unquote(client.get(f"/api/illustrations/{item['id']}/native").headers["content-disposition"]).endswith("Peña - «dos».durer")


def test_a_linked_illustration_opens_after_every_name_of_the_page_exists():
    page = (native.ROOT / "durer_hoard" / "static" / "app.js").read_text(encoding="utf-8")
    assert page.index("if(linkedProject)open(") > page.index("let selectedIds=")
