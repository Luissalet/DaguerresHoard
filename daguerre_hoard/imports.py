"""Pictures and videos that arrive one by one: from another app, an agent or a file dropped on the page.

The file is copied into the profile (``imports/<year-month>/``) and indexed like any other. The original stays where it
was, and a picture the library already has is used as it is instead of being copied again.
"""

from __future__ import annotations

import re
import shutil
import threading
import urllib.parse
from datetime import datetime
from pathlib import Path

from .config import VIDEO_EXTENSIONS
from .formats import indexable_extensions
from .hashing import content_hash

_LOCK = threading.Lock()


class _Quiet:
    """An index run nobody follows: it finishes before the answer."""

    def progress(self, fraction: float, message: str = "") -> None: ...

    def set_stats(self, stats: dict) -> None: ...


def _clean(name: str) -> str:
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', " ", str(name or "")).strip(" .")
    return " ".join(stem.split())[:120]


class ImportsMixin:
    def import_files(self, paths: list[str], *, title: str = "", caption: str = "", keywords: list[str] | None = None, album_id: str | None = None,
                     album: str = "", board_id: str | None = None, source_uri: str = "", source_revision: str = "", created_by: str = "agent") -> dict:
        from .library import NotFoundError, ValidationError, _now

        paths = [str(p).strip().strip('"') for p in paths if str(p or "").strip()]
        if not paths:
            raise ValidationError("Pass the path of at least one picture or video.")
        if len(paths) > 200:
            raise ValidationError("At most 200 files per call.")
        accepted = indexable_extensions() | set(VIDEO_EXTENSIONS)
        sources = []
        for raw in paths:
            path = Path(raw).expanduser()
            if not path.is_absolute() or not path.is_file():
                raise NotFoundError(f"There is no file at {raw}.")
            if path.suffix.lower() not in accepted:
                raise ValidationError(f"{path.name} is not a picture or a video this library can read.")
            sources.append(path)
        if album_id:
            self.album_reference(album_id)
        if board_id:
            self._read_production_board(board_id)

        folder = self.settings.data_dir / "imports" / datetime.now().strftime("%Y-%m")
        found: list[tuple[str, bool]] = []
        copies: dict[Path, bool] = {}
        with _LOCK:
            order: list[tuple[str, Path | str]] = []
            for number, path in enumerate(sources, 1):
                known = None
                if path.suffix.lower() not in VIDEO_EXTENSIONS:
                    known = self.conn.execute("SELECT id, path FROM photos WHERE content_hash = ? AND missing = 0 AND video_id IS NULL", (content_hash(path),)).fetchone()
                if known and Path(known["path"]).is_file():
                    order.append(("photo", known["id"]))
                    continue
                folder.mkdir(parents=True, exist_ok=True)
                stem = (_clean(title) if len(sources) == 1 else f"{_clean(title)} {number}" if _clean(title) else "") or _clean(path.stem) or "imagen"
                target, extra = folder / (stem + path.suffix.lower()), 2
                while target.exists():
                    target, extra = folder / f"{stem} ({extra}){path.suffix.lower()}", extra + 1
                shutil.copyfile(path, target)
                copies[target] = True
                order.append(("file", target))
            if copies:
                root = self.add_root(str(self.settings.data_dir / "imports"), added_by="user")
                self._run_index(root["id"], _Quiet())
        photos, videos, unread = [], [], []
        for what, value in order:
            if what == "photo":
                photos.append(value)
                found.append((value, False))
                continue
            table = "videos" if value.suffix.lower() in VIDEO_EXTENSIONS else "photos"
            row = self.conn.execute(f"SELECT id FROM {table} WHERE path = ? AND missing = 0", (str(value),)).fetchone()
            if row is None:
                value.unlink(missing_ok=True)
                unread.append(value.name)
            elif table == "videos":
                videos.append(row["id"])
            else:
                photos.append(row["id"])
                found.append((row["id"], True))
        if not photos and not videos:
            raise ValidationError("The file could not be read as a picture or a video.")
        with self.conn as conn:
            for photo_id, new in found:
                conn.execute("INSERT INTO photo_origins(photo_id, uri, revision, arrived_at) VALUES (?, ?, ?, ?) ON CONFLICT(photo_id) DO UPDATE SET "
                             "uri = CASE WHEN excluded.uri != '' THEN excluded.uri ELSE uri END, "
                             "revision = CASE WHEN excluded.uri != '' THEN excluded.revision ELSE revision END, arrived_at = excluded.arrived_at",
                             (photo_id, source_uri, source_revision, _now()))
        for photo_id, new in found:
            if caption.strip() and new:
                self._store_caption(photo_id, caption.strip())
        if keywords:
            self.add_photo_keywords([p for p, _ in found], keywords)
        out: dict = {"ok": True, "photo_ids": photos, "video_ids": videos, "added": len(copies) - len(unread), "already_here": len(sources) - len(copies)}
        if photos:
            out["photo_id"], out["uri"] = photos[0], f"hoard://daguerre/photo/{photos[0]}"
            out["title"] = Path(self._resolve_photo(photos[0], None)["path"]).stem
        if videos:
            out["video_id"] = videos[0]
            out.setdefault("uri", f"hoard://daguerre/video/{videos[0]}")
        if unread:
            out["not_read"] = unread
        if photos and (album_id or album.strip()):
            name = self.album_reference(album_id)["title"] if album_id else album
            out["album"] = {key: value for key, value in self.album(name, photos, created_by=created_by).items() if key in ("id", "name", "photo_count", "created")}
        if photos and board_id:
            board = self.append_production_photos(board_id, photos)
            out["board"] = {"id": board_id, "title": board["title"], "revision": board["revision"], "shots": len(board["shots"])}
        return out

    def photo_origin(self, photo_id: str) -> dict | None:
        """Where a picture came from, when another app or an agent said so."""
        row = self.conn.execute("SELECT uri, revision, arrived_at FROM photo_origins WHERE photo_id = ? AND uri != ''", (photo_id,)).fetchone()
        if row is None:
            return None
        app = urllib.parse.urlsplit(row["uri"]).netloc
        return {"uri": row["uri"], "revision": row["revision"], "arrived_at": row["arrived_at"], "app": app}

    # ---- made from the library --------------------------------------------------------------------------------------
    def photo_palette(self, photo_id: str, colors: int = 6) -> dict:
        from . import renders
        from .thumbnails import thumb_path

        row = self._resolve_photo(photo_id, None)
        source = thumb_path(self.settings.thumbs_dir, row["id"])
        found = renders.palette(source if source.is_file() else Path(row["path"]), colors)
        title = Path(row["path"]).stem
        return {"ok": True, "photo_id": row["id"], "title": title, "colors": found, "style": renders.style(title, found)}

    def production_video(self, board_id: str, revision: str | None = None, *, captions: bool = True, format: str = "16:9") -> dict:
        """The board as an MP4: every shot for its own time, with its framing and its caption."""
        from . import renders
        from .library import NotFoundError, ValidationError
        from .video_frames import FfmpegExtractor

        sizes = {"16:9": (1920, 1080), "9:16": (1080, 1920), "1:1": (1080, 1080), "4:5": (1080, 1350)}
        if format not in sizes:
            raise ValidationError("format is one of " + ", ".join(sizes) + ".")
        board = self._read_production_board(board_id, revision)
        if not board["shots"]:
            raise ValidationError("This board has no shots yet.")
        tool = FfmpegExtractor()
        if not tool.available:
            raise ValidationError("FFmpeg is needed to make the video. Install it or set DAGUERRE_FFMPEG.")
        export_id = renders.key_of("animatic-v1", board_id, board["title"], board["revision"], captions, format)
        out = self.settings.data_dir / "exports" / export_id / "montage.mp4"
        shots = [(self.settings.data_dir / "production-originals" / s["original"], (s.get("framing") or {}).get("box"), s["caption"], s["duration_ms"]) for s in board["shots"]]
        if not out.is_file():
            try:
                renders.animatic(tool.ffmpeg, out, shots, captions=captions, size=sizes[format])
            except FileNotFoundError:
                raise NotFoundError("One of the shots has lost its original.") from None
            except ValueError as error:
                raise ValidationError(str(error)) from None
        return {"ok": True, "board_id": board_id, "revision": board["revision"], "title": board["title"], "path": str(out), "bytes": out.stat().st_size,
                "duration_ms": sum(s["duration_ms"] for s in board["shots"]), "shots": len(shots), "width": sizes[format][0], "height": sizes[format][1],
                "video_url": f"/api/exports/{export_id}/montage.mp4"}

    def rename_production_board(self, board_id: str, title: str) -> dict:
        from .library import NotFoundError, ValidationError, _now

        title = " ".join(str(title or "").split())[:200]
        if not title:
            raise ValidationError("Give the board a title.")
        with self.conn as conn:
            if not conn.execute("UPDATE production_boards SET title = ?, updated_at = ? WHERE id = ?", (title, _now(), board_id)).rowcount:
                raise NotFoundError("Production board not found.")
        return self.get_production_board(board_id)

    def insert_production_shot(self, board_id: str, photo_id: str, after: str | None, *, caption: str | None = None, duration_ms: int = 2000,
                               framing: dict | None = None) -> str:
        """Put one photo in a place of the board and return the key of its shot."""
        shot = self._capture_production_shots([photo_id])[0]
        shot["duration_ms"] = int(duration_ms or 2000)
        if caption is not None:
            shot["caption"] = str(caption).strip()
        if framing:
            shot["framing"] = framing
        with self.conn as conn:
            conn.execute("BEGIN IMMEDIATE")
            shots = self._read_production_board(board_id)["shots"]
            at = next((i for i, s in enumerate(shots) if s["key"] == after), -1) + 1
            shots.insert(at, shot)
            self._save_production_version(conn, board_id, shots)
        return shot["key"]

    def put_production_shot(self, board_id: str, key: str, **values) -> None:
        """Set or clear fields of one shot as they are stored (None clears)."""
        from .library import NotFoundError

        with self.conn as conn:
            conn.execute("BEGIN IMMEDIATE")
            shots = self._read_production_board(board_id)["shots"]
            shot = next((s for s in shots if s["key"] == key), None)
            if shot is None:
                raise NotFoundError("Shot not found.")
            for name, value in values.items():
                if value is None:
                    shot.pop(name, None)
                else:
                    shot[name] = value
            self._save_production_version(conn, board_id, shots)
