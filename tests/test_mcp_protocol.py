"""End-to-end proof that the MCP adapter works: spawns mcp_server.py over
stdio (exactly as Faustus would) against a real, running instance of the
app, and drives it through the real MCP protocol -- not by importing the
adapter's functions directly."""
from __future__ import annotations

import base64
import json
import os
import socket
import sys
import threading
import time
from pathlib import Path

import httpx
import pytest
import uvicorn
from mcp import ClientSession
from mcp.client.stdio import StdioServerParameters, stdio_client

from daguerre_hoard.api import create_app
from daguerre_hoard.embeddings import FakeEmbedder
from daguerre_hoard.craft_engines import OWN_NAMES
from daguerre_hoard.earlier_names import listed
from tests.conftest import make_image
from tests.video_fakes import FakeExtractor, make_fake_video

REPO_ROOT = Path(__file__).resolve().parents[1]


def _free_port() -> int:
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


@pytest.fixture()
def running_app(tmp_path, monkeypatch):
    monkeypatch.setattr("daguerre_hoard.library.select_embedder", lambda settings: FakeEmbedder())
    port = _free_port()
    app = create_app(data_dir=tmp_path / "data", static_dir=None, port=port)

    photos_dir = tmp_path / "photos"
    make_image(photos_dir / "red.jpg", color=(220, 20, 20))
    lib = app.state.library
    lib.frame_extractor = FakeExtractor()  # key frames of a stand-in video, no ffmpeg needed
    make_fake_video(photos_dir / "clip.mp4")
    root = lib.add_root(str(photos_dir))
    job_id = lib.start_scan(root["id"])
    deadline = time.time() + 10
    while time.time() < deadline:
        job = lib.jobs.get(job_id)
        if job and job["status"] == "done":
            break
        time.sleep(0.02)
    else:
        raise TimeoutError("demo indexing did not finish")

    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()

    base_url = f"http://127.0.0.1:{port}"
    deadline = time.time() + 10
    while time.time() < deadline:
        try:
            resp = httpx.get(f"{base_url}/api/health", timeout=0.5)
            if resp.status_code == 200:
                break
        except httpx.HTTPError:
            pass
        time.sleep(0.05)
    else:
        raise TimeoutError("app did not become ready")

    yield base_url

    server.should_exit = True
    thread.join(timeout=5)


@pytest.mark.asyncio
async def test_mcp_adapter_over_stdio(running_app, tmp_path):
    params = StdioServerParameters(
        command=sys.executable,
        args=[str(REPO_ROOT / "daguerre_hoard" / "mcp_server.py")],
        env={"DAGUERRE_URL": running_app, "DAGUERRE_DATA_DIR": str(tmp_path / "data")},  # where the app wrote mcp-token
        cwd=str(REPO_ROOT),
    )
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()

            tools = await session.list_tools()
            names = {t.name for t in tools.tools}
            photo_names = {
                "photos_search", "photos_similar", "photos_show", "photos_describe", "photos_production_picks",
                "photos_production_framing", "photos_production_set_frame", "photos_exposure",
                "photos_duplicates", "photos_timeline", "photos_library", "videos_list", "videos_describe", "videos_export_clip",
                "photos_add_folder", "photos_album", "photos_export", "photos_match_reference",
                "photos_edits", "photos_set_edits", "photos_sidecar",
                "image_engines", "image_tools", "image_call", "image_develop_photo", "image_create_layered_document", "image_create_layered_photo", "image_import_compositor", "image_open_editor",
            }
            frozen = json.loads((REPO_ROOT / 'daguerre_hoard/studio-catalog.json').read_text(encoding='utf-8'))
            every = {t['name'] for group in frozen.values() for t in group}
            assert names == {t['name'] for t in listed([t for group in frozen.values() for t in group])}
            # What changed name is listed once; the earlier name still answers.
            assert every - names and all(n.startswith(('craft_', 'vectorcraft_')) for n in every - names)
            earlier = await session.call_tool('craft_engines', {})
            assert not earlier.isError and json.loads(earlier.content[0].text).keys() == json.loads((await session.call_tool('image_engines', {})).content[0].text).keys()
            assert photo_names <= names
            for tool in (t for t in tools.tools if t.name in photo_names):
                assert "Keywords:" in tool.description, tool.name
                assert tool.annotations is not None and tool.annotations.openWorldHint is False, tool.name
                assert tool.annotations.destructiveHint is False, tool.name
            read_only = {t.name for t in tools.tools if t.name in photo_names and t.annotations.readOnlyHint}
            assert read_only == photo_names - {
                "photos_production_set_frame",
                "photos_add_folder", "photos_album", "photos_export", "photos_match_reference", "videos_export_clip",
                "photos_set_edits", "photos_sidecar",
                "image_call", "image_develop_photo", "image_create_layered_document", "image_create_layered_photo", "image_import_compositor", "image_open_editor",
            }
            if os.environ.get('DAGUERRE_NATIVE_TESTS') == '1':
                for engine, owner in OWN_NAMES.items():
                    result = await session.call_tool('craft_tools', {'engine': engine})
                    assert not result.isError
                    manifest = REPO_ROOT / 'native' / 'catalogs' / f'{owner}.json'
                    expected = json.loads(manifest.read_text(encoding='utf-8'))['tools']
                    assert json.loads(result.content[0].text)['tools'] == expected
                created = await session.call_tool('craft_create_layered_document', {'name': 'MCP Craft verification', 'width': 64, 'height': 48, 'background': '#315c7e'})
                assert created.isError is not True
                artifact = json.loads(created.content[0].text)
                assert Path(artifact['native_path']).is_file() and Path(artifact['preview_path']).is_file()
                from tests.test_compositor import make_comp
                package = tmp_path / 'mcp-import.comp'
                make_comp(package)
                imported = await session.call_tool('craft_import_compositor', {'source_path': str(package)})
                assert imported.isError is not True
                conversion = json.loads(imported.content[0].text)
                assert conversion['status'] == 'imported', conversion
                assert conversion['preview_sha256'] == conversion['readback_sha256']
                assert len(conversion['readback']['layers']) == 3

            search_tool = next(t for t in tools.tools if t.name == "photos_search")
            assert search_tool.inputSchema["properties"]["orientation"]["anyOf"][0]["enum"] == ["landscape", "portrait"]

            # B1 (live report): a default search/similar call must never carry
            # an image -- a text-only model's turn failed the moment one did.
            result = await session.call_tool("photos_search", {"query": "a red square", "limit": 5})
            assert result.isError is not True
            text_blocks = [c for c in result.content if c.type == "text"]
            image_blocks = [c for c in result.content if c.type == "image"]
            assert len(text_blocks) == 1 and len(image_blocks) == 0
            payload = json.loads(text_blocks[0].text)
            assert payload["results"][0]["n"] == 1
            assert payload["results"][0]["path"].endswith("red.jpg")
            assert payload["results"][0]["relevance"] in ("strong", "medium", "weak")
            assert "contact_sheet_jpeg_base64" not in payload
            assert payload["returned"] == payload["indexed_total"] == len(payload["results"])
            photo_id = payload["results"][0]["id"]
            measured = await session.call_tool("photos_exposure", {"photo_id": photo_id, "ev": 1})
            assert not measured.isError and len(measured.content) == 1
            assert json.loads(measured.content[0].text)["after"]["visible"] > 0
            masked = await session.call_tool("photos_exposure", {"photo_id": photo_id, "previews": True})
            assert not masked.isError and len(masked.content) == 4
            assert all(item.mimeType == "image/png" for item in masked.content[1:])
            picks = await session.call_tool("photos_production_picks", {"photo_ids": [photo_id]})
            assert not picks.isError
            assert json.loads(picks.content[0].text)["photo_ids"] == [photo_id]
            made = await session.call_tool("photos_production_create", {"title": "Framing", "photo_ids": [photo_id]})
            board = json.loads(made.content[0].text)
            frame = {"board_id": board["id"], "key": board["shots"][0]["key"],
                     "revision": board["revision"], "subject": [0.8, 0.1, 0.98, 0.6]}
            preview = await session.call_tool("photos_production_framing", frame)
            assert not preview.isError
            assert len(json.loads(preview.content[0].text)["choices"]) == 4
            saved = await session.call_tool("photos_production_set_frame", {**frame, "format": "9:16"})
            assert not saved.isError
            shot = json.loads(saved.content[0].text)["shots"][0]
            assert "frame.png" in shot["frame_url"] and not shot["framing"]["clipped"]

            # Only a call that explicitly asks for it (a multimodal turn) gets one.
            with_sheet = await session.call_tool(
                "photos_search", {"query": "a red square", "limit": 5, "contact_sheet": True}
            )
            sheet_images = [c for c in with_sheet.content if c.type == "image"]
            assert len(sheet_images) == 1
            assert sheet_images[0].mimeType == "image/jpeg"
            assert len(base64.b64decode(sheet_images[0].data)) <= 200 * 1024

            similar_default = await session.call_tool("photos_similar", {"photo_id": photo_id})
            assert [c.type for c in similar_default.content] == ["text"]

            shown = await session.call_tool("photos_show", {"ids": [photo_id, "0" * 32]})
            assert shown.isError is not True
            meta = json.loads(shown.content[0].text)
            assert meta["shown"][0]["id"] == photo_id and meta["not_found"] == ["0" * 32]
            assert [c.type for c in shown.content] == ["text", "image"]

            album = await session.call_tool("photos_album", {"name": "Reds", "photo_ids": [photo_id]})
            assert json.loads(album.content[0].text)["added"] == 1

            exported = await session.call_tool("photos_export", {"ids": [photo_id, photo_id], "title": "Ordered pair"})
            assert exported.isError is not True and [c.type for c in exported.content] == ["text"]
            export = json.loads(exported.content[0].text)
            manifest = json.loads(Path(export["files"]["manifest"]).read_text(encoding="utf-8"))
            assert [p["id"] for p in manifest["photos"]] == [photo_id, photo_id]
            assert export["complete"] and export["returned"] == 2
            assert httpx.get(export["gallery_url"], timeout=2).status_code == 200

            repeated = await session.call_tool("photos_export", {"ids": [photo_id, photo_id], "title": "Ordered pair"})
            assert json.loads(repeated.content[0].text)["id"] == export["id"]

            matched = await session.call_tool('photos_match_reference', {'reference_id': photo_id, 'ids': [photo_id]})
            assert matched.isError is not True and [c.type for c in matched.content] == ['text']
            match = json.loads(matched.content[0].text)
            assert match['original_modified'] is False and match['photos'][0]['id'] == photo_id
            assert httpx.get(running_app + match['photos'][0]['output_url'], timeout=2).headers['content-type'] == 'image/png'

            timeline = await session.call_tool("photos_timeline", {})
            assert "years" in json.loads(timeline.content[0].text)

            # videos: key frames with timestamps, through the real protocol
            vlist = await session.call_tool("videos_list", {})
            assert vlist.isError is not True
            vitems = json.loads(vlist.content[0].text)
            assert vitems["count"] == 1 and vitems["results"][0]["name"] == "clip.mp4"
            vdesc = await session.call_tool("videos_describe", {"video_id": vitems["results"][0]["id"]})
            frames = json.loads(vdesc.content[0].text)["frames"]
            assert [f["timestamp"] for f in frames] == ["00:00", "00:12"]
            frame_hit = await session.call_tool("photos_search", {"query": "blue", "frames": "only", "limit": 2})
            top = json.loads(frame_hit.content[0].text)["results"][0]
            assert top["timestamp"] == "00:00" and top["video_name"] == "clip.mp4"
            frame_view = await session.call_tool("photos_show", {"ids": [frames[0]["id"]]})
            assert [c.type for c in frame_view.content] == ["text", "image"]
            bad_video = await session.call_tool("videos_describe", {"video_id": "0" * 32})
            assert bad_video.isError is True and "videos_list" in bad_video.content[0].text

            lib_result = await session.call_tool("photos_library", {})
            assert lib_result.isError is not True
            assert json.loads(lib_result.content[0].text)["photo_count"] == 1

            bad_result = await session.call_tool("photos_describe", {"photo_id": "nope"})
            assert bad_result.isError is True
            assert "not_found:" in bad_result.content[0].text
            assert "photos_search" in bad_result.content[0].text  # tells the model how to recover

            bad_filter = await session.call_tool("photos_search", {"query": "x", "month": 13})
            assert bad_filter.isError is True and "invalid_argument" in bad_filter.content[0].text


@pytest.mark.asyncio
async def test_mcp_adapter_reports_app_not_running(tmp_path):
    params = StdioServerParameters(
        command=sys.executable,
        args=[str(REPO_ROOT / "daguerre_hoard" / "mcp_server.py")],
        env={"DAGUERRE_URL": f"http://127.0.0.1:{_free_port()}"},
        cwd=str(tmp_path),
    )
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            result = await session.call_tool("photos_library", {})
            assert result.isError is True
            assert "daguerre_unavailable" in result.content[0].text
            assert "Iniciar Daguerre.cmd" in result.content[0].text
