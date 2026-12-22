"""The core engine: indexing pipeline plus every read/write operation used
by both the HTTP API and the MCP adapter. No FastAPI imports here -- this
module is plain Python so it can be unit-tested directly.

Hard invariant: nothing in this module opens an original photo for
writing, renames, moves or deletes it. Originals are only ever read.
"""
from __future__ import annotations

import base64
import datetime as dt
import hashlib
import json
import logging
import os
import re
import sqlite3
import sys
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable

from . import db as dbmod
from .backend import Backend
from .captions import DEFAULT_BASE_URL, DEFAULT_MODEL, LinkCaptioner
from .config import EMBED_DIM, MIN_FILE_SIZE_BYTES, Settings
from .contact_sheet import MAX_ITEMS as SHEET_MAX_ITEMS
from .contact_sheet import ContactSheetItem, encode_jpeg_under, render_contact_sheet
from .craft_engines import CraftEngines
from .duplicates import PhotoRow, exact_duplicate_groups, near_duplicate_groups
from .edits import EditsMixin
from .embeddings import ClipEmbedder, Embedder, FakeEmbedder, VectorStore
from .formats import HEIF_AVAILABLE
from .geocode import GEOCODER_VERSION, ReverseGeocoder, download_geonames
from .hashing import content_hash
from .hoard_link import BackendError, Unavailable
from .developing import DevelopMixin, forget as forget_developed
from .imports import ImportsMixin
from .jobs import JobHandle, JobManager
from .production import ProductionMixin
from .production_delivery import StillDeliveryMixin
from .production_send import ProductionSendMixin
from .lang import detect_non_english
from .metadata import extract_metadata
from .phash import compute_phash
from .scanning import stat_signature, walk_images
from .thumbnails import make_thumbnail, thumb_path
from .videos import VideoMixin

log = logging.getLogger(__name__)

EMBED_BATCH = 32
CHUNK = 64  # files prepared in parallel per step
MAX_LIMIT = 50
SHOW_MAX_IDS = 4
SHOW_MAX_BYTES = 200 * 1024
ID_RE = re.compile(r"^[0-9a-f]{32}$")

FILTER_NAMES = (
    "taken_after", "taken_before", "year", "month", "place", "folder",
    "camera", "orientation", "min_megapixels", "has_gps", "frames", "rating", "text", "root_id",
)
PLACE_CITY = "NULLIF(trim(city), '')"
PLACE_REGION = f"CASE WHEN {PLACE_CITY} IS NOT NULL THEN NULLIF(trim(region), '') END"
PLACE_COUNTRY = "NULLIF(trim(country), '')"

FRAME_MODES = ("include", "exclude", "only")
# CLIP ViT-B/32 (Qdrant ONNX, vision + text) as the Hugging Face cache
# stores it, measured on a real download.
MODEL_DOWNLOAD_BYTES = 608_000_000
_MB = 1024 * 1024  # the UI's formatBytes counts in binary megabytes too

_LANGUAGE_NAMES = {"es": "Spanish", "fr": "French", "pt": "Portuguese", "it": "Italian", "de": "German"}

FAKE_EMBEDDER_NOTE = (
    "The semantic image model is not installed, so search only understands "
    "colour words (red, orange, yellow, green, blue, purple, pink, white, black). "
    "Tell the owner they can download it in Daguerre Settings (about 600 MB) for "
    "content search, and do not trust the ranking for anything else."
)

# Relevance band thresholds, calibrated in docs/USABILITY_REPORT.md against
# 262 synthetic photos and 19 queries (see "Relevance band calibration").
# `count` used to be every ranked photo (B2): a caller could not tell "the
# best match" from "the whole library, unfiltered". `relevance` gives each
# result an honest strong/medium/weak label instead.
CLIP_STRONG = 0.27
CLIP_MEDIUM = 0.245
CLIP_MAX_GAP_FROM_BEST = 0.04
FALLBACK_MIN_BEST = 0.02
FALLBACK_MEDIUM_RATIO = 0.5


class NotFoundError(Exception):
    pass


class ValidationError(Exception):
    pass


def _now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def _clamp_limit_info(limit: Any, default: int, maximum: int = MAX_LIMIT) -> tuple[int, bool, int]:
    """Returns (clamped_value, was_clamped, requested_value): callers that
    silently clamped a too-large limit used to give the model no way to
    know its `limit=100` became 50 (B5) -- now they can say so."""
    try:
        requested = int(limit if limit is not None else default)
    except (TypeError, ValueError):
        raise ValidationError(f"limit must be an integer between 1 and {maximum}") from None
    if requested < 1:
        raise ValidationError(f"limit must be between 1 and {maximum}, got {requested}")
    clamped = requested > maximum
    return (maximum if clamped else requested), clamped, requested


def _clamp_limit(limit: Any, default: int, maximum: int = MAX_LIMIT) -> int:
    value, _, _ = _clamp_limit_info(limit, default, maximum)
    return value


def _fold_album_name(name: str) -> str:
    """Accent- and case-insensitive album key (A8, live report): "Rodaje
    La Estación" (typed in the UI) and "Rodaje La Estacion" (from the agent) used
    to become two albums, because SQLite's COLLATE NOCASE only folds case,
    not accents."""
    import unicodedata

    decomposed = unicodedata.normalize("NFKD", name)
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch)).casefold()


def _format_place(city: str | None, region: str | None, country: str | None) -> str | None:
    """B4/A11 (live report): a photo geocoded too far from any reference
    point to name a city (see geocode.NEARBY_KM) still has a country -- the
    old `if city:` check silently dropped it. `region` is the parent
    municipality/admin area next to a neighbourhood ("Restelo, Lisbon,
    Portugal"), when it differs from `city`."""
    if city:
        parts = [city]
        if region and region != city:
            parts.append(region)
        if country:
            parts.append(country)
        return ", ".join(parts)
    if country:
        return f"{country} (approximate)"
    return None


def _like(value: str) -> str:
    """A LIKE pattern matching `value` as a literal substring (escape '!')."""
    escaped = value.replace("!", "!!").replace("%", "!%").replace("_", "!_")
    return f"%{escaped}%"


def _parse_date_filter(name: str, value: Any) -> str:
    text = str(value).strip()
    try:
        if len(text) == 10:
            dt.date.fromisoformat(text)
        else:
            dt.datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        raise ValidationError(
            f"{name} must be an ISO date like 2024-03-31 (or 2024-03-31T18:00), got {value!r}"
        ) from None
    return text


def select_embedder(settings: Settings) -> Embedder:
    if settings.demo:
        return FakeEmbedder()
    try:
        if ClipEmbedder.is_cached(settings.models_dir):
            return ClipEmbedder(settings.models_dir, local_only=True)
    except Exception:  # noqa: BLE001 - a broken cache falls back, it does not stop the app
        log.exception("could not load the cached CLIP model; using the fallback embedder")
    return FakeEmbedder()


@dataclass
class _Prepared:
    """The CPU/IO-heavy part of indexing one file, computed off the DB thread."""

    photo_id: str
    path: Path
    size: int
    mtime_ns: int
    content_hash: str
    meta: Any = None
    phash: int | None = None
    error: str | None = None


class Library(VideoMixin, EditsMixin, ProductionMixin, StillDeliveryMixin, ProductionSendMixin, ImportsMixin, DevelopMixin):
    def __init__(self, settings: Settings, conn: sqlite3.Connection | None = None, embedder: Embedder | None = None,
                 *, automatic: bool = True):
        settings.ensure_dirs()
        self.settings = settings
        self._conns = dbmod.ThreadLocalConnections(settings.db_path)
        if conn is not None:  # tests may inject a connection for the constructing thread
            self._conns._local.conn = conn
        self.embedder = embedder or select_embedder(settings)
        self.vectors = VectorStore(settings.vectors_path, dim=EMBED_DIM)
        self.geocoder = ReverseGeocoder(settings.geodata_dir if (settings.geodata_dir / "cities1000.txt").exists() else None)
        self.jobs = JobManager(self._conns.get, recover=automatic)
        self.backend = Backend(settings.data_dir, self.conn)
        self.craft_engines = CraftEngines(settings.data_dir, port=settings.port, restore_editors=automatic)
        self._index_lock = threading.Lock()
        self._edits_lock = threading.RLock()
        self._still_delivery_lock = threading.Lock()
        self._production_send_lock = threading.Lock()
        self._init_videos()
        self._model_lock = threading.Lock()
        self._closed = False
        if automatic:
            self._maybe_regeocode()

    @property
    def conn(self) -> sqlite3.Connection:
        return self._conns.get()

    def close(self) -> None:
        if self._closed:
            return
        self.jobs.stop()
        self.craft_engines.close()
        self.backend.close()
        self.vectors.close()
        self._conns.close_all()
        self._closed = True

    @property
    def _skip_dirs(self) -> list[Path]:
        s = self.settings
        return [s.thumbs_dir, s.models_dir, s.geodata_dir, s.logs_dir]

    # ------------------------------------------------------------------ #
    # Roots / indexing
    # ------------------------------------------------------------------ #
    def add_root(self, path: str, added_by: str = "user", excluded_globs: list[str] | None = None) -> dict:
        if not isinstance(path, str) or not path.strip():
            raise ValidationError("path is required: an absolute folder path such as C:\\Users\\me\\Pictures")
        # A7 (live report): Windows Explorer's "Copy as path" wraps the path
        # in quotes; only the quotes were wrong, but the message called the
        # (absolute) path not absolute.
        cleaned = path.strip()
        if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in ("'", '"'):
            cleaned = cleaned[1:-1].strip()
        p = Path(cleaned).expanduser()
        if not p.is_absolute():
            raise ValidationError(f"path must be absolute (for example C:\\Users\\me\\Pictures), got: {cleaned}")
        if not p.is_dir():
            raise ValidationError(f"not an existing folder: {cleaned}")
        p = Path(os.path.abspath(p))
        for managed in self._skip_dirs + [self.settings.data_dir / "daguerre.db"]:
            try:
                p.relative_to(managed)
                raise ValidationError(f"{path} is inside Daguerre's own data folder and cannot be a photo root")
            except ValueError:
                pass
        globs = [g.strip() for g in (excluded_globs or []) if isinstance(g, str) and g.strip()][:50]
        c = self.conn
        c.execute(
            "INSERT OR IGNORE INTO roots(path, excluded_globs, created_at, added_by) VALUES (?, ?, ?, ?)",
            (str(p), json.dumps(globs), _now(), added_by),
        )
        c.commit()
        row = c.execute("SELECT * FROM roots WHERE path = ?", (str(p),)).fetchone()
        return self._root_dict(row)

    def update_root_excludes(self, root_id: int, excluded_globs: list[str]) -> dict:
        globs = [g.strip() for g in excluded_globs if isinstance(g, str) and g.strip()][:50]
        c = self.conn
        cur = c.execute("UPDATE roots SET excluded_globs = ? WHERE id = ?", (json.dumps(globs), root_id))
        c.commit()
        if cur.rowcount == 0:
            raise NotFoundError(f"root not found: {root_id}")
        return self._root_dict(c.execute("SELECT * FROM roots WHERE id = ?", (root_id,)).fetchone())

    def remove_root(self, root_id: int) -> None:
        """UI-only (human) operation -- never exposed as an agent tool.
        Forgets the folder and Daguerre's own derived data (index rows, album
        memberships, captions, thumbnails). The original files are untouched."""
        self._forget_root_videos(root_id)
        c = self.conn
        ids = [r["id"] for r in c.execute("SELECT id FROM photos WHERE root_id = ?", (root_id,)).fetchall()]
        for start in range(0, len(ids), 500):
            chunk = ids[start : start + 500]
            marks = ",".join("?" * len(chunk))
            c.execute(f"DELETE FROM album_photos WHERE photo_id IN ({marks})", chunk)
            c.execute(f"DELETE FROM photo_edits WHERE photo_id IN ({marks})", chunk)
            c.execute(f"DELETE FROM photo_origins WHERE photo_id IN ({marks})", chunk)
            c.execute(
                f"DELETE FROM photos_fts WHERE rowid IN (SELECT rowid FROM photos WHERE id IN ({marks}))", chunk
            )
        c.execute("DELETE FROM photos WHERE root_id = ?", (root_id,))
        c.execute("DELETE FROM roots WHERE id = ?", (root_id,))
        c.commit()
        for pid in ids:
            try:
                thumb_path(self.settings.thumbs_dir, pid).unlink(missing_ok=True)
                forget_developed(self.settings.thumbs_dir, pid)
            except OSError:
                pass

    def _root_dict(self, r: sqlite3.Row) -> dict:
        d = dict(r)
        d["excluded_globs"] = json.loads(d["excluded_globs"])
        d["photo_count"] = self.conn.execute(
            "SELECT COUNT(*) c FROM photos WHERE root_id = ? AND missing = 0 AND video_id IS NULL", (r["id"],)
        ).fetchone()["c"]
        d["video_count"] = self.conn.execute(
            "SELECT COUNT(*) c FROM videos WHERE root_id = ? AND missing = 0", (r["id"],)
        ).fetchone()["c"]
        d["exists"] = Path(d["path"]).is_dir()
        return d

    def list_roots(self) -> list[dict]:
        return [self._root_dict(r) for r in self.conn.execute("SELECT * FROM roots ORDER BY id").fetchall()]

    def start_scan(self, root_id: int | None = None) -> str:
        if root_id is not None and not self.conn.execute("SELECT 1 FROM roots WHERE id = ?", (root_id,)).fetchone():
            raise NotFoundError(f"root not found: {root_id}")
        return self.jobs.start("index", lambda handle: self._run_index(root_id, handle))

    def _run_index(self, root_id: int | None, handle: JobHandle) -> None:
        # One index run at a time: parallel runs over the same rows raced on
        # inserts and appended duplicate vectors. Later requests queue here.
        if not self._index_lock.acquire(blocking=False):
            handle.progress(0.0, "waiting for the scan already in progress")
            self._index_lock.acquire()
        try:
            self._run_index_locked(root_id, handle)
        finally:
            self._index_lock.release()

    def _run_index_locked(self, root_id: int | None, handle: JobHandle) -> None:
        c = self.conn
        query, params = "SELECT * FROM roots", ()
        if root_id is not None:
            query, params = query + " WHERE id = ?", (root_id,)
        roots = [dict(r) for r in c.execute(query, params).fetchall()]
        stats = {"files_seen": 0, "new": 0, "updated": 0, "moved": 0, "unchanged": 0,
                 "embedded": 0, "sidecars_read": 0, "embedded_read": 0, "errors": 0, "error_samples": []}

        def record_error(path: Path, exc: BaseException | str) -> None:
            stats["errors"] += 1
            if len(stats["error_samples"]) < 5:
                msg = exc if isinstance(exc, str) else f"{type(exc).__name__}: {exc}"
                stats["error_samples"].append(f"{path}: {msg}"[:300])

        handle.progress(0.0, "listing files")
        plan: list[tuple[dict, Path]] = []
        for root in roots:
            root_path = Path(root["path"])
            if not root_path.is_dir():
                record_error(root_path, "folder is not reachable (unplugged drive or renamed?)")
                continue
            managed_root = self.settings.data_dir.resolve()
            resolved_root = root_path.resolve()
            own_results = (
                resolved_root in {managed_root / "document-pages", managed_root / "received-stills", managed_root / "imports"}
                or (resolved_root.is_relative_to(managed_root / "studio-artifacts") and root_path.name == "photo-results")
            )
            for path in walk_images(root_path, json.loads(root["excluded_globs"]), skip_dirs=self._skip_dirs,
                                    min_size_bytes=0 if own_results else MIN_FILE_SIZE_BYTES):
                plan.append((root, path))
        stats["files_seen"] = len(plan)
        seen_paths = {str(p) for _, p in plan}
        reachable_root_ids = {r["id"] for r in roots if Path(r["path"]).is_dir()}

        pending_embed: list[str] = []
        total = len(plan)
        started = time.monotonic()
        workers = max(2, min(8, (os.cpu_count() or 2)))
        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="daguerre-decode") as pool:
            for start in range(0, total, CHUNK):
                chunk = plan[start : start + CHUNK]
                self._index_chunk(chunk, pool, pending_embed, stats, record_error)
                done = start + len(chunk)
                rate = done / max(1e-6, time.monotonic() - started)
                eta = (total - done) / rate if rate > 0 else 0
                handle.progress(
                    0.85 * done / max(1, total),
                    f"{done}/{total} files · {rate:.1f} files/s · ETA {int(eta)}s",
                )
                handle.set_stats(stats)

        # Sidecars (.xmp next to a photo) and embedded XMP: ratings, labels, keywords and develop settings.
        self._sync_sidecars(plan, stats, record_error)

        # Videos: key frames become photo rows linked to the video (see videos.py); they join the embedding
        # queue below and so go through the same model as photos.
        self._index_videos(roots, stats, record_error, pending_embed, handle)

        # Photos whose vector is missing or came from another embedder
        # (e.g. indexed before the CLIP model was downloaded) are re-embedded
        # from their thumbnail: vectors from two models are not comparable.
        pending_set = set(pending_embed)
        root_ids = [r["id"] for r in roots]
        if root_ids:
            marks = ",".join("?" * len(root_ids))
            for r in c.execute(
                f"SELECT id FROM photos WHERE missing = 0 AND root_id IN ({marks}) "
                "AND (embed_row IS NULL OR embed_model IS NULL OR embed_model != ?)",
                (*root_ids, self.embedder.name),
            ).fetchall():
                if r["id"] not in pending_set:
                    pending_embed.append(r["id"])
                    pending_set.add(r["id"])

        self._embed_pending(pending_embed, handle, stats, record_error)

        # Rows under reachable roots whose file disappeared (and was not
        # recognised as moved) are flagged missing -- never deleted, so an
        # unplugged drive does not lose albums or captions.
        for rid in reachable_root_ids:
            for row in c.execute("SELECT id, path FROM photos WHERE root_id = ? AND missing = 0", (rid,)).fetchall():
                if row["path"] not in seen_paths and not Path(row["path"]).exists():
                    c.execute("UPDATE photos SET missing = 1 WHERE id = ?", (row["id"],))
        c.commit()
        handle.set_stats(stats)
        summary = f"indexed {total} files: {stats['new']} new, {stats['updated']} changed, {stats['moved']} moved"
        if stats["sidecars_read"]:
            summary += f", {stats['sidecars_read']} .xmp sidecars read"
        if stats.get("videos_seen"):
            summary += (
                f"; {stats['videos_seen']} videos: {stats['videos_new'] + stats['videos_updated']} processed, "
                f"{stats['frames']} key frames"
            )
            if stats["videos_no_ffmpeg"]:
                summary += f", {stats['videos_no_ffmpeg']} without frames (ffmpeg not found)"
        if stats["errors"]:
            summary += f", {stats['errors']} could not be read"
        handle.progress(1.0, summary)

    def _index_chunk(self, chunk, pool, pending_embed, stats, record_error) -> None:
        c = self.conn
        # 1) cheap: stat + "unchanged?" check against the DB
        candidates: list[tuple[dict, Path, int, int, sqlite3.Row | None]] = []
        for root, path in chunk:
            try:
                size, mtime_ns = stat_signature(path)
            except OSError as exc:
                record_error(path, exc)
                continue
            existing = c.execute("SELECT * FROM photos WHERE path = ?", (str(path),)).fetchone()
            if existing and existing["size"] == size and existing["mtime_ns"] == mtime_ns and not existing["missing"]:
                stats["unchanged"] += 1
                continue
            candidates.append((root, path, size, mtime_ns, existing))
        if not candidates:
            return

        # 2) parallel: stream-hash the candidates
        def safe_hash(path: Path):
            try:
                return content_hash(path), None
            except OSError as exc:
                return None, exc

        hashes = list(pool.map(safe_hash, [cand[1] for cand in candidates]))

        # 3) decide per file: same bytes, moved file, or needs full work
        work: list[tuple[dict, _Prepared, sqlite3.Row | None]] = []
        for (root, path, size, mtime_ns, existing), (file_hash, err) in zip(candidates, hashes):
            if err is not None:
                record_error(path, err)
                continue
            if existing and existing["content_hash"] == file_hash:
                c.execute(
                    "UPDATE photos SET size = ?, mtime_ns = ?, missing = 0, root_id = ? WHERE id = ?",
                    (size, mtime_ns, root["id"], existing["id"]),
                )
                stats["unchanged"] += 1
                continue
            if not existing:
                moved_id = None
                for m in c.execute(
                    "SELECT id, path FROM photos WHERE content_hash = ? AND path != ?", (file_hash, str(path))
                ).fetchall():
                    if not Path(m["path"]).exists():
                        moved_id = m["id"]
                        break
                if moved_id:
                    # same bytes, new path: keep id, embedding, caption, albums
                    c.execute(
                        "UPDATE photos SET path = ?, root_id = ?, size = ?, mtime_ns = ?, missing = 0 WHERE id = ?",
                        (str(path), root["id"], size, mtime_ns, moved_id),
                    )
                    stats["moved"] += 1
                    continue
            photo_id = existing["id"] if existing else uuid.uuid4().hex
            work.append((root, _Prepared(photo_id, path, size, mtime_ns, file_hash), existing))
        c.commit()
        if not work:
            return

        # 4) parallel: metadata, thumbnail, perceptual hash (Pillow releases the GIL)
        def prepare(item: _Prepared) -> _Prepared:
            try:
                item.meta = extract_metadata(item.path)
                make_thumbnail(item.path, thumb_path(self.settings.thumbs_dir, item.photo_id))
                item.phash = compute_phash(item.path)
            except Exception as exc:  # noqa: BLE001 - one bad file must not stop the scan
                item.error = f"{type(exc).__name__}: {exc}"
            return item

        prepared = list(pool.map(prepare, [w[1] for w in work]))

        # 5) sequential: write rows
        for (root, _, existing), item in zip(work, prepared):
            if item.error:
                record_error(item.path, item.error)
                continue
            meta = item.meta
            city = region = country = None
            if meta.gps_lat is not None and meta.gps_lon is not None:
                match = self.geocoder.lookup(meta.gps_lat, meta.gps_lon)
                if match:
                    city, region, country = match.city, match.region, match.country
            fields = dict(
                id=item.photo_id, root_id=root["id"], path=str(item.path), size=item.size,
                mtime_ns=item.mtime_ns, content_hash=item.content_hash, phash=f"{item.phash:016x}",
                width=meta.width, height=meta.height, taken_at=meta.taken_at, date_source=meta.date_source,
                make=meta.make, model=meta.model, lens=meta.lens, f_number=meta.f_number,
                exposure_time=meta.exposure_time, iso=meta.iso, focal_length=meta.focal_length,
                orientation=meta.orientation, gps_lat=meta.gps_lat, gps_lon=meta.gps_lon,
                city=city, region=region, country=country,
                embed_row=existing["embed_row"] if existing else None,
                indexed_at=_now(), missing=0,
            )
            if existing:
                # new content at the same path: the old caption described other pixels
                fields["caption"] = None
                set_clause = ", ".join(f"{k} = :{k}" for k in fields if k != "id")
                c.execute(f"UPDATE photos SET {set_clause}, embed_model = NULL WHERE id = :id", fields)
                c.execute("DELETE FROM photos_fts WHERE photo_id = ?", (item.photo_id,))
                stats["updated"] += 1
            else:
                cols = ", ".join(fields)
                placeholders = ", ".join(f":{k}" for k in fields)
                c.execute(f"INSERT INTO photos ({cols}) VALUES ({placeholders})", fields)
                stats["new"] += 1
            pending_embed.append(item.photo_id)
        c.commit()

    def _embed_pending(self, photo_ids: list[str], handle: JobHandle, stats: dict, record_error) -> None:
        c = self.conn
        total = len(photo_ids)
        for start in range(0, total, EMBED_BATCH):
            batch: list[tuple[str, Path]] = []
            for pid in photo_ids[start : start + EMBED_BATCH]:
                tp = thumb_path(self.settings.thumbs_dir, pid)
                if not tp.exists():
                    row = c.execute("SELECT path FROM photos WHERE id = ?", (pid,)).fetchone()
                    try:
                        make_thumbnail(Path(row["path"]), tp)
                    except Exception as exc:  # noqa: BLE001
                        record_error(Path(row["path"]) if row else tp, exc)
                        continue
                batch.append((pid, tp))
            if not batch:
                continue
            try:
                vecs = self.embedder.embed_images([tp for _, tp in batch])
            except Exception as exc:  # noqa: BLE001 - fall back to one-by-one to isolate the bad file
                vecs = []
                good = []
                for pid, tp in batch:
                    try:
                        vecs.append(self.embedder.embed_images([tp])[0])
                        good.append((pid, tp))
                    except Exception as inner:  # noqa: BLE001
                        record_error(tp, inner)
                batch = good
                if not batch:
                    log.warning("embedding batch failed: %s", exc)
                    continue
            for (pid, _), vec in zip(batch, vecs):
                self._store_embedding(pid, vec)
                stats["embedded"] += 1
            c.commit()
            done = min(total, start + EMBED_BATCH)
            handle.progress(0.85 + 0.15 * done / max(1, total), f"embedding {done}/{total} with {self.embedder.name}")

    def _store_embedding(self, photo_id: str, vec) -> None:
        c = self.conn
        row = c.execute("SELECT embed_row FROM photos WHERE id = ?", (photo_id,)).fetchone()
        if row and row["embed_row"] is not None and row["embed_row"] < self.vectors.count:
            self.vectors.update(row["embed_row"], vec)
            c.execute("UPDATE photos SET embed_model = ? WHERE id = ?", (self.embedder.name, photo_id))
        else:
            new_row = self.vectors.append(vec)
            c.execute(
                "UPDATE photos SET embed_row = ?, embed_model = ? WHERE id = ?",
                (new_row, self.embedder.name, photo_id),
            )

    # ------------------------------------------------------------------ #
    # Public photo dict + filtering
    # ------------------------------------------------------------------ #
    def _public(self, row: sqlite3.Row, score: float | None = None) -> dict:
        place = _format_place(row["city"], row["region"], row["country"])
        d = {
            "id": row["id"],
            "path": row["path"],
            "taken_at": row["taken_at"],
            "place": place,
            "size": row["size"],
            "width": row["width"],
            "height": row["height"],
            "thumbnail_url": self.thumbnail_url(row["id"]),
        }
        if score is not None:
            d["score"] = round(float(score), 4)
        if row["video_id"]:
            frame = self._frame_fields(row)
            d["path"] = frame.pop("video_path")  # what the owner knows: the video, not the extracted JPEG
            d.update(frame)
        return d

    def validate_filters(self, filters: dict | None) -> dict:
        """Normalise agent/UI filters; unknown names and bad values are
        errors that say exactly what is accepted (a 27B model can fix those)."""
        if not filters:
            return {}
        if not isinstance(filters, dict):
            raise ValidationError("filters must be an object")
        unknown = sorted(set(filters) - set(FILTER_NAMES))
        if unknown:
            raise ValidationError(
                f"unknown filter(s): {', '.join(unknown)}. Valid filters: {', '.join(FILTER_NAMES)}"
            )
        out: dict[str, Any] = {}
        for key, value in filters.items():
            if value is None or value == "":
                continue
            if key in ("taken_after", "taken_before"):
                out[key] = _parse_date_filter(key, value)
            elif key == "root_id":
                try:
                    out[key] = int(value)
                except (TypeError, ValueError):
                    raise ValidationError("root_id must be an indexed folder ID") from None
            elif key == "year":
                try:
                    year = int(value)
                except (TypeError, ValueError):
                    raise ValidationError(f"year must be a number like 2024, got {value!r}") from None
                if not 1800 <= year <= 2200:
                    raise ValidationError(f"year out of range: {year}")
                out[key] = year
            elif key == "month":
                try:
                    month = int(value)
                except (TypeError, ValueError):
                    raise ValidationError(f"month must be 1-12, got {value!r}") from None
                if not 1 <= month <= 12:
                    raise ValidationError(f"month must be 1-12, got {month}")
                out[key] = month
            elif key == "frames":
                if value not in FRAME_MODES:
                    raise ValidationError(f"frames must be one of {', '.join(FRAME_MODES)}, got {value!r}")
                out[key] = value
            elif key == "text":
                out[key] = str(value).strip().casefold()
            elif key == "rating":
                rating = str(value).strip().lower()
                try:
                    out[key] = {"unrated": 0, "rejected": -1, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5}[rating]
                except KeyError:
                    raise ValidationError("rating accepts 'unrated', 'rejected' or a minimum of 1 to 5 stars") from None
            elif key == "orientation":
                if value not in ("landscape", "portrait"):
                    raise ValidationError(f"orientation must be 'landscape' or 'portrait', got {value!r}")
                out[key] = value
            elif key == "min_megapixels":
                try:
                    mp = float(value)
                except (TypeError, ValueError):
                    raise ValidationError(f"min_megapixels must be a number, got {value!r}") from None
                if mp < 0:
                    raise ValidationError("min_megapixels must be >= 0")
                out[key] = mp
            elif key == "has_gps":
                if isinstance(value, str):
                    if value.lower() not in ("true", "false", "1", "0"):
                        raise ValidationError(f"has_gps must be true or false, got {value!r}")
                    value = value.lower() in ("true", "1")
                out[key] = bool(value)
            else:  # place, folder, camera: substrings
                out[key] = str(value).strip()[:200]
        return out

    def _where(self, filters: dict) -> tuple[str, list[Any]]:
        f = self.validate_filters(filters)
        clauses = ["missing = 0"]
        params: list[Any] = []
        # Key frames of videos are photo rows too: hidden by default, `include` mixes them in, `only` is just them.
        frames_mode = f.get("frames", "exclude")
        if frames_mode == "exclude":
            clauses.append("video_id IS NULL")
        elif frames_mode == "only":
            clauses.append("video_id IS NOT NULL")
        for key, op in (("taken_after", ">="), ("taken_before", "<=")):
            if key in f:
                value = f[key]
                if len(value) == 10:  # a plain date covers that whole day
                    clauses.append(f"substr(taken_at, 1, 10) {op} ?")
                else:
                    clauses.append(f"taken_at {op} ?")
                params.append(value)
        if "year" in f:
            clauses.append("substr(taken_at, 1, 4) = ?")
            params.append(f"{f['year']:04d}")
        if "month" in f:
            clauses.append("substr(taken_at, 6, 2) = ?")
            params.append(f"{f['month']:02d}")
        if "place" in f:
            clauses.append("(city LIKE ? ESCAPE '!' OR country LIKE ? ESCAPE '!' OR region LIKE ? ESCAPE '!')")
            params += [_like(f["place"])] * 3
        if "root_id" in f:
            clauses.append("root_id = ?")
            params.append(f["root_id"])
        if "folder" in f:
            # accept either slash direction for Windows paths
            clauses.append("replace(path, '\\', '/') LIKE ? ESCAPE '!'")
            params.append(_like(f["folder"].replace("\\", "/")))
        if "camera" in f:
            clauses.append("(model LIKE ? ESCAPE '!' OR make LIKE ? ESCAPE '!')")
            params += [_like(f["camera"])] * 2
        if f.get("orientation") == "landscape":
            clauses.append("width >= height")
        elif f.get("orientation") == "portrait":
            clauses.append("height > width")
        if "min_megapixels" in f:
            clauses.append("(width * height) >= ?")
            params.append(f["min_megapixels"] * 1_000_000)
        if "has_gps" in f:
            clauses.append("gps_lat IS NOT NULL" if f["has_gps"] else "gps_lat IS NULL")
        if f.get("text"):
            clauses.append(
                "(instr(search_casefold(photo_filename(path)), ?) > 0 "
                "OR instr(search_casefold(caption), ?) > 0 "
                "OR EXISTS (SELECT 1 FROM photo_edits pe, json_each(pe.keywords) kw "
                "WHERE pe.photo_id = photos.id AND instr(search_casefold(kw.value), ?) > 0))"
            )
            params.extend([f["text"]] * 3)
        if "rating" in f:
            rating = f["rating"]
            operator = ">=" if rating > 0 else "="
            clauses.append(
                "video_id IS NULL AND "
                f"COALESCE((SELECT rating FROM photo_edits WHERE photo_id = photos.id), 0) {operator} ?"
            )
            params.append(rating)
        return " AND ".join(clauses), params

    def _filtered_rows(self, filters: dict) -> list[sqlite3.Row]:
        where, params = self._where(filters)
        return self.conn.execute(f"SELECT * FROM photos WHERE {where}", params).fetchall()

    def list_photos(self, filters: dict | None = None, limit: int = 60, offset: int = 0) -> dict:
        """Chronological grid listing for the UI (no embedding search)."""
        where, params = self._where(filters or {})
        return self._list_photo_page(where, params, limit, offset)

    def _list_photo_page(self, where: str, params: list, limit: int, offset: int) -> dict:
        limit = _clamp_limit(limit, 60, maximum=500)
        offset = max(0, int(offset or 0))
        c = self.conn
        total = c.execute(f"SELECT COUNT(*) c FROM photos WHERE {where}", params).fetchone()["c"]
        rows = c.execute(
            f"SELECT * FROM photos WHERE {where} ORDER BY taken_at DESC, path ASC LIMIT ? OFFSET ?",
            (*params, limit, offset),
        ).fetchall()
        more = offset + limit < total
        return {
            "count": total,
            "results": [self._public(r) for r in rows],
            "truncated": more,
            "next_offset": offset + limit if more else None,
        }

    # ------------------------------------------------------------------ #
    # Search / similar / show / describe
    # ------------------------------------------------------------------ #
    def _embedded_rows(self, filters: dict) -> list[sqlite3.Row]:
        where, params = self._where(filters)
        return self.conn.execute(
            f"SELECT * FROM photos WHERE {where} AND embed_row IS NOT NULL AND embed_model = ?",
            (*params, self.embedder.name),
        ).fetchall()

    def _agent_notes(self, payload: dict, embedding_used: bool = True) -> dict:
        """Appends notes (never overwrites one a caller already set) and,
        for embedding-based results, the active embedder name plus its
        caveats (fallback model, or photos not yet embedded)."""
        notes = [payload.pop("note")] if "note" in payload else []
        codes: list[str] = payload.pop("note_codes", [])
        if embedding_used:
            payload["embedder"] = self.embedder.name
            if isinstance(self.embedder, FakeEmbedder):
                notes.append(FAKE_EMBEDDER_NOTE)
                codes.append("fallback_model")
            else:
                stale = self.conn.execute(
                    "SELECT COUNT(*) c FROM photos WHERE missing = 0 AND "
                    "(embed_row IS NULL OR embed_model IS NULL OR embed_model != ?)",
                    (self.embedder.name,),
                ).fetchone()["c"]
                if stale:
                    codes.append("stale_photos")
                    notes.append(
                        f"{stale} photos are not analysed with the current model yet (indexing may be "
                        "running); they are missing from these results. Check photos_library for progress."
                    )
        if notes:
            payload["note"] = " ".join(notes)
        if codes:
            # re-walk: the UI showed these English, agent-facing notes as-is
            # in the Spanish UI; it renders its own translated text from the
            # codes, and agent routes drop them (see api._agent_view).
            payload["note_codes"] = codes
        return payload

    def _relevance(self, score: float, best: float, color_query: bool = True) -> str:
        """strong / medium / weak, calibrated per embedder (B2/B3): `count`
        used to look like "N matches" when it was really "every ranked
        photo", and the colour fallback could score noise as confidently as
        a real match. See docs/USABILITY_REPORT.md "Relevance band
        calibration" for the measured thresholds."""
        if isinstance(self.embedder, FakeEmbedder):
            # Never "strong": a colour histogram is not a content match.
            if color_query and best >= FALLBACK_MIN_BEST and score >= FALLBACK_MEDIUM_RATIO * best:
                return "medium"
            return "weak"
        if best - score > CLIP_MAX_GAP_FROM_BEST:
            return "weak"
        if score >= CLIP_STRONG:
            return "strong"
        if score >= CLIP_MEDIUM:
            return "medium"
        return "weak"

    def search(
        self,
        query: str | None,
        filters: dict | None = None,
        limit: int = 12,
        contact_sheet: bool = False,
        offset: int = 0,
        min_score: float | None = None,
    ) -> dict:
        filters = filters or {}
        if not isinstance(query, str) or not query.strip():
            if not filters:
                raise ValidationError(
                    "query is required unless filters are given: describe the photo in English "
                    "(e.g. 'dog on a beach'), or pass filters like year, place or folder alone for "
                    "a plain listing of every matching photo"
                )
            return self._filtered_listing(filters, limit, offset, contact_sheet)
        query = query.strip()[:300]
        limit, limit_clamped, requested_limit = _clamp_limit_info(limit, 12)
        offset = max(0, int(offset or 0))
        if min_score is not None:
            try:
                min_score = float(min_score)
            except (TypeError, ValueError):
                raise ValidationError(f"min_score must be a number, got {min_score!r}") from None
        # A9: an agent forgetting to translate a Spanish/French/... query
        # used to get no hint at all -- CLIP matches English far better.
        notes: list[str] = []
        codes: list[str] = []
        if not isinstance(self.embedder, FakeEmbedder):
            lang = detect_non_english(query)
            if lang:
                codes.append("translate_query")
                notes.append(
                    f"query looks {_LANGUAGE_NAMES.get(lang, lang)}; CLIP matches English far better "
                    "than other languages, translate it and retry"
                )
        rows = self._embedded_rows({"frames": "include", **filters})
        if not rows:
            payload: dict[str, Any] = {
                "query": query, "returned": 0, "indexed_total": 0, "count": 0,
                "results": [], "has_more": False, "contact_sheet_jpeg_base64": None,
            }
            total_any = self.conn.execute(
                "SELECT COUNT(*) c FROM photos WHERE missing = 0 AND embed_row IS NOT NULL AND embed_model = ?",
                (self.embedder.name,),
            ).fetchone()["c"]
            if filters and total_any:
                codes.append("filters_exclude_all")
                notes.append(self._filters_exclude_all_note(filters))
            if notes:
                payload["note"] = " ".join(notes)
                payload["note_codes"] = codes
            return self._agent_notes(payload)

        color_query = self.embedder.has_color_word(query) if isinstance(self.embedder, FakeEmbedder) else True
        if isinstance(self.embedder, FakeEmbedder) and not color_query:
            # B3 (live report): a query with no colour word used to get a
            # random-but-deterministic vector that scored like a real match.
            codes.append("no_colour_word")
            notes.append("this query has no colour word; the fallback ranking order is arbitrary")
        qvec = self.embedder.embed_text(query)
        row_by_embed = {r["embed_row"]: r for r in rows}
        embed_rows, cos = self.vectors.scores(qvec, row_by_embed.keys())

        bm25: dict[str, float] = {}
        words = re.findall(r"\w+", query.lower())
        if words:
            safe_query = " OR ".join(f'"{w}"' for w in words)
            try:
                for r in self.conn.execute(
                    "SELECT photo_id, bm25(photos_fts) AS s FROM photos_fts WHERE photos_fts MATCH ?",
                    (safe_query,),
                ).fetchall():
                    bm25[r["photo_id"]] = r["s"]
            except sqlite3.OperationalError:
                bm25 = {}

        # hybrid = 0.8 * cosine_norm + 0.2 * bm25_norm (bm25: lower is better)
        cmin, cmax = (float(cos.min()), float(cos.max())) if len(cos) else (0.0, 0.0)
        bvals = list(bm25.values())
        bmin, bmax = (min(bvals), max(bvals)) if bvals else (0.0, 0.0)
        scored = []
        for er, cosine in zip(embed_rows, cos):
            r = row_by_embed[er]
            final = float(cosine)
            if bm25:
                cos_norm = (float(cosine) - cmin) / (cmax - cmin) if cmax > cmin else 1.0
                bm_norm = 0.0
                if r["id"] in bm25:
                    bm_norm = 1.0 - ((bm25[r["id"]] - bmin) / (bmax - bmin) if bmax > bmin else 0.0)
                final = 0.8 * cos_norm + 0.2 * bm_norm if r["id"] in bm25 else 0.8 * cos_norm
            scored.append((final, float(cosine), r))
        scored.sort(key=lambda t: (-t[0], t[2]["path"]))
        if min_score is not None:
            scored = [t for t in scored if t[1] >= min_score]
        indexed_total = len(scored)
        best = scored[0][1] if scored else 0.0
        window = scored[offset : offset + limit]

        results = []
        for n, (_, cosine, r) in enumerate(window, start=offset + 1):
            item = {"n": n, **self._public(r, score=cosine), "relevance": self._relevance(cosine, best, color_query)}
            if r["id"] in bm25:
                item["caption_match"] = True
            results.append(item)
        returned = len(results)
        has_more = offset + returned < indexed_total
        payload = {
            "query": query,
            "returned": returned,
            "indexed_total": indexed_total,
            "count": indexed_total,  # kept for older callers; `returned`/`indexed_total` are the honest pair
            "results": results,
            "has_more": has_more,
        }
        if has_more:
            payload["next_offset"] = offset + returned
        if limit_clamped:
            payload["limit_clamped"] = True
            payload["requested_limit"] = requested_limit
        if indexed_total == 0 and min_score is not None:
            codes.append("min_score_excludes_all")
            notes.append(f"no result scores at or above min_score={min_score}; lower it or drop it")
        elif results and not isinstance(self.embedder, FakeEmbedder) and self._relevance(best, best) != "strong":
            codes.append("no_strong_match")
            notes.append("no strong match; the best result is only medium/weak -- say how sure you are")
        if notes:
            payload["note"] = " ".join(notes)
            payload["note_codes"] = codes
        payload["contact_sheet_jpeg_base64"] = (
            self._contact_sheet_for([r for _, _, r in window]) if contact_sheet and window else None
        )
        if contact_sheet and len(window) > SHEET_MAX_ITEMS:
            payload["contact_sheet_covers"] = SHEET_MAX_ITEMS
        return self._agent_notes(payload)

    def _filters_exclude_all_note(self, filters: dict) -> str:
        """A10 (re-walk): "no photo passes these filters" left a small model
        guessing which filter to relax (UC5: orientation="portrait",
        min_megapixels=2 against 1.9 MP portraits). Name the one filter
        whose removal alone brings back the most photos -- one COUNT per
        filter, and there are at most ten."""
        note = "no photo passes these filters"
        if len(filters) < 2:
            return note
        best_key, best_n = None, 0
        for key in filters:
            rest = {k: v for k, v in filters.items() if k != key}
            where, params = self._where(rest)
            n = self.conn.execute(f"SELECT COUNT(*) c FROM photos WHERE {where}", params).fetchone()["c"]
            if n > best_n:
                best_key, best_n = key, n
        if best_key is None:
            return note
        return f"{note}; without {best_key}={filters[best_key]!r} alone, {best_n} would"

    def _filtered_listing(self, filters: dict, limit: int, offset: int, contact_sheet: bool) -> dict:
        """search() with no query and only filters (B5): a plain,
        chronological listing of every matching photo -- "every photo of
        the trip" should not require inventing a query."""
        limit, limit_clamped, requested_limit = _clamp_limit_info(limit, 12)
        offset = max(0, int(offset or 0))
        where, params = self._where(filters)
        c = self.conn
        total = c.execute(f"SELECT COUNT(*) c FROM photos WHERE {where}", params).fetchone()["c"]
        rows = c.execute(
            f"SELECT * FROM photos WHERE {where} ORDER BY taken_at DESC, path ASC LIMIT ? OFFSET ?",
            (*params, limit, offset),
        ).fetchall()
        results = [{"n": offset + i + 1, **self._public(r)} for i, r in enumerate(rows)]
        has_more = offset + len(results) < total
        payload: dict[str, Any] = {
            "query": None,
            "mode": "filtered_listing",
            "returned": len(results),
            "indexed_total": total,
            "count": total,
            "results": results,
            "has_more": has_more,
            "note": self._filters_exclude_all_note(filters) if total == 0
            else "no text query given: every matching photo, newest first",
            "note_codes": ["filters_exclude_all" if total == 0 else "filtered_listing"],
        }
        if has_more:
            payload["next_offset"] = offset + len(results)
        if limit_clamped:
            payload["limit_clamped"] = True
            payload["requested_limit"] = requested_limit
        payload["contact_sheet_jpeg_base64"] = self._contact_sheet_for(rows) if contact_sheet and rows else None
        return self._agent_notes(payload, embedding_used=False)

    # -- UI-only: translate a non-English query before embedding it -------- #
    TRANSLATE_PROMPT = (
        "Translate the following photo search query to a short, literal English "
        "CLIP search phrase. Reply with only the translated phrase, no quotes, "
        "no punctuation, no explanation.\n\nQuery: {text}"
    )

    def translate_search_enabled(self) -> bool:
        return dbmod.get_setting(self.conn, "translate_search", "true") != "false"

    def set_translate_search(self, enabled: bool) -> None:
        dbmod.set_setting(self.conn, "translate_search", "true" if enabled else "false")

    def search_translated(self, query: str, filters: dict | None = None, limit: int = 12, contact_sheet: bool = False) -> dict:
        """UI-only entry point: `search()` with an automatic English
        translation of a non-English query through the `llm` capability,
        when enabled. The MCP tool tells the agent to translate the query
        itself, so agent calls go straight to `search()` and are never
        translated twice."""
        original = query.strip() if isinstance(query, str) else query
        translated: str | None = None
        translate_error: str | None = None
        if isinstance(original, str) and original and self.translate_search_enabled():
            lang = detect_non_english(original)
            if lang:
                try:
                    result = self.backend.link.sync.chat(
                        [{"role": "user", "content": self.TRANSLATE_PROMPT.format(text=original)}],
                        max_tokens=60,
                        temperature=0.0,
                        capability="llm",
                        effort="off",
                    )
                    candidate = (result.text or "").strip().strip('"').strip("'")
                    if candidate:
                        translated = candidate
                except (Unavailable, BackendError) as exc:
                    translate_error = str(exc)
        payload = self.search(translated or query, filters, limit, contact_sheet)
        if translated:
            payload["original_query"] = original
            payload["translated_query"] = translated
        elif translate_error:
            payload["translate_error"] = translate_error
        return payload

    def similar(
        self,
        photo_id: str | None = None,
        path: str | None = None,
        limit: int = 12,
        contact_sheet: bool = False,
        offset: int = 0,
        min_score: float | None = None,
    ) -> dict:
        row = self._resolve_photo(photo_id, path)
        limit, limit_clamped, requested_limit = _clamp_limit_info(limit, 12)
        offset = max(0, int(offset or 0))
        if min_score is not None:
            try:
                min_score = float(min_score)
            except (TypeError, ValueError):
                raise ValidationError(f"min_score must be a number, got {min_score!r}") from None
        if row["embed_row"] is None or row["embed_model"] != self.embedder.name:
            raise ValidationError("this photo has no embedding for the current model yet; wait for indexing to finish (see photos_library)")
        qvec = self.vectors.get(row["embed_row"])
        others = [r for r in self._embedded_rows({"frames": "include"}) if r["id"] != row["id"]]
        row_by_embed = {r["embed_row"]: r for r in others}
        all_hits = self.vectors.search(qvec, row_by_embed.keys(), limit=len(row_by_embed) or 1)
        if min_score is not None:
            all_hits = [h for h in all_hits if h[1] >= min_score]
        indexed_total = len(all_hits)
        best = all_hits[0][1] if all_hits else 0.0
        hits = all_hits[offset : offset + limit]
        results = [
            {"n": n, **self._public(row_by_embed[er], score=s), "relevance": self._relevance(s, best)}
            for n, (er, s) in enumerate(hits, start=offset + 1)
        ]
        returned = len(results)
        has_more = offset + returned < indexed_total
        payload: dict[str, Any] = {
            "photo_id": row["id"], "returned": returned, "indexed_total": indexed_total, "count": indexed_total,
            "results": results, "has_more": has_more,
        }
        if has_more:
            payload["next_offset"] = offset + returned
        if limit_clamped:
            payload["limit_clamped"] = True
            payload["requested_limit"] = requested_limit
        payload["contact_sheet_jpeg_base64"] = (
            self._contact_sheet_for([row_by_embed[er] for er, _ in hits]) if contact_sheet and results else None
        )
        return self._agent_notes(payload)

    def _resolve_photo(self, photo_id: str | None, path: str | None) -> sqlite3.Row:
        c = self.conn
        if photo_id:
            photo_id = str(photo_id).strip().lower()
            row = c.execute("SELECT * FROM photos WHERE id = ?", (photo_id,)).fetchone() if ID_RE.match(photo_id) else None
            if not row:
                raise NotFoundError(
                    f"photo not found: {photo_id}. Use an 'id' value returned by photos_search or photos_similar."
                )
            return row
        if path:
            p = str(Path(os.path.abspath(Path(str(path).strip()).expanduser())))
            row = c.execute("SELECT * FROM photos WHERE path = ?", (p,)).fetchone()
            if not row and sys.platform == "win32":
                row = c.execute("SELECT * FROM photos WHERE path = ? COLLATE NOCASE", (p,)).fetchone()
            if not row:
                raise NotFoundError(f"no indexed photo at path: {path}")
            return row
        raise ValidationError("photo_id or path is required")

    def _contact_sheet_for(self, rows: list[sqlite3.Row], cols: int = 5, cell: int = 220) -> str | None:
        items = []
        for i, row in enumerate(rows[:SHEET_MAX_ITEMS], start=1):
            caption = row["taken_at"][:10] if row["taken_at"] else ""
            if row["city"]:
                caption = f"{caption} · {row['city']}"
            items.append(ContactSheetItem(thumb_path=thumb_path(self.settings.thumbs_dir, row["id"]), index=i, caption=caption))
        if not items:
            return None
        return base64.b64encode(render_contact_sheet(items, cols=cols, cell=cell)).decode("ascii")

    def photo_exposure(self, photo_id: str, ev: float = 0, previews: bool = False,
                       verify: bool = False, *, download_sha256: str | None = None):
        """Only read an indexed still, serving freshly verified bytes on download."""
        from PIL import Image, ImageCms
        from .exposure import render

        row = self._resolve_photo(photo_id, None)
        if row["video_id"]:
            raise ValidationError("Select a still photo.")
        try:
            report, png = render(Path(row["path"]), ev, previews=previews,
                                 verify=verify or download_sha256 is not None, expected=download_sha256)
        except FileNotFoundError:
            raise NotFoundError("The original is unavailable.") from None
        except (Image.DecompressionBombError, ImageCms.PyCMSError, OSError):
            raise ValidationError("Cannot decode this image. Select a JPEG, PNG or WebP up to 32 MP.") from None
        except ValueError as exc:
            raise ValidationError(str(exc)) from None
        if download_sha256 is not None:
            return png, report["verified_png_sha256"]
        report["photo_id"] = row["id"]
        report["download_url"] = (f"/photos/api/photos/{row['id']}/exposure.png"
                                  f"?ev={ev}&sha256={report['source_sha256']}")
        return report

    def render_preview(self, photo_id: str, size: int = 1600, max_bytes: int | None = None, *,
                       original: bool = False, orientation: int | None = None) -> bytes:
        """A JPEG of the photo as it is developed, long side <= size. ``original`` leaves out its recipe and only turns it
        upright (or as ``orientation`` says). Reads the original; never writes it."""
        from . import develop

        row = self._resolve_photo(photo_id, None)
        src = Path(row["path"])
        if not src.exists():
            raise NotFoundError(f"the original file is not reachable right now: {src}")
        size = max(64, min(int(size), 4096))
        if original or row["video_id"]:
            img = develop.opened(src, size, orientation if orientation in range(1, 9) else None)
        else:
            img = develop.picture(src, self.recipe_of(row["id"]), size)
        return encode_jpeg_under(img, max_bytes) if max_bytes else develop.jpeg(img)

    def read_photo_text(self, photo_id: str, language: str = "es") -> dict:
        from tempfile import TemporaryDirectory

        from .hoard_link import fam_docs

        image = self.render_preview(photo_id, size=4096)
        with TemporaryDirectory(prefix="ocr-", dir=self.settings.data_dir) as directory:
            preview = Path(directory) / "photo.jpg"
            preview.write_bytes(image)
            result = fam_docs.ocr_image(str(preview), lang=language)
        if not result["ok"]:
            return {"ok": False, "kind": result.get("kind", "tool_error")}
        return {"ok": True, "text": result.get("text") or ""}

    def show(self, ids: list[str], size: int = 768) -> dict:
        if not isinstance(ids, list) or not ids:
            raise ValidationError("ids is required: a list of 1-4 photo ids from photos_search")
        try:
            size = max(128, min(int(size), 1024))
        except (TypeError, ValueError):
            raise ValidationError("size must be a number of pixels (128-1024)") from None
        images, not_found, unreachable = [], [], []
        seen: list[str] = []
        for pid in ids:
            pid = str(pid).strip().lower()
            if pid not in seen:
                seen.append(pid)
        for pid in seen[:SHOW_MAX_IDS]:
            try:
                row = self._resolve_photo(pid, None)
                jpeg = self.render_preview(pid, size=size, max_bytes=SHOW_MAX_BYTES)
            except NotFoundError as exc:
                (unreachable if "not reachable" in str(exc) else not_found).append(pid)
                continue
            except Exception as exc:  # noqa: BLE001 - unreadable file: report, continue
                log.warning("photos_show could not render %s: %s", pid, exc)
                unreachable.append(pid)
                continue
            images.append({
                "id": pid,
                "path": row["path"],
                "taken_at": row["taken_at"],
                "jpeg_base64": base64.b64encode(jpeg).decode("ascii"),
            })
        out: dict[str, Any] = {"images": images, "not_found": not_found}
        if unreachable:
            out["unreadable"] = unreachable
        if len(seen) > SHOW_MAX_IDS:
            out["ignored_ids"] = seen[SHOW_MAX_IDS:]
        return out

    def export_photos(self, ids: list[str], title: str = "Photo selection") -> dict:
        """Export an ordered collection of previews and a source manifest under data/."""
        from .selection_export import create

        return create(self, ids, title)

    def match_photos(self, reference_id: str, ids: list[str], strength: float = 1.0, long_edge: int = 1600) -> dict:
        """Match global exposure/colour to a reference in new owned PNG derivatives."""
        from .reference_matching import create
        return create(self, reference_id, ids, strength, long_edge)

    def craft_status(self) -> dict:
        """Discover configured PhotoCraft and LightCraft local executables."""
        return self.craft_engines.status()

    def craft_tools(self, engine: str) -> dict:
        """Return the selected engine's live MCP tool schemas."""
        return self.craft_engines.tools(engine)

    def craft_call(self, engine: str, calls: list[dict]) -> dict:
        """Run a batch of native MCP calls inside Daguerre's isolated workspace."""
        return self.craft_engines.call(engine, calls)

    def image_open_editor(self, artifact_id: str, engine: str) -> dict:
        """Open a generated copy in the complete incorporated desktop editor."""
        return self.craft_engines.open_editor(artifact_id, engine)

    def craft_create_layered_document(self, name: str, width: int, height: int, background: str) -> dict:
        """Create, save and export an editable PhotoCraft raster document."""
        return self.craft_engines.create_layered_document(name, width, height, background)

    def craft_import_compositor(self, source_path: str, preflight_only: bool = False) -> dict:
        """Validate/import an explicitly selected .comp package without source writes."""
        return self.craft_engines.import_compositor(source_path, preflight_only)

    def craft_create_layered_photo(self, photo_id: str) -> dict:
        """Open a copy of an indexed photo as an editable PhotoCraft project."""
        row = self._resolve_photo(photo_id, None)
        return self.craft_engines.create_layered_photo(Path(row["path"]))

    def figure_to_layers(self, figure: dict) -> dict:
        """Create a native raster/overlay copy while retaining the complete source."""
        from . import figures
        from .hoard_link.atomic import write_bytes_atomic
        figure, png, (width, height) = figures.validate(figure)
        if not 16 <= width <= 8192 or not 16 <= height <= 8192:
            raise ValueError('Layers requires a capture between 16 and 8192 pixels per dimension. The retained source is unchanged.')
        folder = self.settings.data_dir / 'figure-inputs' / figures.identity(figure)
        folder.mkdir(parents=True, exist_ok=True)
        source = folder / 'capture.png'
        write_bytes_atomic(source, png)
        write_bytes_atomic(folder / 'source.vfigure', figures.encoded(figure))
        return self.craft_engines.create_layered_document(str(figure.get('title') or 'Diagram')[:100], width, height, '#000000', source)

    def craft_develop_photo(self, photo_id: str, exposure: float, output_format: str = "png", long_edge: int = 0) -> dict:
        """Develop an indexed photo through LightCraft from a Daguerre-owned copy."""
        row = self._resolve_photo(photo_id, None)
        return self.craft_engines.develop_photo(Path(row["path"]), exposure, output_format, long_edge)

    def describe(self, photo_id: str, caption: bool = False) -> dict:
        row = self._resolve_photo(photo_id, None)
        photo_id = row["id"]
        d = dict(row)
        caption_error = None
        if caption and not row["caption"]:
            result = self._captioner().caption(Path(row["path"]))
            if result.ok:
                saved = self._store_caption(photo_id, result.caption, generated=True, previous=row["caption"])
                d["caption"] = result.caption if saved else self._resolve_photo(photo_id, None)["caption"]
            else:
                caption_error = result.error
        out = self._public(row)
        for k in (
            "make", "model", "lens", "f_number", "exposure_time", "iso", "focal_length",
            "orientation", "gps_lat", "gps_lon", "city", "region", "country", "caption",
            "date_source",
        ):
            if d.get(k) is not None:
                out[k] = d[k]
        if caption_error:
            out["caption_error"] = caption_error
        if row["missing"]:
            out["missing"] = True
        if not row["video_id"]:
            edits = self.edits_summary(row)
            if edits:
                out["edits"] = edits
            origin = self.photo_origin(row["id"])
            if origin:
                out["origin"] = origin
        return out

    def set_photo_caption(self, photo_id: str, text: str) -> dict:
        row = self._resolve_photo(photo_id, None)
        self._store_caption(row["id"], text.strip())
        return self.describe(row["id"])

    def _store_caption(self, photo_id: str, text: str, *, generated: bool = False, previous: str | None = None) -> bool:
        with self.conn as c:
            if generated:
                updated = c.execute("UPDATE photos SET caption = ? WHERE id = ? AND caption IS ?", (text, photo_id, previous))
            else:
                updated = c.execute("UPDATE photos SET caption = ? WHERE id = ?", (text, photo_id))
            if not updated.rowcount:
                return False
            rowid = c.execute("SELECT rowid FROM photos WHERE id = ?", (photo_id,)).fetchone()["rowid"]
            c.execute("DELETE FROM photos_fts WHERE rowid = ?", (rowid,))
            if text:
                c.execute("INSERT INTO photos_fts(rowid, photo_id, caption) VALUES (?, ?, ?)", (rowid, photo_id, text))
        return True

    def _captioner(self) -> LinkCaptioner:
        """The seam tests monkeypatch. Captions through Hoard Link's `vision`
        capability -- see daguerre_hoard/backend.py for how the legacy Ollama
        URL/model settings become that capability's explicit override."""
        return LinkCaptioner(lambda: self.backend.link)

    # A batch waits up to 20 x 30 s (~10 min) per photo for the shared
    # vision model to go idle before it postpones the rest.
    CAPTION_WAIT_ROUND_S = 30.0
    CAPTION_MAX_WAIT_ROUNDS = 20

    def start_caption_batch(self, limit: int = 500) -> str:
        limit = max(1, min(int(limit), 5000))
        WAIT_ROUND_S = self.CAPTION_WAIT_ROUND_S
        MAX_WAIT_ROUNDS = self.CAPTION_MAX_WAIT_ROUNDS

        def run(handle: JobHandle) -> None:
            captioner = self._captioner()
            probe = captioner.test_connection()
            if not probe.ok:
                raise RuntimeError(probe.error)
            rows = self.conn.execute(
                "SELECT id, path FROM photos WHERE missing = 0 AND caption IS NULL ORDER BY taken_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
            done = failed = 0
            for i, r in enumerate(rows, start=1):
                # Good citizen: a batch job yields to whatever the owner is
                # doing with the shared model instead of racing it, and
                # postpones (stops, keeping what it captioned) if the model
                # stays busy -- it never barges in on a long conversation.
                for _ in range(MAX_WAIT_ROUNDS):
                    if self.backend.link.sync.wait_idle("vision", max_wait_s=WAIT_ROUND_S):
                        break
                    handle.progress(
                        (i - 1) / max(1, len(rows)),
                        f"the shared vision model is busy; waiting ({done}/{len(rows)} captioned so far)",
                    )
                else:
                    handle.set_stats({"captioned": done, "failed": failed, "postponed": len(rows) - i + 1})
                    handle.progress(
                        (i - 1) / max(1, len(rows)),
                        f"postponed: the shared vision model stayed busy; captioned {done}/{len(rows)}, "
                        "start the batch again later for the rest",
                    )
                    return
                result = captioner.caption(Path(r["path"]))
                if result.ok:
                    if self._store_caption(r["id"], result.caption, generated=True):
                        done += 1
                else:
                    failed += 1
                handle.progress(i / max(1, len(rows)), f"captioned {done}/{len(rows)}, {failed} failed")
            handle.set_stats({"captioned": done, "failed": failed})

        return self.jobs.start("captions", run)

    # ------------------------------------------------------------------ #
    # Shared model backend (Hoard Link)
    # ------------------------------------------------------------------ #
    def backend_status(self) -> dict:
        """GET /api/backend: Hoard Link's resolution for every capability,
        plus the one thing it does not know about -- the CLIP image search
        model, which is always local and never shared (it is not a chat/
        embeddings-text model Hoard Link's capabilities cover)."""
        status = self.backend.status()
        status["image_search"] = {
            "engine": "local CLIP (ONNX Runtime), not part of the shared backend",
            "active": self.embedder.name,
            "semantic": not isinstance(self.embedder, FakeEmbedder),
        }
        return status

    # ------------------------------------------------------------------ #
    # Model and geodata (explicit, user-triggered downloads)
    # ------------------------------------------------------------------ #
    def model_status(self) -> dict:
        state = ClipEmbedder.cache_state(self.settings.models_dir)
        return {
            "active": self.embedder.name,
            "clip_downloaded": state["image"] and state["text"],
            "cache_bytes": state["bytes"],
            "download_size_hint_mb": MODEL_DOWNLOAD_BYTES // _MB,
            "downloading": bool(self.jobs.running("model_download")),
        }

    def _watch_model_download(self, handle: JobHandle, done: threading.Event, every_s: float = 2.0) -> None:
        """A1 (re-walk): the download sat at a static "5%" for over ten
        minutes on a slow connection, which looks frozen. Report the bytes
        already on disk instead ("downloading the image model: 322 of about
        579 MB"), moving the bar from 5% to 85%."""
        while not done.wait(every_s):
            got = ClipEmbedder.cache_state(self.settings.models_dir)["bytes"]
            fraction = min(1.0, got / MODEL_DOWNLOAD_BYTES)
            handle.progress(
                0.05 + 0.8 * fraction,
                f"downloading the image model: {got // _MB} of about {MODEL_DOWNLOAD_BYTES // _MB} MB",
            )

    def start_model_download(self) -> str:
        running = self.jobs.running("model_download")
        if running:
            return running[0]["id"]

        def run(handle: JobHandle) -> None:
            with self._model_lock:
                handle.progress(0.05, "downloading the image model (about 600 MB)")
                done = threading.Event()
                watcher = threading.Thread(target=self._watch_model_download, args=(handle, done), daemon=True)
                watcher.start()
                try:
                    clip = ClipEmbedder(self.settings.models_dir, local_only=False)
                finally:
                    done.set()
                    watcher.join(timeout=5)
            handle.progress(0.9, "model ready; waiting for any running scan, then re-embedding")
            # Swap only between index runs: a run in progress keeps the
            # embedder it started with, so its vectors are never labelled
            # with the other model's name.
            with self._index_lock:
                self.embedder = clip
            self._run_index(None, handle)
            # A1: "indexed 263 files: 0 new, 0 changed" did not say that the
            # thing the owner asked for -- content search -- is now ready.
            job = self.jobs.get(handle.id) or {}
            embedded = (job.get("stats") or {}).get("embedded", 0)
            handle.progress(1.0, f"image model ready: {embedded} photos analysed, content search is on")

        return self.jobs.start("model_download", run)

    def start_geodata_download(self) -> str:
        def run(handle: JobHandle) -> None:
            handle.progress(0.05, "downloading GeoNames cities1000 (about 10 MB)")
            download_geonames(self.settings.geodata_dir)
            self.geocoder = ReverseGeocoder(self.settings.geodata_dir)
            handle.progress(0.6, "re-geocoding photos with GPS")
            with self._index_lock:
                handle.set_stats({"regeocoded": self._regeocode_all()})

        return self.jobs.start("geodata_download", run)

    def _geocoder_stamp(self) -> str:
        return f"{self.geocoder.source}:{GEOCODER_VERSION}"

    def _regeocode_all(self) -> int:
        """Relabel every photo with GPS using the current geocoder. A photo
        the geocoder can no longer place loses its old label instead of
        keeping a wrong one (A11: "Lisbon, Portugal" on a Cadiz beach)."""
        c = self.conn
        rows = c.execute("SELECT id, gps_lat, gps_lon FROM photos WHERE gps_lat IS NOT NULL AND gps_lon IS NOT NULL").fetchall()
        for r in rows:
            m = self.geocoder.lookup(r["gps_lat"], r["gps_lon"])
            c.execute(
                "UPDATE photos SET city = ?, region = ?, country = ? WHERE id = ?",
                (m.city, m.region, m.country, r["id"]) if m else (None, None, None, r["id"]),
            )
        dbmod.set_setting(c, "geocoder_version", self._geocoder_stamp())
        c.commit()
        return len(rows)

    def _maybe_regeocode(self) -> str | None:
        """B4/A11 (re-walk): the fixed labels only reached photos indexed
        after the fix -- a rescan skips unchanged files, so an existing
        library kept "Restelo, Portugal" and `place="Lisbon"` still found 2
        of 54 trip photos. When the geocoder's labelling changed since the
        library was last labelled, relabel it once in the background."""
        c = self.conn
        if dbmod.get_setting(c, "geocoder_version") == self._geocoder_stamp():
            return None
        has_gps = c.execute("SELECT 1 FROM photos WHERE gps_lat IS NOT NULL LIMIT 1").fetchone()
        if not has_gps:
            dbmod.set_setting(c, "geocoder_version", self._geocoder_stamp())
            return None

        def run(handle: JobHandle) -> None:
            handle.progress(0.1, "updating place names")
            with self._index_lock:
                handle.set_stats({"regeocoded": self._regeocode_all()})

        return self.jobs.start("regeocode", run)

    # ------------------------------------------------------------------ #
    # Duplicates / timeline / places / library status
    # ------------------------------------------------------------------ #
    def duplicates(
        self, kind: str = "exact", limit: int = 10, summary: bool = False, include_ids: bool = False
    ) -> dict:
        if kind not in ("exact", "near"):
            raise ValidationError(f"kind must be 'exact' or 'near', got {kind!r}")
        limit = _clamp_limit(limit, 10)
        rows = self.conn.execute("SELECT * FROM photos WHERE missing = 0 AND video_id IS NULL").fetchall()
        photo_rows = [
            PhotoRow(
                id=r["id"], path=r["path"], size=r["size"], width=r["width"], height=r["height"],
                taken_at=r["taken_at"], content_hash=r["content_hash"],
                phash=int(r["phash"], 16) if r["phash"] else None,
                mtime_ns=r["mtime_ns"] or 0,
            )
            for r in rows
        ]
        by_id = {r["id"]: r for r in rows}
        groups = exact_duplicate_groups(photo_rows) if kind == "exact" else near_duplicate_groups(photo_rows)

        def reclaim(g) -> int:
            return sum(by_id[p]["size"] for p in g.photo_ids if p != g.keeper_id)

        groups.sort(key=lambda g: (-reclaim(g), by_id[g.keeper_id]["path"]))
        out = []
        for g in groups[:limit]:
            others = [p for p in g.photo_ids if p != g.keeper_id]
            if summary:
                # A4 (live report): the full per-photo dict for every member
                # of every group made a 10-group result ~8.6k tokens. An
                # agent needs the keeper and enough of the rest to explain
                # itself, not every photo's width/height/thumbnail_url.
                entry = {
                    "kind": g.kind,
                    "keeper_id": g.keeper_id,
                    "keeper_path": by_id[g.keeper_id]["path"],
                    "count": len(g.photo_ids),
                    "max_distance": g.max_distance,
                    "reclaimable_bytes": reclaim(g),
                    "other_paths": [by_id[p]["path"] for p in others[:3]],
                }
                if len(others) > 3:
                    entry["more_paths"] = len(others) - 3
                if include_ids:
                    entry["photo_ids"] = [g.keeper_id] + others
                out.append(entry)
            else:
                keeper_first = [g.keeper_id] + others
                out.append({
                    "kind": g.kind,
                    "keeper_id": g.keeper_id,
                    "max_distance": g.max_distance,
                    "reclaimable_bytes": reclaim(g),
                    "photos": [self._public(by_id[pid]) for pid in keeper_first],
                })
        result = {
            "kind": kind,
            "count": len(out),
            "total_groups": len(groups),
            "has_more": len(groups) > limit,
            "reclaimable_bytes_total": sum(reclaim(g) for g in groups),
            "groups": out,
        }
        if kind == "near":
            # A3 (re-walk): near groups can join different photos (six
            # different scans of one album, several receipts), so the total
            # is an upper bound, not space that is safe to take.
            result["note"] = (
                "near duplicates are look-alikes, not proven copies: a group can hold different "
                "photos (scans, receipts, a burst). reclaimable_bytes_total is an upper bound; "
                "tell the owner to check each group before deleting anything"
            )
        return result

    def timeline(self, year: int | None = None, samples: int = 0) -> dict:
        if year is not None:
            year = self.validate_filters({"year": year})["year"]
        c = self.conn
        rows = c.execute(
            "SELECT substr(taken_at,1,4) y, substr(taken_at,6,2) m, COUNT(*) c FROM photos "
            "WHERE missing = 0 AND video_id IS NULL AND taken_at IS NOT NULL GROUP BY y, m ORDER BY y, m"
        ).fetchall()
        by_year: dict[str, dict[str, int]] = {}
        for r in rows:
            by_year.setdefault(r["y"], {})[r["m"]] = r["c"]
        today = dt.date.today()
        month_day = f"{today.month:02d}-{today.day:02d}"
        otd_rows = c.execute(
            "SELECT * FROM photos WHERE missing = 0 AND video_id IS NULL AND substr(taken_at,6,5) = ? "
            "AND substr(taken_at,1,4) < ? ORDER BY taken_at DESC",
            (month_day, f"{today.year:04d}"),
        ).fetchall()
        result: dict[str, Any] = {
            "on_this_day": [
                {"id": r["id"], "taken_at": r["taken_at"], "place": r["city"],
                 "thumbnail_url": self.thumbnail_url(r["id"])}
                for r in otd_rows[:10]
            ],
            "on_this_day_count": len(otd_rows),
        }
        if year is None:
            result["years"] = {y: sum(m.values()) for y, m in by_year.items()}
            result["months"] = by_year
        else:
            result["year"] = year
            result["months"] = {str(year): by_year.get(f"{year:04d}", {})}
            result["total"] = sum(result["months"][str(year)].values())
        if samples:
            sample_map: dict[str, list[str]] = {}
            for y, months in result["months"].items():
                for m in months:
                    ids = c.execute(
                        "SELECT id FROM photos WHERE missing = 0 AND video_id IS NULL AND substr(taken_at,1,7) = ? "
                        "ORDER BY taken_at LIMIT ?",
                        (f"{y}-{m}", int(samples)),
                    ).fetchall()
                    sample_map[f"{y}-{m}"] = [r["id"] for r in ids]
            result["samples"] = sample_map
        return result

    def places(self) -> dict:
        # Re-walk (UC8): with the world-cities data, Places listed 22 Madrid
        # neighbourhoods ("Ibiza", "Salamanca" read as the island and the
        # other city) and no "Madrid". Group by the city a place belongs
        # to; opening it filters with place=<that city>, which matches the
        # neighbourhoods through `region`.
        rows = self.conn.execute(
            "SELECT country, COALESCE(region, city) AS place, COUNT(*) c, MIN(id) sample_id FROM photos "
            "WHERE missing = 0 AND video_id IS NULL AND city IS NOT NULL GROUP BY country, place ORDER BY country, c DESC"
        ).fetchall()
        by_country: dict[str, list[dict]] = {}
        for r in rows:
            by_country.setdefault(r["country"] or "?", []).append(
                {"city": r["place"], "count": r["c"], "sample_thumbnail_url": self.thumbnail_url(r["sample_id"])}
            )
        # A11 (live report): beyond geocode.NEARBY_KM a photo gets a country
        # but no city (see _format_place) -- surfaced here so the UI can
        # suggest the world-cities download instead of silently dropping
        # those photos from the Places page.
        # Re-walk: the bundled table gives up entirely beyond the cutoff (no
        # country either), so counting "country but no city" found none of
        # the Cadiz photos and the download hint never showed. Count every
        # photo that has GPS but no city.
        approximate_count = self.conn.execute(
            "SELECT COUNT(*) c FROM photos WHERE missing = 0 AND video_id IS NULL AND city IS NULL AND gps_lat IS NOT NULL"
        ).fetchone()["c"]
        out: dict[str, Any] = {"countries": by_country, "approximate_count": approximate_count}
        if approximate_count and self.geocoder.source == "bundled-fixture":
            out["note"] = (
                f"{approximate_count} photo(s) are too far from the built-in 10 cities to place precisely; "
                "download the full world-cities dataset in Settings for accurate places."
            )
        return out

    def place_by_key(self, key: str) -> dict:
        """The place behind `hoard://daguerre/place/<key>`.

        The family memory files each distinct (city, region, country) of the photos as one place whose id is the
        SHA-256 of that triple written as a JSON list. The same triples are rebuilt here, so the id opens the group
        the Places page shows for it (`open`: the city a neighbourhood belongs to, else the city itself; None for a
        place known only by its country, which has no page of its own)."""
        key = str(key or "").strip().lower()
        if not re.fullmatch(r"[0-9a-f]{64}", key):
            raise NotFoundError(f"no such place: {key[:80]}")
        rows = self.conn.execute(
            "SELECT city, region, country, COUNT(*) c FROM ("
            f"SELECT {PLACE_CITY} AS city, {PLACE_REGION} AS region, {PLACE_COUNTRY} AS country"
            " FROM photos WHERE missing = 0 AND video_id IS NULL"
            f" AND ({PLACE_CITY} IS NOT NULL OR {PLACE_COUNTRY} IS NOT NULL)"
            ") GROUP BY city, region, country"
        ).fetchall()
        for r in rows:
            triple = [r["city"], r["region"], r["country"]]
            data = json.dumps(triple, ensure_ascii=False, sort_keys=True, allow_nan=False)
            if hashlib.sha256(data.encode("utf-8")).hexdigest() == key:
                return {"key": key, "city": r["city"], "region": r["region"], "country": r["country"],
                        "label": ", ".join(dict.fromkeys(part for part in triple if part)),
                        "open": r["region"] or r["city"], "count": r["c"]}
        raise NotFoundError(f"no such place: {key}")

    def photos_at_place(self, key: str, limit: int = 60, offset: int = 0) -> dict:
        place = self.place_by_key(key)
        where = (
            "missing = 0 AND video_id IS NULL "
            f"AND ({PLACE_CITY}) IS ? AND ({PLACE_REGION}) IS ? AND ({PLACE_COUNTRY}) IS ?"
        )
        params = [place["city"], place["region"], place["country"]]
        return {"place": place, **self._list_photo_page(where, params, limit, offset)}

    def library_status(self, compact: bool = False) -> dict:
        c = self.conn
        total = c.execute("SELECT COUNT(*) c FROM photos WHERE missing = 0 AND video_id IS NULL").fetchone()["c"]
        missing = c.execute("SELECT COUNT(*) c FROM photos WHERE missing = 1 AND video_id IS NULL").fetchone()["c"]
        video_count = c.execute("SELECT COUNT(*) c FROM videos WHERE missing = 0").fetchone()["c"]
        frame_count = c.execute("SELECT COUNT(*) c FROM photos WHERE missing = 0 AND video_id IS NOT NULL").fetchone()["c"]
        stale = c.execute(
            "SELECT COUNT(*) c FROM photos WHERE missing = 0 AND "
            "(embed_row IS NULL OR embed_model IS NULL OR embed_model != ?)",
            (self.embedder.name,),
        ).fetchone()["c"]
        jobs = self.jobs.list(limit=5)
        status = {
            "roots": self.list_roots(),
            "photo_count": total,
            "missing_count": missing,
            "video_count": video_count,
            "frame_count": frame_count,
            "video_frames": self.video_settings(),
            "embedder": {
                "name": self.embedder.name,
                "dim": self.embedder.dim,
                "semantic": not isinstance(self.embedder, FakeEmbedder),
                "stale_photos": stale,
            },
            "geocoder_source": self.geocoder.source,
            "heic_support": HEIF_AVAILABLE,
            "indexing": any(j["status"] == "running" and j["kind"] in ("index", "model_download") for j in jobs),
            "recent_jobs": jobs,
            "ollama": {
                "base_url": dbmod.get_setting(c, "ollama_base_url", DEFAULT_BASE_URL),
                "model": dbmod.get_setting(c, "ollama_model", DEFAULT_MODEL),
            },
        }
        if compact:
            status["roots"] = [
                {"id": r["id"], "path": r["path"], "photo_count": r["photo_count"], "exists": r["exists"]}
                for r in status["roots"]
            ]
            status["recent_jobs"] = [
                {k: j.get(k) for k in ("id", "kind", "status", "progress", "message")} for j in jobs[:3]
            ]
            status.pop("ollama")
            if isinstance(self.embedder, FakeEmbedder):
                status["note"] = FAKE_EMBEDDER_NOTE
        return status

    # ------------------------------------------------------------------ #
    # Albums
    # ------------------------------------------------------------------ #
    @staticmethod
    def _clean_album_name(name: str) -> str:
        if not isinstance(name, str) or not name.strip():
            raise ValidationError("name is required: a short album title such as 'Lisbon 2024'")
        return " ".join(name.split())[:100]

    def album(self, name: str, photo_ids: list[str] | None = None, created_by: str = "agent") -> dict:
        name = self._clean_album_name(name)
        photo_ids = list(photo_ids or [])
        if len(photo_ids) > 500:
            raise ValidationError("at most 500 photo_ids per call; call again to add more")
        c = self.conn
        folded = _fold_album_name(name)
        row = next(
            (r for r in c.execute("SELECT * FROM albums").fetchall() if _fold_album_name(r["name"]) == folded),
            None,
        )
        created = False
        if row:
            album_id = row["id"]
        else:
            album_id = uuid.uuid4().hex
            created = True
            c.execute(
                "INSERT INTO albums(id, name, created_at, created_by) VALUES (?, ?, ?, ?)",
                (album_id, name, _now(), "user" if created_by == "user" else "agent"),
            )
        added, unknown = 0, []
        for pid in photo_ids:
            pid_norm = str(pid).strip().lower()
            if ID_RE.match(pid_norm) and c.execute("SELECT 1 FROM photos WHERE id = ?", (pid_norm,)).fetchone():
                cur = c.execute(
                    "INSERT OR IGNORE INTO album_photos(album_id, photo_id, added_at) VALUES (?, ?, ?)",
                    (album_id, pid_norm, _now()),
                )
                added += cur.rowcount
            else:
                unknown.append(str(pid))
        c.commit()
        album = self.get_album(album_id, limit=10)
        album.update({"created": created, "added": added, "unknown_ids": unknown})
        return album

    @staticmethod
    def _require_distinct_album_name(conn: sqlite3.Connection, album_id: str, name: str) -> None:
        folded = _fold_album_name(name)
        others = conn.execute("SELECT name FROM albums WHERE id != ?", (album_id,))
        if any(_fold_album_name(row["name"]) == folded for row in others):
            raise ValidationError("Another album already has this name.")

    def duplicate_album(self, source_id: str, name: str, created_by: str = "user") -> dict:
        name = self._clean_album_name(name)
        album_id = uuid.uuid4().hex
        with self.conn as c:
            c.execute("BEGIN IMMEDIATE")
            self._require_distinct_album_name(c, album_id, name)
            copied = c.execute(
                "INSERT INTO albums(id, name, created_at, created_by, source_uri, cover_photo_id) "
                "SELECT ?, ?, ?, ?, source_uri, cover_photo_id FROM albums WHERE id = ?",
                (album_id, name, _now(), created_by, source_id),
            )
            if not copied.rowcount:
                raise NotFoundError("Album not found.")
            c.execute(
                "INSERT INTO album_photos(album_id, photo_id, added_at, position) "
                "SELECT ?, photo_id, added_at, position FROM album_photos WHERE album_id = ?",
                (album_id, source_id),
            )
            c.execute(
                "INSERT INTO album_documents(album_id, uri, title) "
                "SELECT ?, uri, title FROM album_documents WHERE album_id = ? ORDER BY rowid",
                (album_id, source_id),
            )
            c.execute("INSERT INTO album_frames(album_id, photo_id, frame) "
                      "SELECT ?, photo_id, frame FROM album_frames WHERE album_id = ?", (album_id, source_id))
        return self.get_album(album_id)

    def rename_album(self, album_id: str, name: str) -> dict:
        name = self._clean_album_name(name)
        with self.conn as c:
            c.execute("BEGIN IMMEDIATE")
            self._require_distinct_album_name(c, album_id, name)
            updated = c.execute("UPDATE albums SET name = ? WHERE id = ?", (name, album_id))
            if not updated.rowcount:
                raise NotFoundError("Album not found.")
        return self.get_album(album_id)

    def set_album_order(self, album_id: str, photo_ids: list[str]) -> dict:
        with self.conn as c:
            c.execute("BEGIN IMMEDIATE")
            album = c.execute("SELECT source_uri FROM albums WHERE id = ?", (album_id,)).fetchone()
            if album is None:
                raise NotFoundError("Album not found.")
            existing = {
                row["id"]: None for row in self._album_photo_rows(album_id, album["source_uri"])
            }
            first = dict.fromkeys(photo_id for photo_id in photo_ids if photo_id in existing)
            if first:
                ordered = first | existing
                self._save_album_positions(c, album_id, ordered)
        return self.get_album(album_id)

    @staticmethod
    def _save_album_positions(conn: sqlite3.Connection, album_id: str, photo_ids: Iterable[str]) -> None:
        conn.executemany(
            "UPDATE album_photos SET position = ? WHERE album_id = ? AND photo_id = ?",
            ((position, album_id, photo_id) for position, photo_id in enumerate(photo_ids)),
        )

    def set_album_cover(self, album_id: str, photo_id: str | None) -> dict:
        with self.conn as c:
            if photo_id and not c.execute(
                "SELECT 1 FROM album_photos WHERE album_id = ? AND photo_id = ?", (album_id, photo_id)
            ).fetchone():
                raise ValidationError("Choose a photo from this album for its cover.")
            c.execute("UPDATE albums SET cover_photo_id = ? WHERE id = ?", (photo_id, album_id))
        return self.get_album(album_id)

    def remove_from_album(self, album_id: str, photo_ids: list[str]) -> dict:
        """UI-only: the agent can create and extend albums, not shrink them."""
        c = self.conn
        for pid in photo_ids:
            c.execute("DELETE FROM album_photos WHERE album_id = ? AND photo_id = ?", (album_id, pid))
        c.execute(
            "UPDATE albums SET cover_photo_id = NULL WHERE id = ? AND cover_photo_id IS NOT NULL "
            "AND NOT EXISTS (SELECT 1 FROM album_photos WHERE album_id = ? AND photo_id = albums.cover_photo_id)",
            (album_id, album_id),
        )
        c.commit()
        return self.get_album(album_id)

    def delete_album(self, album_id: str) -> None:
        """UI-only. Deletes the collection, never the photos in it."""
        c = self.conn
        c.execute("DELETE FROM album_photos WHERE album_id = ?", (album_id,))
        c.execute("DELETE FROM albums WHERE id = ?", (album_id,))
        c.commit()

    def list_albums(self, query: str = "") -> list[dict]:
        match = _fold_album_name(query.strip())
        rows = self.conn.execute(
            "SELECT a.*, (SELECT COUNT(*) FROM album_photos ap JOIN photos p ON p.id = ap.photo_id "
            "WHERE ap.album_id = a.id) AS photo_count, "
            "COALESCE((SELECT ap.photo_id FROM album_photos ap WHERE ap.album_id = a.id AND ap.photo_id = a.cover_photo_id), "
            "(SELECT ap.photo_id FROM album_photos ap WHERE ap.album_id = a.id ORDER BY ap.added_at LIMIT 1)) AS cover_id "
            "FROM albums a ORDER BY a.created_at DESC"
        ).fetchall()
        return [
            {
                "id": r["id"], "name": r["name"], "created_at": r["created_at"], "created_by": r["created_by"],
                "photo_count": r["photo_count"],
                "cover_thumbnail_url": self.thumbnail_url(r["cover_id"]) if r["cover_id"] else None,
            }
            for r in rows
            if not match or match in _fold_album_name(r["name"])
        ]

    def album_reference(self, album_id: str) -> dict:
        from urllib.parse import quote

        row = self.conn.execute("SELECT id, name FROM albums WHERE id = ?", (album_id,)).fetchone()
        if row is None:
            raise NotFoundError("Album not found.")
        uri = "hoard://daguerre/album/" + quote(row["id"], safe="")
        return {"uri": uri, "title": row["name"]}

    def start_document_import(self, uri: str, album_id: str | None = None) -> str:
        from .hoard_link import fam_open

        if album_id is not None:
            self.album_reference(album_id)

        target = fam_open.parse(uri)
        if not target or target["app"] != "kafka" or target["kind"] != "document" or not target["id"]:
            raise ValidationError("Use a Kafka document address.")
        locator = target["locator"] or ""
        pages = locator.removeprefix("page:") if locator.startswith("page:") else ""
        return self.jobs.start("document_import", lambda handle: self._import_document_pages(target, pages, handle, album_id))

    def _import_document_pages(self, target: dict, pages: str, handle: JobHandle, album_id: str | None = None) -> None:
        from .hoard_link import fam_docs
        from .hoard_link.atomic import write_bytes_atomic

        uri = target["uri"]
        document_id = hashlib.sha256(f"document-import:{uri}".encode()).hexdigest()[:32]
        root = self.settings.data_dir / "document-pages"
        destination = root / document_id
        images: list[Path] = []
        handle.progress(0.0, "rendering document pages")
        result = fam_docs.pdf_to_images(target["id"], pages=pages)
        if not result.get("ok"):
            raise RuntimeError("The document service could not render these pages.")
        rendered = [Path(file) for file in result.get("paths", [])]
        if result.get("out_dir") and len(rendered) < result.get("pages", 0):
            rendered = sorted(Path(result["out_dir"]).glob("*.png"))
        if not rendered:
            raise RuntimeError("No rendered pages were received from the document service.")
        title = re.sub(r"_p[0-9]+$", "", rendered[0].stem).replace("_", " ")
        title = " ".join(title.split())[:100] or "PDF"
        destination.mkdir(parents=True, exist_ok=True)
        for image in rendered:
            page = re.search(r"_p([0-9]+)$", image.stem)
            name = f"page-{int(page[1]):08d}.png" if page else image.name
            stored = destination / name
            content = image.read_bytes()
            if not stored.is_file() or stored.read_bytes() != content:
                write_bytes_atomic(stored, content)
            images.append(stored)

        root_id = self.add_root(str(root))["id"]
        self._run_index(root_id, handle)
        c = self.conn
        indexed = [c.execute("SELECT id FROM photos WHERE path = ? AND missing = 0", (str(path),)).fetchone()
                   for path in sorted(images)]
        photo_ids = [row["id"] for row in indexed if row]
        if not photo_ids:
            raise RuntimeError("The rendered pages could not be indexed.")
        with c:
            c.execute("BEGIN IMMEDIATE")
            existing_ids = None
            if album_id is None:
                album_id = document_id
                c.execute(
                    "INSERT OR IGNORE INTO albums(id, name, created_at, created_by, source_uri) VALUES (?, ?, ?, 'user', ?)",
                    (album_id, title, _now(), uri),
                )
            else:
                album = c.execute("SELECT source_uri FROM albums WHERE id = ?", (album_id,)).fetchone()
                if album is None:
                    raise NotFoundError("Album not found.")
                existing_ids = [row["id"] for row in self._album_photo_rows(album_id, album["source_uri"])]

            c.executemany("INSERT OR IGNORE INTO album_photos(album_id, photo_id, added_at) VALUES (?, ?, ?)",
                          [(album_id, photo_id, _now()) for photo_id in photo_ids])
            if existing_ids is not None:
                self._save_album_positions(c, album_id, dict.fromkeys([*existing_ids, *photo_ids]))
            c.execute(
                "INSERT INTO album_documents(album_id, uri, title) VALUES (?, ?, ?) "
                "ON CONFLICT(album_id, uri) DO UPDATE SET title = excluded.title",
                (album_id, uri, title),
            )
        handle.set_stats({"album_id": album_id, "pages": len(images), "indexed": len(photo_ids)})

    def file_selection_pdf(self, photo_ids: list[str], title: str) -> dict:
        from tempfile import TemporaryDirectory
        from urllib.parse import quote

        from .hoard_link import fam_docs

        stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", title.strip())[:80].strip(" .")
        filename = f"Selection - {stem}.pdf" if stem else "Photo selection.pdf"
        with TemporaryDirectory(prefix="selection-pdf-", dir=self.settings.data_dir) as temporary:
            folder = Path(temporary)
            images: list[str] = []
            omitted: list[str] = []
            for index, photo_id in enumerate(photo_ids, 1):
                try:
                    image = self.render_preview(photo_id, size=4096)
                except (NotFoundError, OSError):
                    omitted.append(photo_id)
                    continue
                page = folder / f"page-{index:05d}.jpg"
                page.write_bytes(image)
                images.append(str(page))
            receipt = {"ok": False, "pages": len(images), "omitted": omitted}
            if not images:
                return receipt
            result = fam_docs.images_to_pdf(
                images, page_size="fit", margin_mm=0, output=str(folder / filename), file_result=True,
            )
        if result.get("ok"):
            document = next((entry for entry in result.get("filed") or [] if entry.get("doc_id")), None)
            if document:
                return {
                    **receipt, "ok": True, "created": bool(document.get("created")),
                    "uri": "hoard://kafka/document/" + quote(document["doc_id"], safe=""),
                }
        return receipt

    def file_photo_original(self, photo_id: str) -> dict:
        photo = self._resolve_photo(photo_id, None)
        if photo["video_id"]:
            raise ValidationError("Choose a still photo to file its original.")
        original = Path(photo["path"])
        if not original.is_file():
            raise NotFoundError("The original photo is not reachable.")
        return self._file_document("doc_add_file", {"path": str(original)})

    def file_album_reference(self, album_id: str) -> dict:
        from urllib.parse import quote

        reference = self.album_reference(album_id)
        rows = self.conn.execute(
            "SELECT p.id FROM album_photos a JOIN photos p ON p.id = a.photo_id "
            "WHERE a.album_id = ? AND p.missing = 0 AND p.video_id IS NULL ORDER BY p.id",
            (album_id,),
        )
        photo_uris = ["hoard://daguerre/photo/" + quote(row["id"], safe="") for row in rows]
        text = "\n".join([reference["title"], "", reference["uri"], "", *photo_uris])
        return self._file_document("doc_add_text", {"title": reference["title"], "text": text, "kind": "other"})

    @staticmethod
    def _file_document(tool: str, arguments: dict) -> dict:
        from urllib.parse import quote

        from .hoard_link import family

        response = family.call("kafka", tool, arguments, timeout=60)
        result = response.get("result")
        if not response.get("ok") or not isinstance(result, dict):
            return {"ok": False}
        documents = result.get("documents") or []
        document_id = (documents[0].get("id") if documents else None) or result.get("duplicate_of")
        if not isinstance(document_id, str) or not document_id:
            return {"ok": False}
        return {
            "ok": True, "created": bool(result.get("created")),
            "uri": "hoard://kafka/document/" + quote(document_id, safe=""),
        }

    def _photo_reference(self, photo_id: str) -> dict:
        from pathlib import PureWindowsPath

        row = self._resolve_photo(photo_id, None)
        stem = PureWindowsPath(row["path"]).stem
        title = stem.replace("_", " ").replace("-", " ").strip() or stem
        keywords = self._load_edits(row["id"])["keywords"] or []
        return {
            "uri": f"hoard://daguerre/photo/{row['id']}",
            "title": title,
            "text": " ".join(filter(None, [row["caption"], *keywords])),
        }

    def related_photo(self, photo_id: str) -> dict:
        from .hoard_link import fam_related

        return fam_related.related(
            **self._photo_reference(photo_id),
            scope={"sphere": "personal"}, exclude_app="daguerre", timeout_s=4,
        )

    def publish_photo(self, photo_id: str) -> dict:
        from .hoard_link import fam_know

        reference = self._photo_reference(photo_id)
        result = fam_know.remember({
            **reference,
            "kind": "entity",
            "scope": {"sphere": "personal"},
            "by_app": "daguerre",
            "source": {"uri": reference["uri"], "record_type": "photos"},
            "meta": {"entity_type": "photo"},
        }, timeout_s=5)
        return {"uri": reference["uri"], "ok": result["ok"], "queued": result.get("queued", False)}

    def related_album(self, album_id: str) -> dict:
        from .hoard_link import fam_related

        reference = self.album_reference(album_id)
        return fam_related.related(
            **reference, scope={"sphere": "personal"}, exclude_app="daguerre", timeout_s=4,
        )

    def publish_album(self, album_id: str) -> dict:
        from .hoard_link import fam_know

        reference = self.album_reference(album_id)
        item = {
            **reference,
            "kind": "entity",
            "scope": {"sphere": "personal"},
            "by_app": "daguerre",
            "source": {"uri": reference["uri"], "record_type": "albums"},
            "meta": {"entity_type": "album"},
        }
        key = hashlib.sha256(json.dumps(item, sort_keys=True).encode()).hexdigest()
        result = fam_know.remember(item, idempotency_key="daguerre-album-" + key, timeout_s=5)
        return {**reference, "ok": result["ok"], "queued": result.get("queued", False)}

    def _album_photo_rows(self, album_id: str, source_uri: str | None) -> list[sqlite3.Row]:
        fallback = "p.path" if source_uri else "ap.added_at DESC"
        return self.conn.execute(
            "SELECT p.* FROM photos p JOIN album_photos ap ON ap.photo_id = p.id "
            f"WHERE ap.album_id = ? ORDER BY ap.position IS NULL, ap.position, {fallback}, p.id",
            (album_id,),
        ).fetchall()

    def get_album(self, album_id: str, limit: int | None = None) -> dict:
        row = self.conn.execute("SELECT * FROM albums WHERE id = ?", (album_id,)).fetchone()
        if not row:
            raise NotFoundError(f"album not found: {album_id}")
        photos = self._album_photo_rows(album_id, row["source_uri"])
        shown = photos if limit is None else photos[:limit]
        out = {
            "id": row["id"],
            "name": row["name"],
            "created_at": row["created_at"],
            "created_by": row["created_by"],
            "photo_count": len(photos),
            "photos": [self._public(p) for p in shown],
        }
        documents = [dict(document) for document in self.conn.execute(
            "SELECT uri, title FROM album_documents WHERE album_id = ? ORDER BY rowid",
            (album_id,),
        )]
        if row["source_uri"]:
            out["source_uri"] = row["source_uri"]
            if not any(document["uri"] == row["source_uri"] for document in documents):
                documents.insert(0, {"uri": row["source_uri"], "title": ""})
        if documents:
            out["source_documents"] = documents
        if row["cover_photo_id"]:
            out["cover_photo_id"] = row["cover_photo_id"]
        frames = {row["photo_id"]: json.loads(row["frame"]) for row in self.conn.execute(
            "SELECT photo_id, frame FROM album_frames WHERE album_id = ?", (album_id,)
        )}
        if frames:
            out["frames"] = [{"photo_id": row["id"], **frames[row["id"]]} for row in shown if row["id"] in frames]
        receipt = self.still_album_receipt(album_id)
        if receipt:
            out["still_delivery"] = receipt
        if limit is not None:
            out["has_more"] = len(photos) > limit
        return out

    # ------------------------------------------------------------------ #
    # Agent audit log
    # ------------------------------------------------------------------ #
    def log_agent_call(self, tool: str, args_summary: str, ok: bool, duration_ms: float, error: str | None) -> None:
        c = self.conn
        c.execute(
            "INSERT INTO agent_calls(tool, args_summary, ok, duration_ms, error, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (tool, args_summary[:500], 1 if ok else 0, duration_ms, (error or None) and error[:500], _now()),
        )
        c.commit()

    def recent_agent_calls(self, limit: int = 20) -> list[dict]:
        rows = self.conn.execute(
            "SELECT * FROM agent_calls ORDER BY id DESC LIMIT ?", (max(1, min(int(limit), 200)),)
        ).fetchall()
        return [dict(r) for r in rows]
