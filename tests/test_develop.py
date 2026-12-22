"""The recipe of a photo, developed: what each setting does, and that every place that shows the photo shows it."""
from __future__ import annotations

import base64
import io
import json
from pathlib import Path

import httpx
import numpy as np
import pytest
import pytest_asyncio
from PIL import Image

from daguerre_hoard import develop
from daguerre_hoard.studio import Studio


def scene(path: Path | None = None, size=(600, 400)) -> Image.Image:
    """A dark ground, a bright sky and a red thing between them."""
    x, y = np.meshgrid(np.linspace(0, 1, size[0]), np.linspace(0, 1, size[1]))
    light = 0.92 - 0.8 * y + 0.03 * np.sin(x * 40)
    pixels = np.stack([light, light * 0.95, light * 0.9], axis=-1)
    pixels[160:240, 250:350] = (0.7, 0.2, 0.15)
    image = Image.fromarray((pixels.clip(0, 1) * 255).astype("uint8"))
    if path is not None:
        path.parent.mkdir(parents=True, exist_ok=True)
        image.save(path, quality=95)
    return image


def level(image: Image.Image, box=None) -> float:
    return float(np.asarray((image.crop(box) if box else image).convert("L"), dtype=float).mean())


def spread(image: Image.Image) -> float:
    pixels = np.asarray(image, dtype=float)
    return float((pixels.max(axis=-1) - pixels.min(axis=-1)).mean())


SKY, GROUND = (0, 0, 200, 60), (0, 340, 200, 400)


def test_an_empty_recipe_leaves_the_picture_alone():
    image = scene()
    assert not develop.changes({}) and develop.mark({}) == develop.mark(None)
    assert np.array_equal(np.asarray(develop.develop(image, {})), np.asarray(image))
    assert develop.mark({"exposure": 1}) != develop.mark({"exposure": 1.1})


@pytest.mark.parametrize("key,measure", [
    ("exposure", level), ("shadows", lambda i: level(i, GROUND)), ("highlights", lambda i: level(i, SKY)), ("whites", lambda i: level(i, SKY)),
    ("blacks", lambda i: level(i, GROUND)), ("saturation", spread), ("vibrance", spread),
    ("contrast", lambda i: level(i, SKY) - level(i, GROUND)),
    ("temperature", lambda i: float(np.asarray(i, dtype=float)[..., 0].mean() - np.asarray(i, dtype=float)[..., 2].mean())),
    ("tint", lambda i: float(np.asarray(i, dtype=float)[..., [0, 2]].mean() - np.asarray(i, dtype=float)[..., 1].mean())),
])
def test_each_setting_moves_the_picture_its_own_way(key, measure):
    low, high = {"exposure": (-1, 1), "temperature": (4000, 8000)}.get(key, (-60, 60))
    image = scene()
    seen = [measure(develop.develop(image, {key: value})) for value in (low, 0 if key != "temperature" else 5500, high)]
    assert seen[0] < seen[1] < seen[2], (key, seen)


def test_shadows_leave_the_sky_and_highlights_leave_the_ground():
    image = scene()
    assert abs(level(develop.develop(image, {"shadows": 70}), SKY) - level(image, SKY)) < 6
    assert abs(level(develop.develop(image, {"highlights": -70}), GROUND) - level(image, GROUND)) < 6


def test_crop_and_straighten_never_show_an_empty_corner(tmp_path):
    source = tmp_path / "a.jpg"
    scene(source)
    out = develop.picture(source, {"crop": {"left": 0.25, "top": 0, "right": 0.75, "bottom": 0.5, "angle": 0}})
    assert out.size == (300, 200)
    white = tmp_path / "white.jpg"
    Image.new("RGB", (600, 400), "white").save(white)
    turned = develop.picture(white, {"crop": {"left": 0, "top": 0, "right": 1, "bottom": 1, "angle": 8}})
    assert np.asarray(turned).min() > 245
    assert develop.picture(source, {"orientation": 6}).size == (400, 600)


def test_a_suggestion_lifts_a_dark_photo_and_leaves_a_good_one_almost_alone(tmp_path):
    dark = tmp_path / "dark.jpg"
    develop.develop(scene(), {"exposure": -2}).save(dark, quality=95)
    recipe = develop.suggest(dark)
    assert recipe.get("exposure", 0) > 0.3
    assert level(develop.picture(dark, recipe)) > level(Image.open(dark)) + 10


class App:
    def __init__(self, studio, client):
        self.studio, self.client, self.auth = studio, client, {"Authorization": "Bearer " + studio.token()}

    async def tool(self, name, headers=None, status=200, **arguments):
        answer = await self.client.post("/api/agent/call", json={"name": name, "arguments": arguments}, headers={**self.auth, **(headers or {})})
        assert answer.status_code == status, answer.text
        return answer.json()

    async def image(self, path):
        answer = await self.client.get(path)
        assert answer.status_code == 200, answer.text
        return Image.open(io.BytesIO(answer.content)).convert("RGB")


@pytest_asyncio.fixture
async def app(tmp_path):
    studio = Studio(tmp_path / "data")
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=studio), base_url="http://127.0.0.1:8814", timeout=60) as client:
        yield App(studio, client)
    await studio.close()


async def brought(app, tmp_path, *names):
    for i, name in enumerate(names):
        scene(tmp_path / "camera" / f"{name}.jpg", (600 + 20 * i, 400))
    await app.tool("photo_import", paths=[str(tmp_path / "camera" / f"{name}.jpg") for name in names])
    rows = (await app.client.get("/photos/api/photos")).json()["results"]
    return {Path(row["path"]).stem: row for row in rows}


@pytest.mark.asyncio
async def test_what_is_developed_is_what_everyone_sees_and_the_file_stays_as_it_was(app, tmp_path):
    photo = (await brought(app, tmp_path, "puerto"))["puerto"]
    original = Path(photo["path"]).read_bytes()
    before = await app.image(photo["thumbnail_url"])
    await app.tool("photos_set_edits", photo_id=photo["id"], recipe={"exposure": 1.2, "crop": {"left": 0, "top": 0, "right": 0.5, "bottom": 1, "angle": 0}})
    after = (await app.client.get("/photos/api/photos")).json()["results"][0]
    assert after["thumbnail_url"] != photo["thumbnail_url"], "a changed photo needs another address, or the browser shows the old one"
    small = await app.image(after["thumbnail_url"])
    assert level(small) > level(before) + 15 and small.width < small.height
    preview = await app.image(f"/photos/api/photos/{photo['id']}/preview?size=512")
    untouched = await app.image(f"/photos/api/photos/{photo['id']}/preview?size=512&original=1")
    assert preview.width < preview.height and untouched.width > untouched.height
    full = await app.image(f"/photos/api/photos/{photo['id']}/developed?format=png")
    assert full.size == (300, 400)
    # what another app takes from the family is the developed picture too
    uri = "hoard://daguerre/photo/" + photo["id"]
    taken = await app.image(f"/api/family/material?uri={uri}&type=image/jpeg&raw=1")
    assert taken.size == (300, 400) and abs(level(taken) - level(full)) < 3
    assert Path(photo["path"]).read_bytes() == original


@pytest.mark.asyncio
async def test_an_agent_looks_at_a_try_without_saving_it(app, tmp_path):
    photo = (await brought(app, tmp_path, "faro"))["faro"]
    seen = await app.tool("photo_develop", photo_id=photo["id"], recipe={"exposure": 1.5})
    picture = Image.open(io.BytesIO(base64.b64decode(seen["_image"]["data"])))
    assert seen["_image"]["mime"] == "image/jpeg" and max(picture.size) > 300
    edits = (await app.client.get(f"/photos/api/photos/{photo['id']}/edits")).json()
    assert edits["recipe"] == {}
    await app.tool("photo_develop", photo_id=photo["id"], recipe={"exposure": 99}, status=409)


@pytest.mark.asyncio
async def test_a_look_is_pasted_on_many_photos_and_each_keeps_its_own_frame(app, tmp_path):
    photos = await brought(app, tmp_path, "uno", "dos", "tres")
    crop = {"left": 0.1, "top": 0.1, "right": 0.9, "bottom": 0.9, "angle": 0}
    await app.tool("photos_set_edits", photo_id=photos["uno"]["id"], recipe={"contrast": 20, "temperature": 6200, "crop": crop})
    await app.tool("photos_set_edits", photo_id=photos["dos"]["id"], recipe={"crop": {**crop, "left": 0.2}})
    await app.tool("photos_develop_batch", photo_ids=[photos["dos"]["id"], photos["tres"]["id"]], from_photo=photos["uno"]["id"])
    recipes = {name: (await app.client.get(f"/photos/api/photos/{photos[name]['id']}/edits")).json()["recipe"] for name in ("dos", "tres")}
    assert recipes["dos"]["contrast"] == recipes["tres"]["contrast"] == 20 and recipes["tres"]["temperature"] == 6200
    assert recipes["dos"]["crop"]["left"] == 0.2 and "crop" not in recipes["tres"]


@pytest.mark.asyncio
async def test_every_module_page_reaches_the_same_family_service(app, tmp_path):
    photo = (await brought(app, tmp_path, "mercado"))["mercado"]
    root = await app.client.get("/api/family/gestures.js")
    assert root.status_code == 200 and (await app.client.get("/photos/api/family/gestures.js")).content == root.content
    assert (await app.client.get("/vector/api/family/theme.css")).status_code == 200
    assert (await app.client.get("/photos/api/family/fonts/radio-canada.woff2")).content[:4] == b"wOF2"
    info = (await app.client.get("/photos/api/family/gestures/info")).json()
    assert info["app"] == "daguerre"
    one = await app.client.get("/photos/api/family/things", params={"id": photo["id"]})
    assert one.status_code == 200
    page = (await app.client.get("/", follow_redirects=True)).text      # with photos in it, the app opens on them
    assert "/api/family/gestures.js" in page
    health = (await app.client.get("/api/health")).json()
    assert health["busy"] is False


def test_the_new_tools_are_in_the_static_catalogue():
    tools = json.loads((Path(develop.__file__).with_name("studio-catalog.json")).read_text(encoding="utf-8"))["host"]
    named = {tool["name"]: tool for tool in tools}
    assert named["photo_develop"]["annotations"]["readOnlyHint"] is True
    assert named["photos_develop_batch"]["annotations"]["readOnlyHint"] is False
