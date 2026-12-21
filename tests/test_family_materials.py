"""Photos, albums, boards and places as the family sees them, and an agent's changes kept apart until they are decided."""
from __future__ import annotations

import asyncio
import json
import shutil
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from PIL import Image, ImageDraw

from daguerre_hoard.hoard_link import fam_materials as fm
from daguerre_hoard.studio import Studio

ROOT = Path(__file__).resolve().parents[1]


def picture(path: Path, colour: tuple[int, int, int], size=(640, 420)) -> Path:
    image = Image.effect_noise(size, 40).convert("RGB")
    image = Image.blend(image, Image.new("RGB", size, colour), 0.72)
    ImageDraw.Draw(image).rectangle([40, 60, 40 + colour[0], 200], fill=colour[::-1])
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, quality=92)
    return path


class Family:
    def __init__(self, studio: Studio, client: httpx.AsyncClient):
        self.studio, self.client = studio, client
        self.auth = {"Authorization": "Bearer " + studio.token()}

    async def tool(self, name: str, *, ok: bool = True, headers: dict | None = None, **arguments):
        answer = await self.client.post("/api/agent/call", json={"name": name, "arguments": arguments}, headers={**self.auth, **(headers or {})})
        assert not ok or answer.status_code == 200, answer.text
        return answer.json()

    async def get(self, path: str, status: int = 200, **params):
        answer = await self.client.get(path, params=params, headers=self.auth)
        assert answer.status_code == status, answer.text
        return answer.json()


@pytest_asyncio.fixture
async def family(tmp_path):
    studio = Studio(tmp_path / "data")
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=studio), base_url="http://127.0.0.1:8814", timeout=60) as client:
        yield Family(studio, client)
    await studio.close()


async def filled(family: Family, tmp_path: Path) -> dict:
    files = [picture(tmp_path / "camera" / f"{name}.jpg", colour) for name, colour in
             (("puerto", (30, 90, 170)), ("faro", (200, 60, 40)), ("mercado", (40, 150, 70)))]
    return await family.tool("photo_import", paths=[str(f) for f in files], album="Costa", keywords=["viaje"])


def test_the_declaration_holds_and_names_real_tools():
    manifest = json.loads((ROOT / "faustus-plugin.json").read_text(encoding="utf-8"))
    declared = fm.read_declaration(manifest)
    assert not declared.get("errors"), declared["errors"]
    tools = [t for group in json.loads((ROOT / "daguerre_hoard" / "studio-catalog.json").read_text(encoding="utf-8")).values() for t in group]
    assert fm.check_tools(declared, tools) == []


@pytest.mark.asyncio
async def test_listing_and_looking_do_not_start_a_module(family, tmp_path):
    assert (await family.get("/api/family/things"))["things"] == []
    made = await filled(family, tmp_path)
    assert made["added"] == 3 and made["album"]["photo_count"] == 3
    await family.studio.modules["photos"].set(False)
    rows = (await family.get("/api/family/things"))["things"]
    assert {r["kind"] for r in rows} == {"album", "photo"}
    album = next(r for r in rows if r["kind"] == "album")
    look = await family.get("/api/family/things/preview", uri=album["uri"])
    assert look["blocks"][0]["as"] == "gallery" and look["blocks"][0]["total"] == 3
    shown = await family.client.get(look["blocks"][0]["images"][0]["src"], headers=family.auth)
    assert shown.status_code == 200 and shown.headers["content-type"].startswith("image/")
    photo = next(r for r in rows if r["title"] == "faro")
    blocks = (await family.get("/api/family/things/preview", uri=photo["uri"]))["blocks"]
    assert [b["as"] for b in blocks][0] == "image" and any(b["as"] == "colors" and len(b["items"]) > 1 for b in blocks)
    assert family.studio.modules["photos"].phase == "off"


@pytest.mark.asyncio
async def test_every_format_opens_as_what_it_says(family, tmp_path):
    made = await filled(family, tmp_path)
    board = await family.tool("board_from_album", album_id=made["album"]["id"])
    photo = made["uri"]
    png = await family.get("/api/family/material", uri=photo, type="image/png")
    with Image.open(png["path"]) as image:
        assert image.format == "PNG" and image.size == (640, 420)
    original = await family.get("/api/family/material", uri=photo, type="image/jpeg")
    assert Path(original["path"]).read_bytes() == (tmp_path / "camera" / "puerto.jpg").read_bytes()
    style = await family.get("/api/family/material", uri=photo, type="style/json")
    assert all(c["value"].startswith("#") for c in style["json"]["colors"])
    album = f"hoard://daguerre/album/{made['album']['id']}"
    pdf = await family.get("/api/family/material", uri=album, type="document/pdf")
    data = Path(pdf["path"]).read_bytes()
    assert data.startswith(b"%PDF") and data.count(b"/Type /Page\n") + data.count(b"/Type /Page ") >= 3
    storyboard = await family.get("/api/family/material", uri=f"hoard://daguerre/board/{board['id']}", type="document/pdf")
    assert Path(storyboard["path"]).read_bytes().startswith(b"%PDF")
    await family.get("/api/family/material", status=406, uri=album, type="video/mp4")
    await family.get("/api/family/material", status=404, uri="hoard://daguerre/album/nope", type="document/pdf")


@pytest.mark.asyncio
@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="needs ffmpeg")
async def test_a_board_becomes_a_video_with_its_own_times(family, tmp_path):
    from daguerre_hoard.video_frames import FfmpegExtractor
    made = await filled(family, tmp_path)
    board = await family.tool("board_from_album", album_id=made["album"]["id"])
    await family.tool("photos_production_edit", board_id=board["id"], key=board["shots"][0]["key"], duration_ms=700, caption="El puerto al amanecer")
    film = await family.tool("board_video", board_id=board["id"], format="9:16")
    info = FfmpegExtractor().probe(Path(film["path"]))
    assert (info.width, info.height) == (1080, 1920) and abs(info.duration - 4.7) < 0.12


@pytest.mark.asyncio
async def test_the_same_picture_is_kept_once_and_remembers_where_it_came_from(family, tmp_path):
    file = picture(tmp_path / "out" / "cartel.png", (120, 60, 160))
    first = await family.tool("photo_import", path=str(file), title="Cartel de feria", caption="Cartel", source_uri="hoard://vitruvius/design/9", source_revision="r4")
    second = await family.tool("photo_import", path=str(file))
    assert first["title"] == "Cartel de feria" and second["photo_id"] == first["photo_id"] and second["added"] == 0 and second["already_here"] == 1
    seen = await family.tool("photos_describe", photo_id=first["photo_id"])
    assert seen["origin"]["uri"] == "hoard://vitruvius/design/9" and seen["caption"] == "Cartel"
    assert "error" in await family.tool("photo_import", ok=False, path=str(tmp_path / "nothing.png"))


@pytest.mark.asyncio
async def test_a_module_stopped_by_hand_stays_stopped(family, tmp_path):
    await filled(family, tmp_path)
    await family.tool("visual_module_set", module="photos", enabled=False)
    assert "OFF" in (await family.tool("photos_library", ok=False)).get("message", "")
    await family.tool("visual_module_set", module="photos", enabled=True)
    assert (await family.tool("photos_library"))["photo_count"] == 3


@pytest.mark.asyncio
async def test_an_agent_changes_a_photo_and_the_person_keeps_half(family, tmp_path):
    made = await filled(family, tmp_path)
    ident, me = made["photo_id"], {"X-Agent-Id": "tester", "X-Agent-Session": "s-1"}
    opened = await family.tool("proposal_open", headers=me, uri=made["uri"], request="Déjala lista para imprimir")
    said = await family.tool("photos_set_edits", headers=me, photo_id=ident, rating=5, keywords=["puerto"], recipe={"exposure": 0.6, "contrast": 18})
    assert said["proposal"]["id"] == opened["id"] and said["proposal"]["pending"] == 4
    assert (await family.tool("photos_edits", photo_id=ident))["rating"] is None
    await family.tool("proposal_ready", headers=me, proposal=opened["id"], summary="Más luz y etiquetas")
    whole = await family.get(f"/api/family/proposals/{opened['id']}")
    number = {c["path"]: c["n"] for c in whole["changes"]}
    decided = await family.client.post(f"/api/family/proposals/{opened['id']}/decide", json={"keep": [number["recipe/exposure"], number["rating"]], "discard": [number["keywords"]]}, headers=family.auth)
    assert decided.status_code == 200 and len(decided.json()["kept"]) == 2, decided.text
    now = await family.tool("photos_edits", photo_id=ident)
    assert now["rating"] == 5 and now["recipe"] == {"exposure": 0.6} and now["keywords"] == ["viaje"]
    back = await family.client.post(f"/api/family/proposals/{opened['id']}/undo", json={"changes": [number["recipe/exposure"]]}, headers=family.auth)
    assert back.status_code == 200, back.text
    now = await family.tool("photos_edits", photo_id=ident)
    assert now["rating"] == 5 and now["recipe"] == {}


@pytest.mark.asyncio
async def test_a_board_is_reordered_shortened_and_extended_in_a_proposal(family, tmp_path):
    made = await filled(family, tmp_path)
    board = await family.tool("board_from_album", album_id=made["album"]["id"])
    keys, me = [s["key"] for s in board["shots"]], {"X-Hoard-Mode": "propose", "X-Agent-Session": "s-2", "X-Agent-Id": "tester"}
    one = await family.tool("photos_production_reorder", headers=me, board_id=board["id"], keys=[keys[2], keys[0]], remove_keys=[keys[1]])
    await family.tool("photos_production_set_durations", headers=me, board_id=board["id"], duration_ms=3500, shot_keys=[keys[0]])
    await family.tool("photos_production_append", headers=me, board_id=board["id"], photo_ids=[made["photo_ids"][1]])
    assert [s["key"] for s in (await family.tool("photos_production_get", board_id=board["id"]))["shots"]] == keys
    pid = one["proposal"]["id"]
    whole = await family.get(f"/api/family/proposals/{pid}")
    assert sorted(c["op"] for c in whole["changes"]) == ["delete", "insert", "set", "set"], whole["changes"]
    done = await family.client.post(f"/api/family/proposals/{pid}/decide", json={"keep": "all"}, headers=family.auth)
    assert done.json()["failed"] == [] and len(done.json()["kept"]) == 4, done.text
    shots = (await family.tool("photos_production_get", board_id=board["id"]))["shots"]
    assert [s["key"] for s in shots[:2]] == [keys[2], keys[0]] and len(shots) == 3 and shots[1]["duration_ms"] == 3500
    undone = await family.client.post(f"/api/family/proposals/{pid}/undo", json={}, headers=family.auth)
    assert undone.status_code == 200, undone.text
    assert len((await family.tool("photos_production_get", board_id=board["id"]))["shots"]) == 3


@pytest.mark.asyncio
async def test_a_call_without_a_translation_waits_whole_and_runs_when_kept(family, tmp_path):
    made = await filled(family, tmp_path)
    me = {"X-Agent-Session": "s-3"}
    opened = await family.tool("proposal_open", headers=me, uri=made["uri"], request="Prepara un tablero")
    await family.tool("board_from_album", headers=me, album_id=made["album"]["id"], title="Costa en tres tomas")
    assert await family.tool("photos_production_list") == []
    done = await family.client.post(f"/api/family/proposals/{opened['id']}/decide", json={"keep": "all"}, headers=family.auth)
    assert len(done.json()["kept"]) == 1, done.text
    assert [b["title"] for b in await family.tool("photos_production_list")] == ["Costa en tres tomas"]
    await asyncio.sleep(0)
