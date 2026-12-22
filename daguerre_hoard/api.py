"""FastAPI application: HTTP surface for the UI and for the agent
(`/api/agent/*`, which returns exactly what the MCP adapter returns).

UI routes and agent routes share the same `Library` calls; only the agent
routes are written to the `agent_calls` audit table, so "What the
assistant did" never shows the human's own clicks."""
from __future__ import annotations

import time
from pathlib import Path
from typing import Any, Literal, Literal
from urllib.parse import quote, urlparse

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, model_validator
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import __version__, db as dbmod
from .config import DISPLAY_NAME, SERVICE_SLUG, Settings
from .craft_engines import CraftEngineError
from .hoard_link import family, proc, tokens
from .hoard_link.copilot import install_copilot
from .hoard_link.guard import install_guard
from .library import ID_RE, Library, NotFoundError, ValidationError
from .production_delivery import DeliveryError

NO_UI_HTML = f"""<!doctype html>
<html><head><meta charset="utf-8"><title>{DISPLAY_NAME}</title></head>
<body style="font-family: system-ui; max-width: 640px; margin: 4rem auto; color: #222">
<h1>{DISPLAY_NAME}</h1>
<p>The API is running, but the frontend has not been built yet.</p>
<pre>cd frontend
npm ci
npm run build</pre>
<p>Then restart the app. The API itself is usable at <code>/api/health</code>.</p>
</body></html>"""


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


class FamilyRefBody(BaseModel):
    uri: str
    locator: str | None = None
    revision: str


class FamilyAssetBody(BaseModel):
    file: FamilyRefBody
    mime: str
    sha256: str
    size_bytes: int = Field(ge=0)


class FamilyScopeBody(BaseModel):
    sphere: str
    project: str | None = None
    world: str | None = None


class StillBody(BaseModel):
    source: FamilyRefBody
    at_ms: int = Field(ge=0)
    image: FamilyAssetBody


class StillPayloadBody(BaseModel):
    frames: list[StillBody] = Field(min_length=1)
    album_title: str = Field(min_length=1)


class StillDeliveryBody(BaseModel):
    v: Literal[1]
    request_id: str
    flow_id: str
    origin: FamilyRefBody
    scope: FamilyScopeBody
    project: FamilyRefBody
    payload: StillPayloadBody


class DeliveryReceiptBody(BaseModel):
    request_id: str


class ProductionSendBody(BaseModel):
    target: Literal["prospero", "vitruvius", "seurat", "atlas"]
    project: FamilyRefBody
    scope: FamilyScopeBody
    revision: str | None = None
    request_id: str | None = None
    flow_id: str | None = None
    frame_rate: float = 24
    style: FamilyRefBody | None = None
    design_project: FamilyRefBody | None = None
    shot_keys: list[str] | None = None
    poses: list[str] | None = None
    unit: Literal["mm", "cm", "m"] = "m"


class ProductionProjectsBody(BaseModel):
    app: Literal["atlas", "vitruvius"] = "atlas"


class AgentProductionSendBody(ProductionSendBody):
    board_id: str


class ProductionDeliveryBody(DeliveryReceiptBody):
    board_id: str


class ProductionListBody(BaseModel):
    q: str = ""


class AgentProductionResendBody(ProductionDeliveryBody):
    revision: str | None = None


class ProductionPicksBody(BaseModel):
    photo_ids: list[str]


class ProductionPhotosBody(BaseModel):
    photo_ids: list[str]
    album_id: str | None = None


class AgentProductionAppendBody(ProductionPhotosBody):
    board_id: str


class ProductionAppendBoardBody(BaseModel):
    source_id: str
    source_revision: str | None = None
    shot_keys: list[str] | None = None


class AgentProductionAppendBoardBody(ProductionAppendBoardBody):
    board_id: str


class ProductionOrderBody(BaseModel):
    keys: list[str]
    remove_keys: list[str] | None = None


class AgentProductionOrderBody(ProductionOrderBody):
    board_id: str


class ProductionBoardBody(ProductionPhotosBody):
    title: str


class ProductionCopyBody(BaseModel):
    revision: str | None = None
    title: str | None = None
    shot_keys: list[str] | None = None


class ProductionBoardRef(BaseModel):
    board_id: str
    revision: str | None = None


class ProductionCompareBody(BaseModel):
    board_id: str
    revision: str
    against: str | None = None


class AgentProductionCopyBody(ProductionCopyBody):
    board_id: str


class ProductionRestoreBody(BaseModel):
    revision: str


class AgentProductionRevisionRestoreBody(ProductionRestoreBody):
    board_id: str


class AgentProductionRestoreBody(AgentProductionRevisionRestoreBody):
    key: str


class ProductionShotRef(BaseModel):
    board_id: str
    key: str


class ProductionShotDeliveryBody(ProductionShotRef):
    revision: str | None = None


class ProductionShotBody(BaseModel):
    photo_id: str | None = None
    caption: str | None = None
    duration_ms: int | None = Field(default=None, ge=0)


class AgentProductionShotBody(ProductionShotBody):
    board_id: str
    key: str


class ExposureBody(BaseModel):
    photo_id: str
    ev: float = Field(default=0, ge=-2, le=2)
    previews: bool = False
    verify: bool = False


class FramingBody(BaseModel):
    revision: str
    subject: list[float] = Field(min_length=4, max_length=4)


class SetFrameBody(BaseModel):
    revision: str
    format: Literal["16:9", "1:1", "4:5", "9:16", "original"]
    subject: list[float] | None = None
    placement: Literal["center", "subject"] = "subject"


class AgentFramingBody(FramingBody, ProductionShotRef):
    pass


class AgentSetFrameBody(SetFrameBody, ProductionShotRef):
    pass


class ProductionShotDurationsBody(BaseModel):
    duration_ms: int = Field(ge=0)
    shot_keys: list[str] | None = None


class AgentProductionShotDurationsBody(ProductionShotDurationsBody):
    board_id: str


class ProductionShotCaptionsBody(BaseModel):
    captions: dict[str, str]


class AgentProductionShotCaptionsBody(ProductionShotCaptionsBody):
    board_id: str


class AlbumIdBody(BaseModel):
    album_id: str


class AlbumNameBody(BaseModel):
    name: str


class AgentAlbumNameBody(AlbumNameBody):
    album_id: str


class AlbumOrderBody(BaseModel):
    photo_ids: list[str]


class AgentAlbumOrderBody(AlbumOrderBody):
    album_id: str


class AlbumCoverBody(BaseModel):
    photo_id: str | None


class DocumentImportBody(BaseModel):
    uri: str
    album_id: str | None = None


class CaptionTextBody(BaseModel):
    caption: str


SEARCH_FILTERS = ("taken_after", "taken_before", "year", "month", "place", "folder", "camera", "orientation", "min_megapixels", "has_gps", "frames", "rating", "text", "root_id")


class SearchBody(BaseModel):
    query: str | None = None
    filters: dict = Field(default_factory=dict)
    limit: int = 12
    offset: int = 0
    min_score: float | None = None
    contact_sheet: bool = False

    @model_validator(mode="before")
    @classmethod
    def _as_published(cls, data: Any) -> Any:
        """The tool publishes its filters one by one (year, folder...): they arrive so from the other apps, and without this
        the search answered as if nobody had asked for them."""
        if not isinstance(data, dict):
            return data
        loose = {key: data[key] for key in SEARCH_FILTERS if data.get(key) is not None}
        return {**data, "filters": {**loose, **(data.get("filters") or {})}} if loose else data


class SimilarBody(BaseModel):
    photo_id: str | None = None
    path: str | None = None
    limit: int = 12
    offset: int = 0
    min_score: float | None = None
    contact_sheet: bool = False


class ShowBody(BaseModel):
    ids: list[str]
    size: int = 768


class DescribeBody(BaseModel):
    photo_id: str
    caption: bool = False


class ProductionTitleBody(BaseModel):
    title: str


class ProductionVideoBody(BaseModel):
    revision: str | None = None
    captions: bool = True
    format: str = "16:9"


class ExportBody(BaseModel):
    ids: list[str]
    title: str = "Photo selection"


class ReferenceMatchBody(BaseModel):
    reference_id: str
    ids: list[str]
    strength: float = 1.0
    long_edge: int = 1600


class PhotoIdBody(BaseModel):
    photo_id: str


class SetEditsBody(BaseModel):
    """Only the fields that are present change; `recipe` settings set to null are cleared."""

    photo_id: str
    recipe: dict[str, Any] | None = None
    rating: Any = None
    label: str | None = None
    keywords: list[str] | None = None


class DevelopBody(BaseModel):
    photo_ids: list[str]
    recipe: dict[str, Any] | None = None
    from_photo: str = ""


class UiEditsBody(BaseModel):
    recipe: dict[str, Any] | None = None
    rating: Any = None
    label: str | None = None
    keywords: list[str] | None = None
    write_sidecar: bool = True


class SidecarBody(BaseModel):
    photo_id: str
    action: Literal["read", "write"] = "read"


class CraftEngineBody(BaseModel):
    engine: str


class CraftCallBody(BaseModel):
    engine: str
    calls: list[dict[str, Any]]


class ImageEditorBody(BaseModel):
    engine: str
    artifact_id: str


class CraftLayeredDocumentBody(BaseModel):
    name: str = "Daguerre canvas"
    width: int = 512
    height: int = 384
    background: str = "#315c7e"


class CraftDevelopBody(BaseModel):
    photo_id: str
    exposure: float
    output_format: str = "png"
    long_edge: int = 0


class CraftPhotoBody(BaseModel):
    photo_id: str


class CraftCompositorBody(BaseModel):
    source_path: str
    preflight_only: bool = False


class DuplicatesBody(BaseModel):
    kind: str = "exact"
    limit: int = 10
    include_ids: bool = False


class VideosListBody(BaseModel):
    folder: str | None = None
    limit: int = 20
    offset: int = 0


class VideoBody(BaseModel):
    video_id: str
    frames_limit: int | None = None


class VideoClipBody(BaseModel):
    video_id: str
    start_s: float
    end_s: float


class VideoSettingsBody(BaseModel):
    enabled: bool | None = None
    max_frames: int | None = None
    interval_s: float | None = None


class TimelineBody(BaseModel):
    year: int | None = None


class AddFolderBody(BaseModel):
    path: str


class BatchKeywordsBody(BaseModel):
    photo_ids: list[str]
    keywords: list[str]


class BatchRatingBody(BaseModel):
    photo_ids: list[str]
    rating: int | None = Field(ge=-1, le=5)


class AlbumBody(BaseModel):
    name: str
    photo_ids: list[str] = Field(default_factory=list)


class AlbumRemoveBody(BaseModel):
    photo_ids: list[str]


class RootBody(BaseModel):
    path: str
    excluded_globs: list[str] = Field(default_factory=list)


class RootExcludesBody(BaseModel):
    excluded_globs: list[str]


class ScanBody(BaseModel):
    root_id: int | None = None


class SettingsBody(BaseModel):
    ollama_base_url: str | None = None
    ollama_model: str | None = None
    translate_search: bool | None = None
    xmp_sidecars: bool | None = None


class CaptionBatchBody(BaseModel):
    limit: int = 500


class BackendConfigBody(BaseModel):
    """PUT /api/backend/config -- UI only, never an agent endpoint. Every
    field is optional and an empty string clears that override; None
    leaves it untouched. The token is write-only: it is never read back."""

    faustus_url: str | None = None
    faustus_token: str | None = None
    vision_url: str | None = None
    vision_model: str | None = None
    llm_url: str | None = None
    llm_model: str | None = None


def _summarise_validation(exc: RequestValidationError) -> str:
    parts = []
    for err in exc.errors()[:5]:
        loc_parts = list(err.get("loc", ()))
        if loc_parts and loc_parts[0] in ("body", "query", "path"):
            loc_parts = loc_parts[1:]
        loc = ".".join(str(x) for x in loc_parts)
        parts.append(f"{loc or 'body'}: {err.get('msg', 'invalid')}")
    return "; ".join(parts) or "invalid request"


def _check_id(photo_id: str) -> str:
    if not ID_RE.match(photo_id or ""):
        raise ApiError(400, "invalid_argument", "photo ids are 32 lowercase hex characters")
    return photo_id


def _check_optional_url(field: str, value: str | None) -> None:
    """An empty string clears an override and is always fine; a non-empty
    value must look like an http(s) URL (same check as the Ollama field)."""
    if not value:
        return
    parsed = urlparse(value.strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ApiError(400, "invalid_argument", f"{field} must look like http://127.0.0.1:PORT")


def create_app(data_dir: Path, static_dir: Path | None = None, port: int = 8814, *, automatic: bool = True, demo: bool = False) -> FastAPI:
    settings = Settings(data_dir=data_dir, port=port, demo=demo)
    lib = Library(settings, automatic=automatic)

    # The per-tool routes run the assistant's tools: they need the same bearer token as POST /api/agent/call
    # (data/mcp-token), which the MCP adapter sends.
    token_file = settings.data_dir / "mcp-token"
    tokens.read_or_create_token(token_file)

    def require_agent_token(request: Request) -> None:
        if not tokens.check_bearer(request.headers.get("authorization"), tokens.read_token(token_file) or ""):
            raise ApiError(401, "unauthorized", "Missing or invalid MCP token (see data/mcp-token).")

    agent_auth = [Depends(require_agent_token)]

    app = FastAPI(title=DISPLAY_NAME, docs_url=None, redoc_url=None, openapi_url=None)
    # The shared request guard (loopback Host, Origin and Fetch Metadata rules; DAGUERRE_ALLOWED_HOSTS opens a LAN
    # name or a tailnet). strict_ports keeps the old rule that the Host names this app's own port.
    install_guard(app, port_getter=lambda: port, allowed_env="DAGUERRE_ALLOWED_HOSTS", strict_ports=True)
    app.state.library = lib
    app.state.shutdown = lib.close

    @app.on_event('shutdown')
    async def close_library():
        import asyncio
        await asyncio.to_thread(lib.close)

    # -- error shape: always {"error": code, "message": text} ------------- #
    @app.exception_handler(ApiError)
    async def _api_error(request: Request, exc: ApiError):
        return JSONResponse({"error": exc.code, "message": exc.message}, status_code=exc.status)

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(request: Request, exc: StarletteHTTPException):
        code = {404: "not_found", 405: "method_not_allowed"}.get(exc.status_code, "http_error")
        message = exc.detail if isinstance(exc.detail, str) else "request failed"
        if exc.status_code == 404:
            message = f"no such endpoint: {request.url.path}"
        return JSONResponse({"error": code, "message": message}, status_code=exc.status_code)

    @app.exception_handler(RequestValidationError)
    async def _validation_error(request: Request, exc: RequestValidationError):
        message = _summarise_validation(exc)
        path = request.url.path
        if path.startswith("/api/agent/"):
            lib.log_agent_call(path.rsplit("/", 1)[-1], "(rejected: invalid arguments)", False, 0.0, message)
        return JSONResponse({"error": "invalid_argument", "message": message}, status_code=400)

    def run(fn, *, tool: str | None = None, args: dict | None = None) -> Any:
        """Run a Library call, map its errors, and audit it when `tool` is set."""
        start = time.perf_counter()
        try:
            result = fn()
        except (ValidationError, NotFoundError, CraftEngineError) as exc:
            if tool:
                lib.log_agent_call(tool, _args_summary(args), False, (time.perf_counter() - start) * 1000, str(exc))
            if isinstance(exc, NotFoundError):
                raise ApiError(404, "not_found", str(exc)) from None
            raise ApiError(400, "invalid_argument", str(exc)) from None
        except DeliveryError as exc:                     # another app of the family is off, or answered something else
            if tool:
                lib.log_agent_call(tool, _args_summary(args), False, (time.perf_counter() - start) * 1000, str(exc))
            raise ApiError(503 if exc.retryable else 409, exc.code, exc.code.replace("_", " ")) from None
        except Exception as exc:  # noqa: BLE001
            if tool:
                lib.log_agent_call(tool, _args_summary(args), False, (time.perf_counter() - start) * 1000, str(exc))
            raise ApiError(500, "internal_error", f"{type(exc).__name__}: {exc}") from None
        if tool:
            lib.log_agent_call(tool, _args_summary(args), True, (time.perf_counter() - start) * 1000, None)
        return result

    # -- health -------------------------------------------------------- #
    @app.get("/api/health")
    def health():
        c = lib.conn
        return {
            "service": SERVICE_SLUG,
            "name": DISPLAY_NAME,
            "version": __version__,
            "status": "ok",
            "hoard_link": family.health_block(),
            "photo_count": c.execute("SELECT COUNT(*) c FROM photos WHERE missing = 0 AND video_id IS NULL").fetchone()["c"],
            "video_count": c.execute("SELECT COUNT(*) c FROM videos WHERE missing = 0").fetchone()["c"],
            "roots": c.execute("SELECT COUNT(*) c FROM roots").fetchone()["c"],
            "embedder": lib.embedder.name,
        }

    # -- library / roots / jobs (UI) ------------------------------------ #
    @app.get("/api/library")
    def library_status():
        return lib.library_status()

    @app.get("/api/places")
    def places():
        return lib.places()

    @app.get("/api/places/by-key/{key}/photos")
    def photos_at_place(key: str, limit: int = 60, offset: int = 0):
        return run(lambda: lib.photos_at_place(key, limit, offset))

    @app.get("/api/places/by-key/{key}")
    def place_by_key(key: str):
        # hoard://daguerre/place/<key> (the id the family memory gives a place) -> the group the Places page opens.
        return run(lambda: lib.place_by_key(key))

    @app.get("/api/photos")
    def list_photos(
        limit: int = 60,
        offset: int = 0,
        taken_after: str | None = None,
        taken_before: str | None = None,
        year: int | None = None,
        month: int | None = None,
        place: str | None = None,
        folder: str | None = None,
        camera: str | None = None,
        orientation: str | None = None,
        min_megapixels: float | None = None,
        has_gps: bool | None = None,
        frames: str | None = None,
        rating: str | None = None,
        text: str | None = None,
        root_id: int | None = None,
    ):
        filters = {
            k: v
            for k, v in dict(
                taken_after=taken_after, taken_before=taken_before, year=year, month=month,
                place=place, folder=folder, camera=camera, orientation=orientation,
                min_megapixels=min_megapixels, has_gps=has_gps, frames=frames, rating=rating, text=text, root_id=root_id,
            ).items()
            if v is not None
        }
        return run(lambda: lib.list_photos(filters=filters, limit=limit, offset=offset))

    @app.get("/api/photos/{photo_id}")
    def get_photo(photo_id: str):
        _check_id(photo_id)
        return run(lambda: lib.describe(photo_id, caption=False))

    @app.get("/api/photos/{photo_id}/production-uses")
    def photo_production_uses(photo_id: str):
        return run(lambda: lib.production_photo_uses(photo_id))

    @app.get("/api/photos/{photo_id}/thumbnail")
    def get_thumbnail(photo_id: str):
        _check_id(photo_id)
        p = run(lambda: lib.thumbnail_file(photo_id))
        if not p.exists():
            raise ApiError(404, "not_found", "thumbnail not ready")
        return FileResponse(p, media_type="image/webp", headers={"Cache-Control": "private, max-age=3600"})

    @app.get("/api/photos/{photo_id}/exposure")
    def exposure(photo_id: str, ev: float = 0, previews: bool = False, verify: bool = False):
        _check_id(photo_id)
        return run(lambda: lib.photo_exposure(photo_id, ev, previews, verify))

    @app.get("/api/photos/{photo_id}/exposure.png")
    def download_exposure(photo_id: str, ev: float, sha256: str):
        _check_id(photo_id)
        data, digest = run(lambda: lib.photo_exposure(photo_id, ev, download_sha256=sha256))
        return Response(data, media_type="image/png", headers={
            "Cache-Control": "no-store", "X-Content-SHA256": digest,
            "Content-Disposition": f'attachment; filename="exposure-{photo_id}-{ev:+.2f}EV.png"',
        })

    @app.get("/api/photos/{photo_id}/preview")
    def get_preview(photo_id: str, size: int = 1600, original: bool = False, orientation: int | None = None):
        """Large JPEG of the photo as it is developed (handles HEIC/TIFF, which browsers cannot show, and EXIF
        rotation). ``original`` gives it without its recipe: what the page develops while a slider moves."""
        _check_id(photo_id)
        data = run(lambda: lib.render_preview(photo_id, size=size, original=original, orientation=orientation))
        return Response(data, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=600"})

    @app.get("/api/photos/{photo_id}/developed")
    def get_developed(photo_id: str, format: str = "jpg", size: int = 0):
        """The developed photo as a file, at full size unless ``size`` gives its longest side."""
        _check_id(photo_id)
        path, name = run(lambda: lib.developed_file(photo_id, format, size))
        return FileResponse(path, filename=name, headers={"Cache-Control": "no-cache"})

    @app.get("/api/photos/{photo_id}/develop-suggestion")
    def develop_suggestion(photo_id: str):
        _check_id(photo_id)
        return {"recipe": run(lambda: lib.suggest_recipe(photo_id))}

    @app.post("/api/photos/develop")
    def develop_photos(body: DevelopBody):
        return run(lambda: lib.develop_many(body.photo_ids, body.recipe, body.from_photo))

    @app.post("/api/photos/{photo_id}/open")
    def open_in_explorer(photo_id: str):
        _check_id(photo_id)
        row = run(lambda: lib._resolve_photo(photo_id, None))
        path = Path((row["video_id"] and lib._video_path(row["video_id"])) or row["path"])  # a frame reveals its video
        if not path.exists():
            raise ApiError(404, "not_found", f"the file is not reachable right now: {path}")
        # The path is passed as one argument (never spliced into a command string), so a quote or a comma in a
        # file name cannot change what is run; Explorer selects the file, other systems open its folder.
        if not proc.reveal_in_file_manager(path):
            raise ApiError(400, "unsupported_platform", "no file manager could be started on this system.")
        return {"ok": True}

    # -- videos: key frames linked to their video (UI) ------------------------ #
    @app.get("/api/videos")
    def list_videos(folder: str | None = None, limit: int = 60, offset: int = 0):
        return run(lambda: lib.list_videos(folder, limit, offset))

    @app.get("/api/videos/{video_id}")
    def get_video(video_id: str):
        return run(lambda: lib.get_video(video_id))

    @app.get("/api/videos/{video_id}/stream")
    def stream_video(video_id: str):
        """The original video for the in-page player (read-only; supports Range so seeking works)."""
        path = run(lambda: lib.video_file(video_id))
        return FileResponse(path, headers={"Cache-Control": "private, max-age=600"})

    @app.post("/api/videos/{video_id}/export")
    def export_video_clip(video_id: str, body: VideoClipBody):
        if video_id != body.video_id:
            raise ApiError(400, "invalid_argument", "video_id must match the selected video")
        return run(lambda: lib.export_video_clip(video_id, body.start_s, body.end_s))

    @app.post("/api/agent/videos_export_clip", dependencies=agent_auth)
    def agent_export_video_clip(body: VideoClipBody):
        return run(lambda: lib.export_video_clip(body.video_id, body.start_s, body.end_s),
                   tool="videos_export_clip", args=body.model_dump())

    @app.get("/api/video-settings")
    def get_video_settings():
        return lib.video_settings()

    @app.post("/api/video-settings")
    def set_video_settings(body: VideoSettingsBody):
        return run(lambda: lib.set_video_settings(body.enabled, body.max_frames, body.interval_s))

    @app.get("/api/roots")
    def list_roots():
        return lib.list_roots()

    @app.post("/api/roots")
    def add_root(body: RootBody):
        return run(lambda: lib.add_root(body.path, added_by="user", excluded_globs=body.excluded_globs))

    @app.put("/api/roots/{root_id}")
    def update_root(root_id: int, body: RootExcludesBody):
        return run(lambda: lib.update_root_excludes(root_id, body.excluded_globs))

    @app.delete("/api/roots/{root_id}")
    def remove_root(root_id: int):
        run(lambda: lib.remove_root(root_id))
        return {"ok": True}

    @app.post("/api/scan")
    def start_scan(body: ScanBody):
        return {"job_id": run(lambda: lib.start_scan(body.root_id))}

    @app.get("/api/jobs")
    def list_jobs(limit: int = 10):
        return lib.jobs.list(limit=limit)

    @app.get("/api/jobs/{job_id}")
    def get_job(job_id: str):
        job = lib.jobs.get(job_id)
        if not job:
            raise ApiError(404, "not_found", "job not found")
        return job

    # -- UI versions of the search tools (not audited) --------------------- #
    @app.post("/api/search")
    def ui_search(body: SearchBody):
        # UI-only: automatically translates a non-English query to English
        # first (the MCP tool tells the agent to translate itself instead,
        # so /api/agent/photos_search below always calls lib.search directly).
        return run(lambda: lib.search_translated(body.query, body.filters, body.limit, False))

    @app.post("/api/similar")
    def ui_similar(body: SimilarBody):
        return run(lambda: lib.similar(body.photo_id, body.path, body.limit, False, body.offset))

    @app.post("/api/duplicates")
    def ui_duplicates(body: DuplicatesBody):
        return run(lambda: lib.duplicates(body.kind, body.limit))

    @app.get("/api/timeline")
    def ui_timeline(year: int | None = None, samples: int = 4):
        return run(lambda: lib.timeline(year, samples=max(0, min(samples, 8))))

    @app.put("/api/photos/{photo_id}/caption")
    def ui_set_caption(photo_id: str, body: CaptionTextBody):
        return run(lambda: lib.set_photo_caption(photo_id, body.caption))

    @app.post("/api/photos/{photo_id}/caption")
    def ui_caption(photo_id: str):
        _check_id(photo_id)
        return run(lambda: lib.describe(photo_id, caption=True))

    # -- edits (rating, label, keywords, develop recipe) and their .xmp sidecars -- #
    @app.get("/api/photos/{photo_id}/edits")
    def ui_get_edits(photo_id: str):
        _check_id(photo_id)
        return run(lambda: lib.get_edits(photo_id))

    @app.put("/api/photos/{photo_id}/edits")
    def ui_set_edits(photo_id: str, body: UiEditsBody):
        _check_id(photo_id)
        patch = {k: getattr(body, k) for k in body.model_fields_set if k in ("recipe", "rating", "label", "keywords")}
        return run(lambda: lib.set_edits(photo_id, patch, write=body.write_sidecar))

    @app.post("/api/photos/{photo_id}/sidecar/read")
    def ui_read_sidecar(photo_id: str):
        _check_id(photo_id)
        return run(lambda: lib.read_sidecar(photo_id))

    @app.post("/api/photos/{photo_id}/sidecar/write")
    def ui_write_sidecar(photo_id: str):
        _check_id(photo_id)
        return run(lambda: lib.write_sidecar(photo_id))

    # -- albums ---------------------------------------------------------- #
    @app.post("/api/albums/document-import")
    def import_document(body: DocumentImportBody):
        return {"job_id": run(lambda: lib.start_document_import(body.uri, body.album_id))}

    @app.put("/api/albums/{album_id}/order")
    def set_album_order(album_id: str, body: AlbumOrderBody):
        return run(lambda: lib.set_album_order(album_id, body.photo_ids))

    @app.put("/api/albums/{album_id}/cover")
    def set_album_cover(album_id: str, body: AlbumCoverBody):
        return run(lambda: lib.set_album_cover(album_id, body.photo_id))

    @app.post("/api/family/stills")
    def receive_stills(body: StillDeliveryBody):
        return run(lambda: lib.album_from_stills(body.model_dump(exclude_none=True)))

    @app.get("/api/stills-delivery")
    def stills_delivery(request_id: str):
        return run(lambda: lib.family_delivery_get(request_id))

    @app.post("/api/production-picks")
    def suggest_production_photos(body: ProductionPicksBody):
        return run(lambda: lib.suggest_production_photos(body.photo_ids))

    @app.get("/api/production")
    def list_production_boards(q: str = ""):
        return lib.list_production_boards(q)

    @app.post("/api/production")
    def create_production_board(body: ProductionBoardBody):
        return run(lambda: lib.create_production_board(body.title, body.photo_ids, body.album_id))

    @app.get("/api/production-projects")
    def list_production_projects(app: Literal["atlas", "vitruvius"] = "atlas"):
        return run(lambda: lib.list_production_projects(app))

    @app.get("/api/production/{board_id}/deliveries")
    def production_deliveries(board_id: str):
        return run(lambda: lib.production_deliveries(board_id))

    @app.get("/api/production/{board_id}/shots/{key}/deliveries")
    def production_shot_deliveries(board_id: str, key: str, revision: str | None = None):
        return run(lambda: lib.production_shot_deliveries(board_id, key, revision))

    @app.post("/api/production/{board_id}/send")
    def send_production(board_id: str, body: ProductionSendBody):
        return run(lambda: lib.send_production_board(board_id, body.model_dump(exclude_none=True)))

    @app.post("/api/production/{board_id}/deliveries/{request_id}")
    def refresh_production_delivery(board_id: str, request_id: str):
        return run(lambda: lib.refresh_production_delivery(board_id, request_id))

    @app.post("/api/production/{board_id}/deliveries/{request_id}/resend")
    def resend_production_delivery(board_id: str, request_id: str, revision: str | None = None):
        return run(lambda: lib.resend_production_delivery(board_id, request_id, revision))

    @app.post("/api/production/{board_id}/deliveries/{request_id}/retry")
    def retry_production_delivery(board_id: str, request_id: str):
        return run(lambda: lib.retry_production_delivery(board_id, request_id))

    @app.post("/api/production/{board_id}/publication")
    def publish_production_revision(board_id: str, revision: str | None = None):
        return run(lambda: lib.publish_production_revision(board_id, revision))

    @app.patch("/api/production/{board_id}")
    def rename_production_board(board_id: str, body: ProductionTitleBody):
        return run(lambda: lib.rename_production_board(board_id, body.title))

    @app.post("/api/production/{board_id}/video")
    def production_video(board_id: str, body: ProductionVideoBody):
        return run(lambda: lib.production_video(board_id, body.revision, captions=body.captions, format=body.format))

    @app.get("/api/photos/{photo_id}/palette")
    def photo_palette(photo_id: str, colors: int = 6):
        return run(lambda: lib.photo_palette(photo_id, colors))

    @app.post("/api/photos/import")
    async def import_photo(request: Request, name: str, album_id: str | None = None, board_id: str | None = None,
                           source_uri: str = "", source_revision: str = ""):
        """One file dropped on the page: its bytes are the body."""
        from tempfile import TemporaryDirectory

        from starlette.concurrency import run_in_threadpool

        with TemporaryDirectory(prefix="drop-", dir=settings.data_dir) as folder:
            path = Path(folder) / (Path(name.replace("\\", "/")).name or "image")
            with path.open("wb") as out:
                async for chunk in request.stream():
                    out.write(chunk)
            return await run_in_threadpool(run, lambda: lib.import_files(
                [str(path)], album_id=album_id, board_id=board_id, source_uri=source_uri, source_revision=source_revision, created_by="user"))

    @app.get("/api/production/{board_id}/compare")
    def compare_production_versions(board_id: str, revision: str, against: str | None = None):
        return run(lambda: lib.compare_production_versions(board_id, revision, against))

    @app.post("/api/production/{board_id}/restore")
    def restore_production_revision(board_id: str, body: ProductionRestoreBody):
        return run(lambda: lib.restore_production_revision(board_id, body.revision))

    @app.get("/api/production/{board_id}/revisions")
    def list_production_revisions(board_id: str):
        return run(lambda: lib.list_production_revisions(board_id))

    @app.get("/api/production/{board_id}")
    def get_production_board(board_id: str, revision: str | None = None):
        return run(lambda: lib.get_production_board(board_id, revision))

    @app.post("/api/production/{board_id}/copy")
    def copy_production_board(board_id: str, body: ProductionCopyBody):
        return run(lambda: lib.copy_production_board(board_id, **body.model_dump()))

    @app.post("/api/production/{board_id}/shots")
    def append_production_photos(board_id: str, body: ProductionPhotosBody):
        return run(lambda: lib.append_production_photos(board_id, body.photo_ids, body.album_id))

    @app.post("/api/production/{board_id}/shots/from-board")
    def append_production_board_shots(board_id: str, body: ProductionAppendBoardBody):
        return run(lambda: lib.append_production_board_shots(board_id, **body.model_dump()))

    @app.put("/api/production/{board_id}/order")
    def reorder_production_shots(board_id: str, body: ProductionOrderBody):
        return run(lambda: lib.reorder_production_shots(board_id, body.keys, body.remove_keys))

    @app.patch("/api/production/{board_id}/duration")
    def set_production_shot_durations(board_id: str, body: ProductionShotDurationsBody):
        return run(lambda: lib.set_production_shot_durations(board_id, **body.model_dump()))

    @app.patch("/api/production/{board_id}/captions")
    def set_production_shot_captions(board_id: str, body: ProductionShotCaptionsBody):
        return run(lambda: lib.set_production_shot_captions(board_id, body.captions))

    @app.post("/api/production/{board_id}/shots/{key}/copy")
    def duplicate_production_shot(board_id: str, key: str):
        return run(lambda: lib.duplicate_production_shot(board_id, key))

    @app.post("/api/production/{board_id}/shots/{key}/restore")
    def restore_production_shot(board_id: str, key: str, body: ProductionRestoreBody):
        return run(lambda: lib.restore_production_shot(board_id, key, body.revision))

    @app.patch("/api/production/{board_id}/shots/{key}")
    def update_production_shot(board_id: str, key: str, body: ProductionShotBody):
        return run(lambda: lib.update_production_shot(board_id, key, **body.model_dump()))

    @app.post("/api/production/{board_id}/export")
    def export_production_board(board_id: str, revision: str | None = None):
        return run(lambda: lib.export_production_board(board_id, revision))

    @app.get("/api/production/{board_id}/shots/{key}/original")
    def download_production_original(board_id: str, key: str, revision: str | None = None):
        path, filename, mime = run(lambda: lib.production_shot_file(board_id, key, revision))
        return FileResponse(path, filename=filename, media_type=mime)

    @app.post("/api/production/{board_id}/shots/{key}/framing")
    def production_framing(board_id: str, key: str, body: FramingBody):
        return run(lambda: lib.production_framing(board_id, key, **body.model_dump()))

    @app.post("/api/production/{board_id}/shots/{key}/frame")
    def set_production_frame(board_id: str, key: str, body: SetFrameBody):
        return run(lambda: lib.set_production_frame(board_id, key, **body.model_dump()))

    @app.get("/api/production/{board_id}/shots/{key}/frame.png")
    def production_frame(board_id: str, key: str, revision: str | None = None):
        image = run(lambda: lib.production_preview(board_id, key, revision, frame=True))
        return Response(image, media_type="image/png", headers={"Content-Disposition": 'attachment; filename="frame.png"'})

    @app.get("/api/production/{board_id}/shots/{key}/preview")
    def production_preview(board_id: str, key: str, revision: str | None = None, full: bool = False):
        image = run(lambda: lib.production_preview(board_id, key, revision, full=full))
        return Response(image, media_type="image/jpeg")

    @app.get("/api/albums")
    def list_albums(q: str = ""):
        return lib.list_albums(q)

    @app.post("/api/albums/{album_id}/copy")
    def duplicate_album(album_id: str, body: AlbumNameBody):
        return run(lambda: lib.duplicate_album(album_id, body.name))

    @app.patch("/api/albums/{album_id}")
    def rename_album(album_id: str, body: AlbumNameBody):
        return run(lambda: lib.rename_album(album_id, body.name))

    @app.get("/api/albums/{album_id}")
    def get_album(album_id: str):
        return run(lambda: lib.get_album(album_id))

    @app.post("/api/albums")
    def create_album(body: AlbumBody):
        return run(lambda: lib.album(body.name, body.photo_ids, created_by="user"))

    @app.post("/api/albums/{album_id}/remove")
    def album_remove(album_id: str, body: AlbumRemoveBody):
        return run(lambda: lib.remove_from_album(album_id, body.photo_ids))

    @app.delete("/api/albums/{album_id}")
    def delete_album(album_id: str):
        run(lambda: lib.delete_album(album_id))
        return {"ok": True}

    # -- settings, model, geodata, captions ---------------------------------- #
    @app.get("/api/settings")
    def get_settings():
        from .captions import DEFAULT_BASE_URL, DEFAULT_MODEL

        return {
            "ollama_base_url": dbmod.get_setting(lib.conn, "ollama_base_url", DEFAULT_BASE_URL),
            "ollama_model": dbmod.get_setting(lib.conn, "ollama_model", DEFAULT_MODEL),
            "translate_search": lib.translate_search_enabled(),
            "xmp_sidecars": lib.xmp_sidecars_enabled(),
        }

    @app.post("/api/settings")
    def set_settings(body: SettingsBody, request: Request):
        if body.xmp_sidecars is not None and request.headers.get("authorization"):
            # Writing next to the owner's photos is the owner's decision: the Settings screen sends no token, and a
            # request carrying the assistant's bearer token (data/mcp-token) cannot flip this switch.
            raise ApiError(403, "forbidden", "Writing .xmp sidecars can only be switched on or off from Daguerre's "
                           "Settings screen, not with the assistant's token.")
        changed_legacy_vision = False
        if body.ollama_base_url is not None:
            parsed = urlparse(body.ollama_base_url.strip())
            if parsed.scheme not in ("http", "https") or not parsed.hostname:
                raise ApiError(400, "invalid_argument", "the Ollama URL must look like http://127.0.0.1:11434")
            dbmod.set_setting(lib.conn, "ollama_base_url", body.ollama_base_url.strip().rstrip("/"))
            changed_legacy_vision = True
        if body.ollama_model is not None:
            if not body.ollama_model.strip():
                raise ApiError(400, "invalid_argument", "the model name cannot be empty")
            dbmod.set_setting(lib.conn, "ollama_model", body.ollama_model.strip())
            changed_legacy_vision = True
        if body.translate_search is not None:
            lib.set_translate_search(body.translate_search)
        if body.xmp_sidecars is not None:
            lib.set_xmp_sidecars(body.xmp_sidecars)
        if changed_legacy_vision:
            # The legacy Ollama fields feed the `vision` capability's
            # explicit override (see backend.py); rebuild it so a saved
            # change takes effect on the next caption without a restart.
            lib.backend.reload()
        return get_settings()

    @app.post("/api/settings/ollama/test")
    def test_ollama():
        result = lib._captioner().test_connection()
        return {"ok": result.ok, "error": result.error}

    @app.post("/api/captions/batch")
    def caption_batch(body: CaptionBatchBody):
        return {"job_id": run(lambda: lib.start_caption_batch(body.limit))}

    @app.get("/api/model")
    def model_status():
        return lib.model_status()

    @app.post("/api/model/download")
    def model_download():
        return {"job_id": run(lib.start_model_download)}

    @app.post("/api/geocoder/download")
    def geocoder_download():
        return {"job_id": run(lib.start_geodata_download)}

    # -- shared model backend (Hoard Link) -- UI only, never agent routes -- #
    @app.get("/api/backend")
    def get_backend():
        return lib.backend_status()

    @app.put("/api/backend/config")
    def set_backend_config(body: BackendConfigBody):
        _check_optional_url("faustus_url", body.faustus_url)
        _check_optional_url("vision_url", body.vision_url)
        _check_optional_url("llm_url", body.llm_url)
        lib.backend.set_overrides(
            faustus_url=body.faustus_url,
            faustus_token=body.faustus_token,
            capability_overrides={
                "vision": (body.vision_url, body.vision_model),
                "llm": (body.llm_url, body.llm_model),
            },
        )
        return lib.backend_status()

    @app.post("/api/backend/recheck")
    def recheck_backend():
        lib.backend.reload()
        return lib.backend_status()

    # -- agent activity log ------------------------------------------------ #
    @app.get("/api/agent-calls")
    def agent_calls(limit: int = 20):
        return lib.recent_agent_calls(limit=limit)

    # -- agent tools (mirror the MCP tools one to one, audited) -------------- #
    @app.get("/api/image-engine/status")
    @app.get("/api/craft/status")
    def craft_status():
        return lib.craft_status()

    @app.post("/api/image-engine/from-photo")
    @app.post("/api/craft/from-photo")
    def craft_from_photo(body: CraftPhotoBody):
        _check_id(body.photo_id)
        return run(lambda: lib.craft_create_layered_photo(body.photo_id))

    @app.post("/api/image-engine/develop")
    @app.post("/api/craft/develop")
    def craft_develop(body: CraftDevelopBody):
        _check_id(body.photo_id)
        return run(lambda: lib.craft_develop_photo(body.photo_id, body.exposure, body.output_format, body.long_edge))

    @app.post("/api/image-engine/import-compositor")
    @app.post("/api/craft/import-compositor")
    def craft_import_compositor(body: CraftCompositorBody):
        return run(lambda: lib.craft_import_compositor(body.source_path, body.preflight_only))

    @app.get("/api/craft/artifacts/{filename}")
    def craft_artifact(filename: str):
        # Artifact IDs are random 128-bit hex names; only generated raster
        # previews/exports, PhotoCraft native documents and JSON receipts are served.
        import re

        match = re.fullmatch(r"([0-9a-f]{32})\.(dglayers|pcraft|json|png|jpg|jpeg|tif|tiff|webp|avif)", filename)
        if not match:
            raise ApiError(404, "not_found", "Craft artifact not found")
        artifact_id, extension = match.groups()
        roots = [settings.data_dir / "craft-workspace" / "exports", settings.data_dir / "craft-outputs"]
        path = next((root / filename for root in roots if (root / filename).is_file()), None)
        if path is None:
            raise ApiError(404, "not_found", "Craft artifact not found")
        return FileResponse(path, filename=filename if extension in {"pcraft", "dglayers"} else None)

    @app.post("/api/image-engine/editor")
    def image_editor(body: ImageEditorBody):
        return run(lambda: lib.image_open_editor(body.artifact_id, body.engine))

    @app.post("/api/agent/image_open_editor", dependencies=agent_auth)
    def agent_image_editor(body: ImageEditorBody):
        return run(lambda: lib.image_open_editor(body.artifact_id, body.engine), tool="image_open_editor", args=body.model_dump())

    @app.post("/api/agent/image_engines", dependencies=agent_auth)
    @app.post("/api/agent/craft_engines", dependencies=agent_auth)
    def agent_craft_engines():
        return run(lib.craft_status, tool="craft_engines", args={})

    @app.get("/api/exports/{export_id}/{filename}")
    def export_file(export_id: str, filename: str):
        if not ID_RE.fullmatch(export_id) or filename not in {"gallery.html", "manifest.json", "contact-sheet.jpg", "clip.mp4", "board.zip", "montage.mp4"}:
            raise ApiError(404, "not_found", "Export file not found")
        folder = (settings.data_dir / "exports").resolve()
        path = (folder / export_id / filename).resolve()
        if not path.is_relative_to(folder) or not path.is_file():
            raise ApiError(404, "not_found", "Export file not found")
        return FileResponse(path, filename=f"board-{export_id[:8]}.zip" if filename == "board.zip" else None)

    @app.post("/api/photos/export")
    def export_selection(body: ExportBody):
        return run(lambda: lib.export_photos(body.ids, body.title))

    @app.post("/api/agent/photos_export", dependencies=agent_auth)
    def agent_export(body: ExportBody):
        return run(lambda: lib.export_photos(body.ids, body.title), tool="photos_export", args=body.model_dump())

    @app.post("/api/photos/match-reference")
    def match_reference(body: ReferenceMatchBody):
        return run(lambda: lib.match_photos(body.reference_id, body.ids, body.strength, body.long_edge))

    @app.post("/api/agent/photos_match_reference", dependencies=agent_auth)
    def agent_match_reference(body: ReferenceMatchBody):
        return run(lambda: lib.match_photos(body.reference_id, body.ids, body.strength, body.long_edge),
                   tool="photos_match_reference", args=body.model_dump())

    @app.get("/api/reference-matches/{match_id}/{filename}")
    def reference_match_file(match_id: str, filename: str):
        import re
        if not ID_RE.fullmatch(match_id) or not re.fullmatch(r"(?:manifest\.json|(?:[1-9]|1[0-9]|20)\.png)", filename):
            raise ApiError(404, "not_found", "Reference match file not found")
        folder = (settings.data_dir / "reference-matches").resolve()
        path = (folder / match_id / filename).resolve()
        if not path.is_relative_to(folder) or not path.is_file():
            raise ApiError(404, "not_found", "Reference match file not found")
        return FileResponse(path)

    @app.post("/api/agent/image_tools", dependencies=agent_auth)
    @app.post("/api/agent/craft_tools", dependencies=agent_auth)
    def agent_craft_tools(body: CraftEngineBody):
        return run(lambda: lib.craft_tools(body.engine), tool="craft_tools", args=body.model_dump())

    @app.post("/api/agent/image_call", dependencies=agent_auth)
    @app.post("/api/agent/craft_call", dependencies=agent_auth)
    def agent_craft_call(body: CraftCallBody):
        return run(lambda: lib.craft_call(body.engine, body.calls), tool="craft_call", args=body.model_dump())

    @app.post("/api/agent/image_import_compositor", dependencies=agent_auth)
    @app.post("/api/agent/craft_import_compositor", dependencies=agent_auth)
    def agent_craft_import_compositor(body: CraftCompositorBody):
        return run(lambda: lib.craft_import_compositor(body.source_path, body.preflight_only),
                   tool="craft_import_compositor", args=body.model_dump())

    @app.post("/api/agent/image_create_layered_document", dependencies=agent_auth)
    @app.post("/api/agent/craft_create_layered_document", dependencies=agent_auth)
    def agent_craft_create_layered_document(body: CraftLayeredDocumentBody):
        return run(lambda: lib.craft_create_layered_document(body.name, body.width, body.height, body.background),
                   tool="craft_create_layered_document", args=body.model_dump())

    @app.post("/api/agent/image_create_layered_photo", dependencies=agent_auth)
    @app.post("/api/agent/craft_create_layered_photo", dependencies=agent_auth)
    def agent_craft_create_layered_photo(body: CraftPhotoBody):
        _check_id(body.photo_id)
        return run(lambda: lib.craft_create_layered_photo(body.photo_id),
                   tool="craft_create_layered_photo", args=body.model_dump())

    @app.post("/api/agent/image_develop_photo", dependencies=agent_auth)
    @app.post("/api/agent/craft_develop_photo", dependencies=agent_auth)
    def agent_craft_develop_photo(body: CraftDevelopBody):
        _check_id(body.photo_id)
        return run(lambda: lib.craft_develop_photo(body.photo_id, body.exposure, body.output_format, body.long_edge),
                   tool="craft_develop_photo", args=body.model_dump())

    @app.post("/api/agent/photos_search", dependencies=agent_auth)
    def agent_search(body: SearchBody):
        return _agent_ranked(run(
            lambda: lib.search(body.query, body.filters, body.limit, body.contact_sheet, body.offset, body.min_score),
            tool="photos_search", args=body.model_dump(),
        ))

    @app.post("/api/agent/photos_similar", dependencies=agent_auth)
    def agent_similar(body: SimilarBody):
        return _agent_ranked(run(
            lambda: lib.similar(
                body.photo_id, body.path, body.limit, body.contact_sheet, body.offset, body.min_score
            ),
            tool="photos_similar", args=body.model_dump(),
        ))

    @app.post("/api/agent/photos_show", dependencies=agent_auth)
    def agent_show(body: ShowBody):
        return run(lambda: lib.show(body.ids, body.size), tool="photos_show", args=body.model_dump())

    @app.post("/api/agent/videos_list", dependencies=agent_auth)
    def agent_videos_list(body: VideosListBody):
        return _strip_agent_urls(
            run(lambda: lib.list_videos(body.folder, body.limit, body.offset), tool="videos_list", args=body.model_dump())
        )

    @app.post("/api/agent/videos_describe", dependencies=agent_auth)
    def agent_videos_describe(body: VideoBody):
        return _strip_agent_urls(
            run(lambda: lib.get_video(body.video_id, body.frames_limit), tool="videos_describe", args=body.model_dump())
        )

    @app.post("/api/agent/photos_describe", dependencies=agent_auth)
    def agent_describe(body: DescribeBody):
        return _strip_agent_urls(
            run(lambda: lib.describe(body.photo_id, body.caption), tool="photos_describe", args=body.model_dump())
        )

    @app.post("/api/agent/photos_duplicates", dependencies=agent_auth)
    def agent_duplicates(body: DuplicatesBody):
        return run(
            lambda: lib.duplicates(body.kind, body.limit, summary=True, include_ids=body.include_ids),
            tool="photos_duplicates", args=body.model_dump(),
        )

    @app.post("/api/agent/photos_timeline", dependencies=agent_auth)
    def agent_timeline(body: TimelineBody):
        return _strip_agent_urls(run(lambda: lib.timeline(body.year), tool="photos_timeline", args=body.model_dump()))

    @app.post("/api/agent/photos_library", dependencies=agent_auth)
    def agent_library():
        return run(lambda: lib.library_status(compact=True), tool="photos_library", args={})

    @app.post("/api/agent/photos_add_folder", dependencies=agent_auth)
    def agent_add_folder(body: AddFolderBody):
        def do():
            root = lib.add_root(body.path, added_by="agent")
            job_id = lib.start_scan(root["id"])
            return {"root": {k: root[k] for k in ("id", "path", "photo_count")}, "job_id": job_id,
                    "next": "indexing runs in the background; call photos_library to see progress"}

        return run(do, tool="photos_add_folder", args=body.model_dump())

    @app.post("/api/agent/photos_album", dependencies=agent_auth)
    def agent_album(body: AlbumBody):
        return _strip_agent_urls(run(lambda: lib.album(body.name, body.photo_ids, created_by="agent"),
                   tool="photos_album", args=body.model_dump()))

    @app.post("/api/agent/photos_publish", dependencies=agent_auth)
    def agent_publish_photo(body: PhotoIdBody):
        return run(lambda: lib.publish_photo(body.photo_id), tool="photos_publish", args=body.model_dump())

    @app.post("/api/agent/album_from_stills", dependencies=agent_auth)
    def agent_receive_stills(body: StillDeliveryBody):
        envelope = body.model_dump(exclude_none=True)
        return run(lambda: lib.album_from_stills(envelope), tool="album_from_stills", args=envelope)

    @app.post("/api/agent/family_delivery_get", dependencies=agent_auth)
    def agent_stills_delivery(body: DeliveryReceiptBody):
        return run(lambda: lib.family_delivery_get(body.request_id), tool="family_delivery_get", args=body.model_dump())

    @app.post("/api/agent/photos_production_send", dependencies=agent_auth)
    def agent_send_production(body: AgentProductionSendBody):
        return run(lambda: lib.send_production_board(body.board_id, body.model_dump(exclude={"board_id"}, exclude_none=True)),
                   tool="photos_production_send", args=body.model_dump())

    @app.post("/api/agent/photos_production_projects", dependencies=agent_auth)
    def agent_list_production_projects(body: ProductionProjectsBody):
        return run(lambda: lib.list_production_projects(body.app), tool="photos_production_projects", args=body.model_dump())

    @app.post("/api/agent/photos_production_uses", dependencies=agent_auth)
    def agent_photo_production_uses(body: PhotoIdBody):
        return run(lambda: lib.production_photo_uses(body.photo_id), tool="photos_production_uses", args=body.model_dump())

    @app.post("/api/agent/photos_production_deliveries", dependencies=agent_auth)
    def agent_list_production_deliveries(body: ProductionBoardRef):
        return run(lambda: lib.production_deliveries(body.board_id), tool="photos_production_deliveries",
                   args=body.model_dump())

    @app.post("/api/agent/photos_production_shot_deliveries", dependencies=agent_auth)
    def agent_list_production_shot_deliveries(body: ProductionShotDeliveryBody):
        return run(lambda: lib.production_shot_deliveries(**body.model_dump()),
                   tool="photos_production_shot_deliveries", args=body.model_dump())

    @app.post("/api/agent/photos_production_delivery", dependencies=agent_auth)
    def agent_refresh_production_delivery(body: ProductionDeliveryBody):
        return run(lambda: lib.refresh_production_delivery(body.board_id, body.request_id),
                   tool="photos_production_delivery", args=body.model_dump())

    @app.post("/api/agent/photos_production_resend", dependencies=agent_auth)
    def agent_resend_production_delivery(body: AgentProductionResendBody):
        return run(lambda: lib.resend_production_delivery(**body.model_dump()), tool="photos_production_resend",
                   args=body.model_dump())

    @app.post("/api/agent/photos_production_retry", dependencies=agent_auth)
    def agent_retry_production_delivery(body: ProductionDeliveryBody):
        return run(lambda: lib.retry_production_delivery(body.board_id, body.request_id),
                   tool="photos_production_retry", args=body.model_dump())

    @app.post("/api/agent/photos_production_picks", dependencies=agent_auth)
    def agent_suggest_production_photos(body: ProductionPicksBody):
        return run(lambda: lib.suggest_production_photos(body.photo_ids),
                   tool="photos_production_picks", args=body.model_dump())

    @app.post("/api/agent/photos_production_list", dependencies=agent_auth)
    def agent_list_production(body: ProductionListBody | None = None):
        q = body.q if body else ""
        return run(lambda: lib.list_production_boards(q), tool="photos_production_list", args={"q": q})

    @app.post("/api/agent/photos_production_create", dependencies=agent_auth)
    def agent_create_production(body: ProductionBoardBody):
        return run(lambda: lib.create_production_board(body.title, body.photo_ids, body.album_id),
                   tool="photos_production_create", args=body.model_dump())

    @app.post("/api/agent/photos_production_copy", dependencies=agent_auth)
    def agent_copy_production(body: AgentProductionCopyBody):
        return run(lambda: lib.copy_production_board(**body.model_dump()),
                   tool="photos_production_copy", args=body.model_dump())

    @app.post("/api/agent/photos_production_reorder", dependencies=agent_auth)
    def agent_reorder_production(body: AgentProductionOrderBody):
        return run(lambda: lib.reorder_production_shots(body.board_id, body.keys, body.remove_keys),
                   tool="photos_production_reorder", args=body.model_dump())

    @app.post("/api/agent/photos_production_append", dependencies=agent_auth)
    def agent_append_production(body: AgentProductionAppendBody):
        return run(lambda: lib.append_production_photos(body.board_id, body.photo_ids, body.album_id),
                   tool="photos_production_append", args=body.model_dump())

    @app.post("/api/agent/photos_production_append_board", dependencies=agent_auth)
    def agent_append_production_board_shots(body: AgentProductionAppendBoardBody):
        return run(lambda: lib.append_production_board_shots(**body.model_dump()),
                   tool="photos_production_append_board", args=body.model_dump())

    @app.post("/api/agent/photos_production_related", dependencies=agent_auth)
    def agent_related_production(body: ProductionBoardRef):
        return run(lambda: lib.related_production_revision(body.board_id, body.revision), tool="photos_production_related",
                   args=body.model_dump())

    @app.post("/api/agent/photos_production_publish", dependencies=agent_auth)
    def agent_publish_production(body: ProductionBoardRef):
        return run(lambda: lib.publish_production_revision(body.board_id, body.revision), tool="photos_production_publish",
                   args=body.model_dump())

    @app.post("/api/agent/photos_production_compare", dependencies=agent_auth)
    def agent_compare_production(body: ProductionCompareBody):
        return run(lambda: lib.compare_production_versions(**body.model_dump()), tool="photos_production_compare",
                   args=body.model_dump())

    @app.post("/api/agent/photos_production_revisions", dependencies=agent_auth)
    def agent_list_production_revisions(body: ProductionBoardRef):
        return run(lambda: lib.list_production_revisions(body.board_id), tool="photos_production_revisions",
                   args=body.model_dump())

    @app.post("/api/agent/photos_production_export", dependencies=agent_auth)
    def agent_export_production(body: ProductionBoardRef):
        return run(lambda: lib.export_production_board(body.board_id, body.revision),
                   tool="photos_production_export", args=body.model_dump())

    @app.post("/api/agent/photos_production_get", dependencies=agent_auth)
    def agent_get_production(body: ProductionBoardRef):
        return run(lambda: lib.get_production_board(body.board_id, body.revision),
                   tool="photos_production_get", args=body.model_dump())

    @app.post("/api/agent/photos_production_duplicate_shot", dependencies=agent_auth)
    def agent_duplicate_production_shot(body: ProductionShotRef):
        return run(lambda: lib.duplicate_production_shot(body.board_id, body.key),
                   tool="photos_production_duplicate_shot", args=body.model_dump())

    @app.post("/api/agent/photos_production_restore_revision", dependencies=agent_auth)
    def agent_restore_production_revision(body: AgentProductionRevisionRestoreBody):
        return run(lambda: lib.restore_production_revision(body.board_id, body.revision),
                   tool="photos_production_restore_revision", args=body.model_dump())

    @app.post("/api/agent/photos_production_restore", dependencies=agent_auth)
    def agent_restore_production_shot(body: AgentProductionRestoreBody):
        return run(lambda: lib.restore_production_shot(**body.model_dump()), tool="photos_production_restore",
                   args=body.model_dump())

    @app.post("/api/agent/photos_exposure", dependencies=agent_auth)
    def agent_exposure(body: ExposureBody):
        return run(lambda: lib.photo_exposure(**body.model_dump()), tool="photos_exposure",
                   args=body.model_dump())

    @app.post("/api/agent/photos_production_framing", dependencies=agent_auth)
    def agent_production_framing(body: AgentFramingBody):
        return run(lambda: lib.production_framing(**body.model_dump()), tool="photos_production_framing",
                   args=body.model_dump())

    @app.post("/api/agent/photos_production_set_frame", dependencies=agent_auth)
    def agent_set_production_frame(body: AgentSetFrameBody):
        return run(lambda: lib.set_production_frame(**body.model_dump()), tool="photos_production_set_frame",
                   args=body.model_dump())

    @app.post("/api/agent/photos_production_edit", dependencies=agent_auth)
    def agent_edit_production(body: AgentProductionShotBody):
        return run(lambda: lib.update_production_shot(body.board_id, body.key,
                                                     **body.model_dump(exclude={"board_id", "key"})),
                   tool="photos_production_edit", args=body.model_dump())

    @app.post("/api/agent/photos_production_set_durations", dependencies=agent_auth)
    def agent_set_production_shot_durations(body: AgentProductionShotDurationsBody):
        return run(lambda: lib.set_production_shot_durations(**body.model_dump()),
                   tool="photos_production_set_durations", args=body.model_dump())

    @app.post("/api/agent/photos_production_set_captions", dependencies=agent_auth)
    def agent_set_production_shot_captions(body: AgentProductionShotCaptionsBody):
        return run(lambda: lib.set_production_shot_captions(**body.model_dump()),
                   tool="photos_production_set_captions", args=body.model_dump())

    @app.post("/api/agent/photos_album_origin", dependencies=agent_auth)
    def agent_album_origin(body: AlbumIdBody):
        return run(lambda: lib.still_album_receipt(body.album_id), tool="photos_album_origin", args=body.model_dump())

    @app.post("/api/agent/photos_album_copy", dependencies=agent_auth)
    def agent_duplicate_album(body: AgentAlbumNameBody):
        return _strip_agent_urls(run(lambda: lib.duplicate_album(body.album_id, body.name, created_by="agent"),
                                    tool="photos_album_copy", args=body.model_dump()))

    @app.post("/api/agent/photos_album_rename", dependencies=agent_auth)
    def agent_rename_album(body: AgentAlbumNameBody):
        return _strip_agent_urls(run(lambda: lib.rename_album(body.album_id, body.name),
                                    tool="photos_album_rename", args=body.model_dump()))

    @app.post("/api/agent/photos_album_order", dependencies=agent_auth)
    def agent_album_order(body: AgentAlbumOrderBody):
        return _strip_agent_urls(run(lambda: lib.set_album_order(body.album_id, body.photo_ids),
                                    tool="photos_album_order", args=body.model_dump()))

    @app.post("/api/agent/photos_edits", dependencies=agent_auth)
    def agent_edits(body: PhotoIdBody):
        return run(lambda: lib.get_edits(body.photo_id), tool="photos_edits", args=body.model_dump())

    @app.post("/api/agent/photos_set_edits", dependencies=agent_auth)
    def agent_set_edits(body: SetEditsBody):
        patch = {k: getattr(body, k) for k in body.model_fields_set if k in ("recipe", "rating", "label", "keywords")}
        return run(lambda: lib.set_edits(body.photo_id, patch), tool="photos_set_edits", args=body.model_dump())

    @app.post("/api/agent/photos_sidecar", dependencies=agent_auth)
    def agent_sidecar(body: SidecarBody):
        call = lib.write_sidecar if body.action == "write" else lib.read_sidecar
        return run(lambda: call(body.photo_id), tool="photos_sidecar", args=body.model_dump())

    # The family contract (Hoard Link 0.4): the shared GET /api/agent/tools +
    # POST /api/agent/call over the per-tool routes above (which stay as they
    # are), a bearer token in data/mcp-token, and one agent.call event per
    # call on the hub's bus. Descriptions come from mcp_server.py's docstrings
    # so the two catalogues never disagree.
    family.install_fastapi(app, "daguerre", str(settings.data_dir),
                           mcp_source=str(Path(__file__).with_name("mcp_server.py")))

    # The shared Faustus assistant panel: relay routes and the floating launcher. Mounted before the /api
    # catch-all and the SPA catch-all so its routes are not shadowed.
    from .hoard_link import fam_known, fam_open
    from .hoard_link.related_element import RELATED_JS

    @app.post("/api/photos/selection-pdf")
    def file_selection_pdf(body: ExportBody):
        return run(lambda: lib.file_selection_pdf(body.ids, body.title))

    @app.post("/api/photos/{photo_id}/document")
    def file_original(photo_id: str):
        return run(lambda: lib.file_photo_original(photo_id))

    @app.post("/api/photos/{photo_id}/publication")
    def publish_photo(photo_id: str):
        return run(lambda: lib.publish_photo(photo_id))

    @app.post("/api/photos/{photo_id}/ocr")
    def read_photo_text(photo_id: str, lang: str = "es"):
        return run(lambda: lib.read_photo_text(photo_id, lang))

    @app.post("/api/photos/keywords")
    def add_photo_keywords(body: BatchKeywordsBody):
        return run(lambda: lib.add_photo_keywords(body.photo_ids, body.keywords))

    @app.post("/api/photos/rating")
    def rate_photos(body: BatchRatingBody):
        return run(lambda: lib.rate_photos(body.photo_ids, body.rating))

    @app.post("/api/albums/{album_id}/publication")
    def publish_album(album_id: str):
        return run(lambda: lib.publish_album(album_id))

    @app.post("/api/albums/{album_id}/document")
    def file_album_reference(album_id: str):
        return run(lambda: lib.file_album_reference(album_id))

    @app.get("/api/family/related")
    def related_item(uri: str):
        target = fam_open.parse(uri)
        if not target or target["app"] != "daguerre":
            raise ApiError(400, "invalid_argument", "Pass a Daguerre album, photo or production board address.")
        identity = target["id"]
        match target["kind"]:
            case "album":
                result = run(lambda: lib.related_album(identity))
            case "photo":
                result = run(lambda: lib.related_photo(identity))
            case "board":
                locator = target["locator"] or ""
                revision = locator.removeprefix("revision:").partition("/")[0] if locator.startswith("revision:") else None
                result = run(lambda: lib.related_production_revision(identity, revision))
            case "board-revision":
                board_id, _, revision = identity.partition("-")
                result = run(lambda: lib.related_production_revision(board_id, revision))
            case _:
                raise ApiError(400, "invalid_argument", "Pass a Daguerre album, photo or production board address.")
        return {
            **result,
            "items": [
                {**item, "uri": item["uri"] + "#" + quote(item["locator"], safe="")}
                if item.get("locator") and "#" not in item["uri"] else item
                for item in result.get("items", [])
            ],
        }

    @app.get("/api/family/related.js")
    def related_script():
        return Response(RELATED_JS, media_type="application/javascript")

    @app.get("/api/family/related/open")
    def resolve_related(uri: str, locator: str | None = None):
        return fam_open.open_target(uri, locator)

    fam_open.install_fastapi(app)
    fam_known.install_fastapi(app)
    install_copilot(app, "daguerre", str(settings.data_dir), app_name="Daguerre's Hoard")

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
    def api_not_found(rest: str):
        raise ApiError(404, "not_found", f"no such endpoint: /api/{rest}")

    # -- static frontend -------------------------------------------------- #
    if static_dir and (static_dir / "index.html").exists():
        dist = static_dir.resolve()
        if (dist / "assets").is_dir():
            app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/{full_path:path}")
        def spa(full_path: str):
            if full_path:
                candidate = (dist / full_path).resolve()
                # only files that really live inside dist/ (no ../ escapes)
                if candidate.is_file() and candidate.is_relative_to(dist):
                    return FileResponse(candidate)
            return FileResponse(dist / "index.html", headers={"Cache-Control": "no-cache"})
    else:

        @app.get("/")
        def no_ui():
            return HTMLResponse(NO_UI_HTML)

    return app


_UI_ONLY_KEYS = {"thumbnail_url", "note_codes", "stream_url"}


def _strip_agent_urls(obj: Any) -> Any:
    """A4 (live report): every agent result carried a relative
    `thumbnail_url` (~60 characters an agent cannot fetch or use). UI
    routes keep it (rendering needs it); agent routes never do. The same
    goes for `note_codes`, which only let the UI translate the `note`."""
    if isinstance(obj, dict):
        return {k: _strip_agent_urls(v) for k, v in obj.items() if k not in _UI_ONLY_KEYS}
    if isinstance(obj, list):
        return [_strip_agent_urls(v) for v in obj]
    return obj


def _agent_ranked(payload: Any) -> Any:
    """B2 (re-walk): search/similar kept `count` next to `returned` and
    `indexed_total` "for older callers", so a default agent search still
    said count=262 -- the very number a model quoted as "I found 87
    photos". No agent tool documents `count`; agent routes drop it."""
    payload = _strip_agent_urls(payload)
    if isinstance(payload, dict):
        payload.pop("count", None)
    return payload


def _args_summary(args: dict | None) -> str:
    """Short, human-readable argument summary for the audit log."""
    if not args:
        return ""
    parts = []
    for k, v in args.items():
        if v in (None, "", [], {}) or (k == "contact_sheet" and v is False):
            continue
        if isinstance(v, list):
            text = f"[{len(v)} items]" if len(v) > 3 else ", ".join(str(x)[:12] for x in v)
        elif isinstance(v, dict):
            text = ", ".join(f"{a}={b}" for a, b in v.items() if b not in (None, ""))
        else:
            text = str(v)
        parts.append(f"{k}={text[:120]}")
    return "; ".join(parts)
