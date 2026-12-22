"""Photos, albums, boards, videos and places for the rest of the family (docs/commons/materials.md in the hub).

Reads the profile's database directly, read-only, so listing and looking work while the Photos module sleeps.
"""

from __future__ import annotations

import hashlib
import json
import ntpath
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any
from zipfile import ZIP_STORED, ZipFile

from . import develop, developing, renders
from .family_proposals import SETTINGS
from .hoard_link import fam_materials as fm

PHOTO = ("SELECT p.*, e.updated_at AS edited_at, e.rating, e.keywords, e.recipe FROM photos p "
         "LEFT JOIN photo_edits e ON e.photo_id = p.id ")


def _title(path: str) -> str:
    return ntpath.splitext(ntpath.basename(path))[0].replace("_", " ").strip() or ntpath.basename(path)


def _loads(value: Any, default: Any) -> Any:
    try:
        return json.loads(value) if value else default
    except ValueError:
        return default


def _seconds(ms: float) -> str:
    total = int(round(ms / 1000))
    return f"{total // 60}:{total % 60:02d}"


class Shelf:
    """What the profile holds. Every call opens and closes its own read-only connection."""

    def __init__(self, root: Path):
        self.root = Path(root)

    def _open(self) -> sqlite3.Connection | None:
        path = self.root / "daguerre.db"
        if not path.is_file():
            return None
        conn = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, timeout=5)
        conn.row_factory = sqlite3.Row
        return conn

    # ---- list -------------------------------------------------------------------------------------------------------
    def things(self, query: fm.Query) -> list[dict]:
        conn = self._open()
        if conn is None:
            return []
        with closing(conn):
            rows: list[dict] = []
            for kind, read in (("album", self._albums), ("board", self._boards), ("photo", self._photos), ("video", self._videos),
                               ("place", self._places)):
                if query.wants(kind):
                    rows += read(conn, query)
            return rows

    @staticmethod
    def _photo_thing(row: sqlite3.Row) -> dict:
        place = ", ".join(dict.fromkeys(v for v in (row["city"], row["country"]) if v))
        words = " · ".join(_loads(row["keywords"], None) or [])
        summary = row["caption"] or " · ".join(filter(None, [(row["taken_at"] or "")[:10], place, words, f"{row['width']}×{row['height']}"]))
        mark = hashlib.sha1("|".join(map(str, (row["content_hash"], row["edited_at"], row["caption"]))).encode()).hexdigest()[:16]
        # A photo nobody has touched keeps its own date: indexing an old archive must not put a thousand photos on top.
        return fm.thing("photo", row["id"], _title(row["path"]), updated=row["edited_at"] or row["arrived_at"] or row["taken_at"] or row["indexed_at"],
                        created=row["taken_at"], revision="p-" + mark, summary=summary)

    def _photos(self, conn: sqlite3.Connection, query: fm.Query) -> list[dict]:
        arrived = "(SELECT o.arrived_at FROM photo_origins o WHERE o.photo_id = p.id)" if self._has(conn, "photo_origins") else "NULL"
        base = PHOTO.replace("SELECT p.*", f"SELECT p.*, {arrived} AS arrived_at", 1) + "WHERE p.missing = 0 AND p.video_id IS NULL "
        if query.id:
            found = conn.execute(base + "AND p.id = ?", (query.id,)).fetchall()
            return [self._photo_thing(row) for row in found]
        values: list[Any] = []
        where = ""
        for word in query.text.split():
            like = "%" + word.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
            where += "AND (p.path LIKE ? ESCAPE '\\' OR p.caption LIKE ? ESCAPE '\\' OR e.keywords LIKE ? ESCAPE '\\' " \
                     "OR p.city LIKE ? ESCAPE '\\' OR p.country LIKE ? ESCAPE '\\') "
            values += [like] * 5
        order = f"ORDER BY COALESCE(e.updated_at, {arrived}, p.taken_at, p.indexed_at) DESC LIMIT ?"
        rows = [self._photo_thing(row) for row in conn.execute(base + where + order, (*values, query.limit))]
        return [{**row, "matched": True} for row in rows] if query.text else rows

    @staticmethod
    def _has(conn: sqlite3.Connection, table: str) -> bool:
        return conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (table,)).fetchone() is not None

    def _albums(self, conn: sqlite3.Connection, query: fm.Query) -> list[dict]:
        rows = conn.execute(
            "SELECT a.*, COUNT(ap.photo_id) AS photos, MAX(ap.added_at) AS last, "
            "GROUP_CONCAT(ap.photo_id || ':' || COALESCE(ap.position, '')) AS members, MIN(p.taken_at) AS first_day, MAX(p.taken_at) AS last_day "
            "FROM albums a LEFT JOIN album_photos ap ON ap.album_id = a.id LEFT JOIN photos p ON p.id = ap.photo_id "
            + ("WHERE a.id = ? " if query.id else "") + "GROUP BY a.id ORDER BY COALESCE(MAX(ap.added_at), a.created_at) DESC",
            (query.id,) if query.id else ())
        out = []
        for row in rows:
            days = sorted({(row["first_day"] or "")[:10], (row["last_day"] or "")[:10]} - {""})
            mark = hashlib.sha1(f"{row['name']}|{row['members']}|{row['cover_photo_id']}".encode()).hexdigest()[:16]
            count = row["photos"]
            out.append(fm.thing("album", row["id"], row["name"], updated=row["last"] or row["created_at"], created=row["created_at"],
                                revision="a-" + mark, summary=" · ".join([f"{count} {'foto' if count == 1 else 'fotos'}", *([" – ".join(days)] if days else [])])))
        return out

    def _boards(self, conn: sqlite3.Connection, query: fm.Query) -> list[dict]:
        when = "b.updated_at" if any(r["name"] == "updated_at" for r in conn.execute("PRAGMA table_info(production_boards)")) else "NULL"
        rows = conn.execute(
            f"SELECT b.id, b.title, b.revision, {when} AS updated_at, json_array_length(v.shots) AS shots, "
            "COALESCE((SELECT SUM(json_extract(value, '$.duration_ms')) FROM json_each(v.shots)), 0) AS ms FROM production_boards b "
            "JOIN production_board_versions v ON v.board_id = b.id AND v.revision = b.revision "
            + ("WHERE b.id = ? " if query.id else "") + "ORDER BY b.rowid DESC", (query.id,) if query.id else ())
        return [fm.thing("board", r["id"], r["title"], updated=r["updated_at"], revision=f"b-{r['revision'][:16]}-{hashlib.sha1(r['title'].encode()).hexdigest()[:6]}",
                         summary=f"{r['shots']} {'toma' if r['shots'] == 1 else 'tomas'} · {_seconds(r['ms'])}") for r in rows]

    def _videos(self, conn: sqlite3.Connection, query: fm.Query) -> list[dict]:
        rows = conn.execute("SELECT * FROM videos WHERE missing = 0 " + ("AND id = ? " if query.id else "")
                            + "ORDER BY COALESCE(taken_at, indexed_at) DESC LIMIT ?", (*([query.id] if query.id else []), query.limit if not query.text else 500))
        return [fm.thing("video", r["id"], _title(r["path"]), updated=r["taken_at"] or r["indexed_at"], created=r["taken_at"], revision="v-" + r["quick_hash"][:16],
                         summary=" · ".join(filter(None, [_seconds((r["duration"] or 0) * 1000) if r["duration"] else "", f"{r['width']}×{r['height']}" if r["width"] else "",
                                                          (r["taken_at"] or "")[:10]]))) for r in rows]

    # ---- places: grouped exactly as Library.place_by_key does -----------------------------------------------------
    def _place_groups(self, conn: sqlite3.Connection) -> list[dict]:
        from .library import PLACE_CITY, PLACE_COUNTRY, PLACE_REGION
        rows = conn.execute(
            f"SELECT city, region, country, COUNT(*) AS photos, AVG(gps_lat) AS lat, AVG(gps_lon) AS lon, MAX(taken_at) AS last FROM ("
            f"SELECT {PLACE_CITY} AS city, {PLACE_REGION} AS region, {PLACE_COUNTRY} AS country, gps_lat, gps_lon, taken_at FROM photos "
            f"WHERE missing = 0 AND video_id IS NULL AND ({PLACE_CITY} IS NOT NULL OR {PLACE_COUNTRY} IS NOT NULL)) GROUP BY city, region, country")
        out = []
        for row in rows:
            triple = [row["city"], row["region"], row["country"]]
            out.append({**dict(row), "id": hashlib.sha256(json.dumps(triple, ensure_ascii=False, sort_keys=True, allow_nan=False).encode()).hexdigest(),
                        "label": ", ".join(dict.fromkeys(part for part in triple if part))})
        return out

    def _places(self, conn: sqlite3.Connection, query: fm.Query) -> list[dict]:
        return [fm.thing("place", g["id"], g["label"], updated=g["last"], revision=f"l-{g['photos']}-{(g['last'] or '')[:19]}",
                         summary=f"{g['photos']} {'foto' if g['photos'] == 1 else 'fotos'}")
                for g in self._place_groups(conn) if not query.id or g["id"] == query.id]

    # ---- contents ---------------------------------------------------------------------------------------------------
    def photo(self, conn: sqlite3.Connection, photo_id: str) -> sqlite3.Row | None:
        return conn.execute(PHOTO + "WHERE p.id = ?", (photo_id,)).fetchone()

    def album_photos(self, conn: sqlite3.Connection, album_id: str) -> tuple[sqlite3.Row, list[sqlite3.Row]] | None:
        album = conn.execute("SELECT * FROM albums WHERE id = ?", (album_id,)).fetchone()
        if album is None:
            return None
        fallback = "p.path" if album["source_uri"] else "ap.added_at DESC"
        return album, conn.execute(
            "SELECT p.*, e.recipe FROM photos p JOIN album_photos ap ON ap.photo_id = p.id LEFT JOIN photo_edits e ON e.photo_id = p.id WHERE ap.album_id = ? AND p.missing = 0 "
            f"ORDER BY ap.position IS NULL, ap.position, {fallback}, p.id", (album_id,)).fetchall()

    def board(self, conn: sqlite3.Connection, board_id: str, revision: str | None = None) -> dict | None:
        row = conn.execute("SELECT b.title, v.revision, v.shots FROM production_boards b JOIN production_board_versions v "
                           "ON v.board_id = b.id AND v.revision = COALESCE(?, b.revision) WHERE b.id = ?", (revision, board_id)).fetchone()
        return row and {"title": row["title"], "revision": row["revision"], "shots": json.loads(row["shots"])}

    def place_photos(self, conn: sqlite3.Connection, group: dict, limit: int = 24) -> list[sqlite3.Row]:
        from .library import PLACE_CITY, PLACE_COUNTRY, PLACE_REGION
        return conn.execute(f"SELECT photos.*, (SELECT recipe FROM photo_edits e WHERE e.photo_id = photos.id) AS recipe FROM photos WHERE missing = 0 AND video_id IS NULL AND ({PLACE_CITY}) IS ? AND ({PLACE_REGION}) IS ? "
                            f"AND ({PLACE_COUNTRY}) IS ? ORDER BY taken_at DESC LIMIT ?", (group["city"], group["region"], group["country"], limit)).fetchall()

    def thumb(self, row: sqlite3.Row) -> Path:
        """The photo as it is developed, small."""
        return developing.thumbnail(self.root / "thumbs", row["id"], Path(row["path"]), _loads(row["recipe"], {}))

    def look(self, row: sqlite3.Row, long_edge: int = 1400) -> Path:
        """A good-sized picture of a photo, or its thumbnail when the original's drive is not there."""
        recipe = _loads(row["recipe"], {})
        try:
            if develop.changes(recipe):
                return developing.finished(self.root / "previews", Path(row["path"]), recipe, long_edge)
            return renders.saved_jpeg(self.root / "previews", Path(row["path"]), long_edge)
        except OSError:
            return self.thumb(row)

    def shot_file(self, shot: dict) -> Path:
        return self.root / "production-originals" / shot["original"]

    def _shown(self, rows: list[sqlite3.Row]) -> list[dict]:
        return [fm.image(self.thumb(r), alt=r["caption"] or _title(r["path"])) for r in rows[:24]]

    def preview(self, ref: fm.Ref) -> list[dict] | None:
        conn = self._open()
        if conn is None:
            return None
        with closing(conn):
            if ref.kind == "photo":
                row = self.photo(conn, ref.id)
                if row is None:
                    return None
                edits = _loads(row["recipe"], {})
                camera = " ".join(filter(None, [row["make"], row["model"]])) if row["model"] and row["make"] and row["make"] not in row["model"] else row["model"]
                shot = " · ".join(filter(None, [f"{row['focal_length']:g} mm" if row["focal_length"] else "", f"f/{row['f_number']:g}" if row["f_number"] else "",
                                                f"{row['exposure_time']} s" if row["exposure_time"] else "", f"ISO {row['iso']}" if row["iso"] else ""]))
                blocks = [fm.image(self.look(row), alt=row["caption"] or _title(row["path"]))]
                if row["caption"]:
                    blocks.append(fm.text(row["caption"]))
                blocks.append(fm.facts([
                    (("Fecha", "Date"), (row["taken_at"] or "").replace("T", " ")[:16]),
                    (("Lugar", "Place"), ", ".join(dict.fromkeys(v for v in (row["city"], row["region"], row["country"]) if v))),
                    (("Cámara", "Camera"), camera), (("Toma", "Exposure"), shot), (("Tamaño", "Size"), f"{row['width']} × {row['height']}"),
                    (("Valoración", "Rating"), "rechazada" if row["rating"] == -1 else "★" * (row["rating"] or 0)),
                    (("Palabras clave", "Keywords"), ", ".join(_loads(row["keywords"], None) or [])),
                    (("Revelado", "Developed"), ", ".join(SETTINGS.get(k, k) for k in edits)),
                ]))
                small = self.thumb(row)
                blocks.append(fm.colors([{"name": c["name"]["es"], "value": c["value"]} for c in renders.palette(small)]) if small.is_file() else {})
                return blocks
            if ref.kind == "album":
                found = self.album_photos(conn, ref.id)
                if found is None:
                    return None
                album, rows = found
                if album["cover_photo_id"]:
                    rows = sorted(rows, key=lambda r: r["id"] != album["cover_photo_id"])
                return [fm.gallery(self._shown(rows), total=len(rows))]
            if ref.kind == "board":
                revision = (ref.locator or "").removeprefix("revision:").split("/")[0] if (ref.locator or "").startswith("revision:") else None
                board = self.board(conn, ref.id, revision)
                if board is None:
                    return None
                shown = []
                for shot in board["shots"][:24]:
                    try:
                        file = renders.saved_jpeg(self.root / "previews", self.shot_file(shot), 720, (shot.get("framing") or {}).get("box"))
                    except OSError:
                        continue
                    shown.append(fm.image(file, alt=shot["caption"] or shot["name"]))
                return [fm.gallery(shown, total=len(board["shots"])),
                        fm.table(["Toma", "Pie", "Duración"], [[i, s["caption"] or s["name"], _seconds(s["duration_ms"])] for i, s in enumerate(board["shots"], 1)])]
            if ref.kind == "video":
                row = conn.execute("SELECT * FROM videos WHERE id = ?", (ref.id,)).fetchone()
                if row is None:
                    return None
                frames = conn.execute("SELECT *, NULL AS recipe FROM photos WHERE video_id = ? ORDER BY frame_ts", (ref.id,)).fetchall()
                poster = self.thumb(frames[0]) if frames else None
                return [fm.video(row["path"], poster=poster, seconds=row["duration"]), *([fm.gallery(self._shown(frames), total=len(frames))] if frames else [])]
            if ref.kind == "place":
                group = next((g for g in self._place_groups(conn) if g["id"] == ref.id), None)
                if group is None:
                    return None
                shown = fm.gallery(self._shown(self.place_photos(conn, group)), total=group["photos"])
                return [*([fm.place(group["lat"], group["lon"], group["label"])] if group["lat"] is not None else []), shown]
        return None

    # ---- hand over --------------------------------------------------------------------------------------------------
    def material(self, ref: fm.Ref, type: str) -> Any:
        conn = self._open()
        if conn is None:
            return None
        exports = self.root / "exports"
        with closing(conn):
            if ref.kind == "photo":
                row = self.photo(conn, ref.id)
                if row is None:
                    return None
                path, title = Path(row["path"]), _title(row["path"])
                if type == "style/json":
                    source = self.thumb(row)
                    return fm.data(renders.style(title, renders.palette(source if source.is_file() else path)), title=title)
                if type == "text/plain":
                    return fm.content(row["caption"] or "", title=title) if row["caption"] else None
                recipe = _loads(row["recipe"], {})
                if type in ("image/png", "image/jpeg") and develop.changes(recipe):
                    kind = "png" if type == "image/png" else "jpg"
                    return fm.file(developing.finished(exports, path, recipe, 0, kind), type, name=f"{title}.{kind}", title=title)
                if fm.type_of_file(path) == type and (row["orientation"] or 1) == 1:
                    return fm.file(path, title=title)
                info = path.stat()
                suffix = {"image/png": ".png", "image/jpeg": ".jpg"}[type]
                out = exports / renders.key_of("photo", ref.id, info.st_mtime_ns, info.st_size, type) / f"image{suffix}"
                if not out.is_file():
                    out.parent.mkdir(parents=True, exist_ok=True)
                    partial = out.with_name("partial" + suffix)
                    renders.upright(path).save(partial, **({"quality": 95, "subsampling": 0} if suffix == ".jpg" else {}))
                    partial.replace(out)
                return fm.file(out, type, name=title + suffix, title=title)
            if ref.kind == "album":
                found = self.album_photos(conn, ref.id)
                if found is None or not found[1]:
                    return None
                album, rows = found
                members = [(r["id"], r["content_hash"], r["caption"], develop.mark(_loads(r["recipe"], {}))) for r in rows]
                folder = exports / renders.key_of("album", album["name"], members)
                caption = lambda r: r["caption"] or " · ".join(filter(None, [(r["taken_at"] or "")[:10], r["city"]]))  # noqa: E731
                if type == "document/pdf":
                    out = folder / "album.pdf"
                    if not out.is_file():
                        renders.pdf(out, ((self.look(r, 2400), None, caption(r), f"{i} / {len(rows)}") for i, r in enumerate(rows, 1)), album["name"])
                    return fm.file(out, type, name=album["name"] + ".pdf", title=album["name"])
                if type == "image/jpeg":
                    out = folder / "sheet.jpg"
                    if not out.is_file():
                        folder.mkdir(parents=True, exist_ok=True)
                        renders.sheet(out, [(self.thumb(r), caption(r)) for r in rows], album["name"])
                    return fm.file(out, type, name=album["name"] + ".jpg", title=album["name"])
                out = folder / "album.zip"
                if not out.is_file():
                    folder.mkdir(parents=True, exist_ok=True)
                    partial = folder / "partial.zip"
                    with ZipFile(partial, "w", ZIP_STORED) as archive:
                        for index, row in enumerate(rows, 1):
                            if Path(row["path"]).is_file():
                                archive.write(row["path"], f"{index:04d} {ntpath.basename(row['path'])}")
                    partial.replace(out)
                return fm.file(out, type, name=album["name"] + ".zip", title=album["name"])
            if ref.kind == "board":
                board = self.board(conn, ref.id)
                if board is None or not board["shots"]:
                    return None
                out = exports / renders.key_of("board-pdf", board["title"], board["revision"]) / "board.pdf"
                if not out.is_file():
                    renders.pdf(out, ((self.shot_file(s), (s.get("framing") or {}).get("box"), s["caption"], f"{i} / {len(board['shots'])} · {_seconds(s['duration_ms'])}")
                                      for i, s in enumerate(board["shots"], 1)), board["title"])
                return fm.file(out, type, name=board["title"] + ".pdf", title=board["title"])
            if ref.kind == "video":
                row = conn.execute("SELECT * FROM videos WHERE id = ?", (ref.id,)).fetchone()
                if row is None:
                    return None
                title = _title(row["path"])
                if type == "image/jpeg":
                    frame = conn.execute("SELECT * FROM photos WHERE video_id = ? ORDER BY frame_ts LIMIT 1", (ref.id,)).fetchone()
                    return frame and fm.file(frame["path"], type, name=title + ".jpg", title=title)
                if Path(row["path"]).suffix.lower() in (".mp4", ".m4v"):
                    return fm.file(row["path"], type, title=title)
                return fm.file(self._as_mp4(Path(row["path"]), exports / renders.key_of("mp4", row["path"], row["quick_hash"]) / "video.mp4"),
                               type, name=title + ".mp4", title=title)
            if ref.kind == "place":
                group = next((g for g in self._place_groups(conn) if g["id"] == ref.id), None)
                if group is None:
                    return None
                facts = {"name": group["label"], "city": group["city"], "region": group["region"], "country": group["country"], "photos": group["photos"]}
                if type == "place/geojson":
                    if group["lat"] is None:
                        return None
                    return fm.data({"type": "Feature", "geometry": {"type": "Point", "coordinates": [group["lon"], group["lat"]]}, "properties": facts})
                return fm.data({**facts, "lat": group["lat"], "lon": group["lon"]})
        return None

    @staticmethod
    def _as_mp4(source: Path, out: Path) -> Path:
        """The same pictures and sound in an MP4: copied when the codecs allow it, encoded otherwise."""
        from .video_frames import FfmpegExtractor
        if out.is_file():
            return out
        tool = FfmpegExtractor()
        if not tool.available:
            raise ValueError("FFmpeg is needed to turn this video into an MP4.")
        out.parent.mkdir(parents=True, exist_ok=True)
        partial = out.with_name("partial.mp4")
        base = [tool.ffmpeg, "-hide_banner", "-nostdin", "-v", "error", "-y", "-i", str(source), "-map", "0:v:0", "-map", "0:a:0?"]
        for codec in (["-c", "copy"], ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac"]):
            done = tool._run([*base, *codec, "-movflags", "+faststart", str(partial)], 900)
            if done.returncode == 0 and partial.is_file() and partial.stat().st_size:
                partial.replace(out)
                return out
        partial.unlink(missing_ok=True)
        raise ValueError("FFmpeg could not turn this video into an MP4.")


def install(app: Any, root: Path) -> fm.Provider:
    from .resources import ROOT
    shelf = Shelf(root)
    return fm.install_fastapi(app, "daguerre", things=shelf.things, preview=shelf.preview, material=shelf.material,
                              manifest=str(ROOT / "faustus-plugin.json"))
